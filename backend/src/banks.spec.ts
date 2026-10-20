import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, Exam, ExamPaper, ExamRecord, WrongQuestion, QuestionStat } from './entities';
import { AccessModule } from './access';
import { BanksService } from './banks';
import { ExamsService } from './exams';

/** TASK-006：AI 生成题人工确认（verifiedAt）与组卷池准入 */
describe('AI 题人工确认与组卷池 - TASK-006', () => {
  let banks: BanksService;
  let exams: ExamsService;
  let ds: DataSource;
  let adminId: number;
  let otherId: number;
  let bankAId: number;
  let bankBId: number;
  let qManual: Question;
  let qAiVerified: Question;
  let qAiPending1: Question;
  let qAiPending2: Question;
  let qAiOtherBank: Question;

  const optJson = JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }, { key: 'C', text: 'c' }, { key: 'D', text: 'd' }]);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([QuestionBank, Question, QuestionStat, Exam, ExamPaper, ExamRecord, WrongQuestion]),
      ],
      providers: [BanksService, ExamsService],
    }).compile();
    banks = moduleRef.get(BanksService);
    exams = moduleRef.get(ExamsService);
    ds = moduleRef.get(DataSource);

    const admin = await ds.getRepository(User).save({ username: 'admin-t6', password: 'x', role: 'admin' });
    const other = await ds.getRepository(User).save({ username: 'other-t6', password: 'x', role: 'user' });
    adminId = admin.id;
    otherId = other.id;
    const bankA = await ds.getRepository(QuestionBank).save({ name: 'bankA', subject: '系统架构设计师', visibility: 'private', ownerId: adminId, tags: '[]' });
    const bankB = await ds.getRepository(QuestionBank).save({ name: 'bankB', subject: '系统架构设计师', visibility: 'private', ownerId: otherId, tags: '[]' });
    bankAId = bankA.id;
    bankBId = bankB.id;

    const qRepo = ds.getRepository(Question);
    const mk = (over: Partial<Question> & { bankId: number; content: string }) =>
      qRepo.save({ type: 'single', optionsJson: optJson, answer: 'A', difficulty: 3, tags: '[]', source: 'ai', aiGenerated: 1, ...over } as any);
    qManual = await mk({ bankId: bankAId, content: 'manual-q', source: 'manual', aiGenerated: 0 });
    qAiVerified = await mk({ bankId: bankAId, content: 'ai-verified', verifiedAt: new Date() });
    qAiPending1 = await mk({ bankId: bankAId, content: 'ai-pending-1' });
    qAiPending2 = await mk({ bankId: bankAId, content: 'ai-pending-2' });
    qAiOtherBank = await mk({ bankId: bankBId, content: 'ai-other-bank' });
  });

  afterAll(async () => { await ds.destroy(); });

  test('组卷池：已确认 AI 题可进卷，未确认 AI 题被排除', async () => {
    const exam = await exams.create(adminId, 'admin', { name: 't6-exam', bankId: bankAId, config: { single: { count: 2, score: 1 } } });
    const papers = await ds.getRepository(ExamPaper).findBy({ examId: exam.id });
    expect(papers).toHaveLength(2);
    expect(papers.map(p => p.questionId).sort((a, b) => a - b)).toEqual([qManual.id, qAiVerified.id].sort((a, b) => a - b));
  });

  test('组卷不足时创建失败且不留孤儿考试', async () => {
    const examRepo = ds.getRepository(Exam);
    const before = await examRepo.count();
    // 池只有 2 道（manual + 已确认 AI），要 3 道应失败
    await expect(exams.create(adminId, 'admin', { name: 't6-fail', bankId: bankAId, config: { single: { count: 3, score: 1 } } })).rejects.toThrow('可组卷题目数量不足');
    expect(await examRepo.count()).toBe(before);
  });

  test('updateQuestion 确认/取消确认 AI 题（写 verifiedAt，保留 aiGenerated）', async () => {
    await banks.updateQuestion(qAiPending1.id, adminId, 'admin', { verified: true });
    let q = await ds.getRepository(Question).findOneBy({ id: qAiPending1.id });
    expect(q!.verifiedAt).not.toBeNull();
    expect(q!.aiGenerated).toBe(1); // 生成标识不因确认而消失
    await banks.updateQuestion(qAiPending1.id, adminId, 'admin', { verified: false });
    q = await ds.getRepository(Question).findOneBy({ id: qAiPending1.id });
    expect(q!.verifiedAt).toBeNull();
  });

  test('批量确认仅作用于本题库的 AI 生成题', async () => {
    const res = await banks.verifyQuestions(bankAId, adminId, 'admin', { ids: [qAiPending1.id, qAiPending2.id, qManual.id, qAiOtherBank.id] });
    expect(res.verified).toBe(2);
    const qRepo = ds.getRepository(Question);
    expect((await qRepo.findOneBy({ id: qAiPending1.id }))!.verifiedAt).not.toBeNull();
    expect((await qRepo.findOneBy({ id: qAiPending2.id }))!.verifiedAt).not.toBeNull();
    // 非 AI 题与他库题不受影响
    expect((await qRepo.findOneBy({ id: qManual.id }))!.verifiedAt).toBeNull();
    expect((await qRepo.findOneBy({ id: qAiOtherBank.id }))!.verifiedAt).toBeNull();
  });

  test('非题库所有者无权确认（越权拦截）', async () => {
    await expect(banks.verifyQuestions(bankAId, otherId, 'user', { ids: [qAiPending1.id] })).rejects.toThrow('无权操作此题库');
    await expect(banks.updateQuestion(qAiPending2.id, otherId, 'user', { verified: true })).rejects.toThrow('无权操作此题库');
  });

  test('listQuestions 支持 aiGenerated/verified 筛选', async () => {
    const pending = await banks.listQuestions(bankAId, adminId, 'admin', { aiGenerated: '1', verified: '0' });
    expect(pending.total).toBe(0); // 两道 AI 题均已批量确认
    const verified = await banks.listQuestions(bankAId, adminId, 'admin', { aiGenerated: '1', verified: '1' });
    expect(verified.total).toBe(3); // 初始已确认 1 道 + 批量确认 2 道
    const nonAi = await banks.listQuestions(bankAId, adminId, 'admin', { aiGenerated: '0' });
    expect(nonAi.total).toBe(1);
  });
});
