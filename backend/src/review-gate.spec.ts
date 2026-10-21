import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, Exam, ExamPaper, ExamRecord, WrongQuestion, QuestionStat, PracticeSession, PracticeAnswer, PointLog, ReviewLog } from './entities';
import { AccessModule } from './access';
import { BanksService } from './banks';
import { PracticeService } from './practice';
import { AiService } from './ai';
import { ReviewService } from './review';
import { POINT_REF } from './points';

/**
 * 调优批次2/#11 题目审核门（无免审）：
 * - 所有来源入库即待审（verifiedAt 为空），不进练习题池/组卷/押题
 * - 通过 = verifiedAt 落值（幂等发积分）；打回 = rejectedAt + 理由（不发积分）
 * - 打回后提交者修改 → 回到待审核，可再次过审（积分不重复发）
 * - AI 预审只写参考标记，不影响审核状态；无 AI 时可正常运行
 */
describe('题目审核门（#11 无免审）', () => {
  let banks: BanksService;
  let practice: PracticeService;
  let ai: AiService;
  let ds: DataSource;
  let adminId: number;
  let ownerId: number;
  let passerbyId: number;
  let bankId: number;

  const optJson = JSON.stringify([{ key: 'A', text: '选项A' }, { key: 'B', text: '选项B' }]);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([QuestionBank, Question, QuestionStat, Exam, ExamPaper, ExamRecord, WrongQuestion, PracticeSession, PracticeAnswer, PointLog, ReviewLog]),
      ],
      providers: [BanksService, PracticeService, AiService],
    }).compile();
    banks = moduleRef.get(BanksService);
    practice = moduleRef.get(PracticeService);
    ai = moduleRef.get(AiService);
    ds = moduleRef.get(DataSource);

    const admin = await ds.getRepository(User).save({ username: 'rg-admin', password: 'x', role: 'admin' });
    const owner = await ds.getRepository(User).save({ username: 'rg-owner', password: 'x', role: 'user' });
    const passerby = await ds.getRepository(User).save({ username: 'rg-pass', password: 'x', role: 'user' });
    adminId = admin.id; ownerId = owner.id; passerbyId = passerby.id;
    const bank = await ds.getRepository(QuestionBank).save({ name: '审核门测试库', subject: '系统架构设计师', visibility: 'private', ownerId, tags: '[]' });
    bankId = bank.id;
  });

  afterAll(async () => { await ds.destroy(); });

  const qRepo = () => ds.getRepository(Question);
  const pointLogs = (uid: number) => ds.getRepository(PointLog).find({ where: { userId: uid, refType: POINT_REF.QUESTION_VERIFY } });

  test('无免审：手工新建与导入题一律进入待审核（verifiedAt 为空）', async () => {
    const created = await banks.createQuestion(bankId, ownerId, 'user', { type: 'single', content: '手工题', options: JSON.parse(optJson), answer: 'A' });
    expect(created.verifiedAt).toBeNull();
    expect(created.rejectedAt).toBeNull();
    const imported = await banks.importQuestions(bankId, ownerId, 'user', { format: 'txt', content: '1. 导入题\n答案：A', source: 'import' });
    expect(imported.imported).toBe(1);
    const rows = await qRepo().find({ where: { bankId } });
    expect(rows.every(q => !q.verifiedAt && !q.rejectedAt)).toBe(true);
  });

  test('审核队列：非管理员 403；管理员可见待审题与题库名', async () => {
    await expect(banks.reviewQueue(passerbyId, 'user', {})).rejects.toThrow('仅管理员');
    const queue = await banks.reviewQueue(adminId, 'admin', {});
    expect(queue.total).toBeGreaterThanOrEqual(2);
    expect(queue.pendingCount).toBeGreaterThanOrEqual(2);
    expect(queue.rejectedCount).toBe(0);
    const item = queue.items.find(i => i.content === '手工题');
    expect(item).toBeTruthy();
    expect(item!.bankName).toBe('审核门测试库');
    expect(item!.aiReviewFlag).toBeNull();
  });

  test('练习题池闸门：待审题不进练习；全部未过审时给出明确错误', async () => {
    await expect(practice.start(ownerId, 'user', { bankId, mode: 'random', count: 5 })).rejects.toThrow('均未过审');
    // 造一道已过审题（模拟存量回填/正常过审）后，练习只含过审题
    const ok = await qRepo().save({ bankId, type: 'single', content: '已过审题', optionsJson: optJson, answer: 'A', difficulty: 3, tags: '[]', source: 'import', verifiedAt: new Date() } as any);
    const s = await practice.start(ownerId, 'user', { bankId, mode: 'random', count: 50 });
    expect(s.session.totalCount).toBe(1);
    expect(s.questions[0].id).toBe(ok.id);
  });

  test('通过（任意来源）：verifiedAt 落值、清打回标记、幂等发积分一次', async () => {
    const q = await qRepo().findOneBy({ content: '手工题' });
    // 无免审后：手工题（非 AI 非真题）也可通过审核
    await banks.updateQuestion(q!.id, ownerId, 'user', { verified: true });
    let row = await qRepo().findOneBy({ id: q!.id });
    expect(row!.verifiedAt).not.toBeNull();
    expect(row!.rejectedAt).toBeNull();
    expect((await pointLogs(ownerId)).filter(l => l.refId === q!.id)).toHaveLength(1);
    // 重复通过不重复发积分
    await banks.updateQuestion(q!.id, ownerId, 'user', { verified: true });
    expect((await pointLogs(ownerId)).filter(l => l.refId === q!.id)).toHaveLength(1);
  });

  test('批量确认：手工/导入题同样适用（不再限 AI/真题）', async () => {
    const all = await qRepo().findBy({ bankId });
    const targets = all.filter(t => !t.verifiedAt);
    expect(targets.length).toBeGreaterThan(0); // 导入题仍在待审
    const res = await banks.verifyQuestions(bankId, ownerId, 'user', { ids: targets.map(t => t.id) });
    expect(res.verified).toBe(targets.length);
    expect((await qRepo().findBy({ bankId })).every(x => !!x.verifiedAt)).toBe(true);
  });

  test('打回：必须填理由；不发积分；队列可见理由', async () => {
    const q = await qRepo().findOneBy({ content: '手工题' });
    await expect(banks.rejectQuestion(q!.id, adminId, 'admin', { reason: '  ' } as any)).rejects.toThrow('打回必须填写理由');
    const before = (await pointLogs(ownerId)).length;
    await banks.rejectQuestion(q!.id, adminId, 'admin', { reason: '答案与解析矛盾，请修正' });
    const row = await qRepo().findOneBy({ id: q!.id });
    expect(row!.verifiedAt).toBeNull();
    expect(row!.rejectedAt).not.toBeNull();
    expect(row!.rejectReason).toBe('答案与解析矛盾，请修正');
    expect(await pointLogs(ownerId)).toHaveLength(before); // 打回不发积分
    // 越权：路人无权打回
    await expect(banks.rejectQuestion(q!.id, passerbyId, 'user', { reason: 'x' })).rejects.toThrow();
    const queue = await banks.reviewQueue(adminId, 'admin', { status: 'rejected' });
    expect(queue.items.some(i => i.id === q!.id && i.rejectReason === '答案与解析矛盾，请修正')).toBe(true);
  });

  test('打回后修改 → 回到待审核；再次通过不重复发积分', async () => {
    const q = await qRepo().findOneBy({ content: '手工题' });
    await banks.updateQuestion(q!.id, ownerId, 'user', { content: '手工题（修正版）' });
    let row = await qRepo().findOneBy({ id: q!.id });
    expect(row!.rejectedAt).toBeNull();
    expect(row!.verifiedAt).toBeNull(); // 回到待审核
    await banks.updateQuestion(q!.id, ownerId, 'user', { verified: true });
    row = await qRepo().findOneBy({ id: q!.id });
    expect(row!.verifiedAt).not.toBeNull();
    expect((await pointLogs(ownerId)).filter(l => l.refId === q!.id)).toHaveLength(1); // 全程仅一次积分
  });

  test('复习队列闸门：待审题的错题暂不进入作答队列', async () => {
    // due() 仅用到 wrong/questions/uncertain 三个依赖，access 传 null 即可
    const review = new ReviewService(
      ds.getRepository(WrongQuestion), ds.getRepository(ReviewLog), ds.getRepository(Question),
      ds.getRepository(QuestionStat), ds.getRepository(QuestionBank),
      null as any,
      { due: async () => [] } as any,
      ds,
    );
    const qVerified = await qRepo().findOneBy({ content: '手工题（修正版）' });
    const qPending = await qRepo().save({ bankId, type: 'single', content: '新待审题', optionsJson: optJson, answer: 'A', difficulty: 3, tags: '[]', source: 'import' } as any);
    const wRepo = ds.getRepository(WrongQuestion);
    await wRepo.save({ userId: ownerId, questionId: qVerified!.id, bankId, wrongCount: 1, mastered: 0, reviewCount: 0, lapses: 0, firstWrongAt: new Date(), dueAt: new Date() });
    await wRepo.save({ userId: ownerId, questionId: qPending.id, bankId, wrongCount: 1, mastered: 0, reviewCount: 0, lapses: 0, firstWrongAt: new Date(), dueAt: new Date() });
    const due = await review.due(ownerId, 20);
    expect(due.some(d => d.questionId === qVerified!.id)).toBe(true);
    expect(due.some(d => d.questionId === qPending.id)).toBe(false);
  });

  test('AI 预审：两级标记持久化，无问题清空，失败静默；不影响审核状态', async () => {
    const qErr = await qRepo().findOneBy({ content: '新待审题' });
    const qOk = await qRepo().save({ bankId, type: 'single', content: '预审无问题题', optionsJson: optJson, answer: 'A', difficulty: 3, tags: '[]', source: 'import' } as any);
    const calls: string[] = [];
    (ai as any).client = () => ({
      chat: async (_msgs: any) => {
        const text = JSON.stringify(_msgs[1].content.includes('新待审题')
          ? { flag: 'confirmed_error', reason: '答案 A 不在选项中' }
          : { flag: 'ok', reason: '' });
        calls.push(text);
        return text;
      },
    });
    const res = await ai.preReviewQuestions([qErr!.id, qOk.id]);
    expect(res.reviewed).toBe(2);
    expect(res.flagged).toBe(1);
    const errRow = await qRepo().findOneBy({ id: qErr!.id });
    expect(errRow!.aiReviewFlag).toBe('confirmed_error');
    expect(errRow!.aiReviewReason).toContain('不在选项中');
    expect(errRow!.verifiedAt).toBeNull(); // 预审不作最终结论
    const okRow = await qRepo().findOneBy({ id: qOk.id });
    expect(okRow!.aiReviewFlag).toBeNull();
    // 调用失败：逐题跳过、不抛错
    (ai as any).client = () => ({ chat: async () => { throw new Error('AI 服务连接失败：m @ ai.example.test（key ••••test），请检查 AI_BASE_URL 与网络'); } });
    const failed = await ai.preReviewQuestions([qOk.id]);
    expect(failed.reviewed).toBe(0);
    expect(failed.skipped).toBe(1);
    // 队列可按 AI 标记筛选
    const queue = await banks.reviewQueue(adminId, 'admin', { aiFlag: 'confirmed_error' });
    expect(queue.items.some(i => i.id === qErr!.id)).toBe(true);
  });
});
