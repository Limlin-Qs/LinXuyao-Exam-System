import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, QuestionStat, Exam, ExamPaper, ExamRecord, WrongQuestion, AiConfig } from './entities';
import { BanksService } from './banks';
import { ExamsService } from './exams';
import { AiService } from './ai';
import { AccessModule } from './access';
import { isExamPoolEligible, REAL_EXAM_SOURCE } from './common';

/**
 * 真题准入闸门：官方不公布标准答案，网络真题均为回忆版。
 * 未人工核实的真题不得进入正式组卷与押题口径（docs/knowledge-map.md 第三节）；
 * 核实（verifiedAt 非空）后与已确认 AI 题同等准入；练习/复习不受限。
 */
describe('真题准入闸门 - real exam gate', () => {
  let banks: BanksService;
  let exams: ExamsService;
  let ai: AiService;
  let ds: DataSource;
  let adminId: number;
  let bankId: number;
  let qManual: Question;
  let qRealPending: Question;
  let qRealVerified: Question;
  let qAiVerified: Question;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([QuestionBank, Question, QuestionStat, Exam, ExamPaper, ExamRecord, WrongQuestion, AiConfig]),
      ],
      providers: [BanksService, ExamsService, AiService],
    }).compile();
    banks = moduleRef.get(BanksService);
    exams = moduleRef.get(ExamsService);
    ai = moduleRef.get(AiService);
    ds = moduleRef.get(DataSource);

    adminId = (await ds.getRepository(User).save({ username: 'admin-gate', password: 'x', role: 'admin' })).id;
    bankId = (await ds.getRepository(QuestionBank).save({ name: 'real-exam-bank', subject: '系统架构设计师', visibility: 'private', ownerId: adminId, tags: '[]' })).id;

    const qRepo = ds.getRepository(Question);
    const mk = (over: Partial<Question> & { content: string }) =>
      qRepo.save({ bankId, type: 'single', optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]), answer: 'A', difficulty: 3, tags: '[]', aiGenerated: 0, ...over } as any);
    qManual = await mk({ content: 'manual-q', source: 'manual' });
    qRealPending = await mk({ content: 'real-q-pending', source: REAL_EXAM_SOURCE });
    qRealVerified = await mk({ content: 'real-q-verified', source: REAL_EXAM_SOURCE, verifiedAt: new Date() });
    qAiVerified = await mk({ content: 'ai-q-verified', source: 'ai', aiGenerated: 1, verifiedAt: new Date() });
  });

  afterAll(async () => { await ds.destroy(); });

  test('isExamPoolEligible：非 AI 题/已确认 AI 题/已核实真题准入，未核实真题排除', () => {
    expect(isExamPoolEligible({ aiGenerated: 0, verifiedAt: null, source: 'manual' })).toBe(true);
    expect(isExamPoolEligible({ aiGenerated: 1, verifiedAt: new Date(), source: 'ai' })).toBe(true);
    expect(isExamPoolEligible({ aiGenerated: 0, verifiedAt: new Date(), source: REAL_EXAM_SOURCE })).toBe(true);
    expect(isExamPoolEligible({ aiGenerated: 0, verifiedAt: null, source: REAL_EXAM_SOURCE })).toBe(false);
    expect(isExamPoolEligible({ aiGenerated: 1, verifiedAt: null, source: 'ai' })).toBe(false);
  });

  test('组卷池排除未核实真题：只抽到 manual + 已核实真题 + 已确认 AI 题', async () => {
    const exam = await exams.create(adminId, 'admin', { name: 'gate-exam', bankId, config: { single: { count: 3, score: 1 } } });
    const papers = await ds.getRepository(ExamPaper).findBy({ examId: exam.id });
    expect(papers.map(p => p.questionId).sort((a, b) => a - b))
      .toEqual([qManual.id, qRealVerified.id, qAiVerified.id].sort((a, b) => a - b));
    expect(papers.some(p => p.questionId === qRealPending.id)).toBe(false);
  });

  test('可组卷数量不足时给出真题提示且不落孤儿考试', async () => {
    const before = await ds.getRepository(Exam).count();
    await expect(exams.create(adminId, 'admin', { name: 'gate-fail', bankId, config: { single: { count: 4, score: 1 } } }))
      .rejects.toThrow('真题需核对答案后再进正式卷');
    expect(await ds.getRepository(Exam).count()).toBe(before);
  });

  test('押题口径同步排除未核实真题（excludedUnverified 计数）', async () => {
    const res = await ai.predict(adminId, 'admin', { bankId });
    expect(res.excludedUnverified).toBe(1); // 仅 qRealPending 被排除
    expect(res.poolVersion).toBe(2);
    const hotIds = res.hotQuestions.map((h: any) => h.questionId);
    expect(hotIds).not.toContain(qRealPending.id);
  });

  test('人工核实真题后即可进入正式卷', async () => {
    await banks.updateQuestion(qRealPending.id, adminId, 'admin', { verified: true });
    const q = await ds.getRepository(Question).findOneBy({ id: qRealPending.id });
    expect(q!.verifiedAt).not.toBeNull();
    expect(q!.aiGenerated).toBe(0); // 真题不因核实而变成 AI 题，来源标识保留
    expect(q!.source).toBe(REAL_EXAM_SOURCE);
    // 取消核实后重新被排除
    await banks.updateQuestion(qRealPending.id, adminId, 'admin', { verified: false });
    expect((await ds.getRepository(Question).findOneBy({ id: qRealPending.id }))!.verifiedAt).toBeNull();
  });

  test('批量确认作用于真题与 AI 题（含来源筛选）', async () => {
    const r = await banks.verifyQuestions(bankId, adminId, 'admin', { ids: [qRealPending.id, qAiVerified.id, qManual.id] });
    expect(r.verified).toBe(2); // 真题 1 + AI 题 1；非 AI 非真题不受影响
    expect((await ds.getRepository(Question).findOneBy({ id: qManual.id }))!.verifiedAt).toBeNull();

    const pendingReal = await banks.listQuestions(bankId, adminId, 'admin', { source: REAL_EXAM_SOURCE, verified: '0' });
    expect(pendingReal.total).toBe(0);
    const allReal = await banks.listQuestions(bankId, adminId, 'admin', { source: REAL_EXAM_SOURCE });
    expect(allReal.total).toBe(2);
  });
});
