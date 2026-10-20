import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, Exam, ExamPaper, ExamRecord, WrongQuestion, QuestionStat } from './entities';
import { AccessModule } from './access';
import { ExamsService } from './exams';

describe('ExamsService - TASK-005', () => {
  let service: ExamsService;
  let ds: DataSource;
  let userId: number;
  let examId: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([Exam, ExamPaper, ExamRecord, Question, QuestionBank, WrongQuestion, QuestionStat]),
      ],
      providers: [ExamsService],
    }).compile();
    service = moduleRef.get(ExamsService);
    ds = moduleRef.get(DataSource);

    const user = await ds.getRepository(User).save({ username: 'examinee', password: 'x', role: 'admin' });
    userId = user.id;
    const bank = await ds.getRepository(QuestionBank).save({ name: 'test-bank', subject: 'test', visibility: 'shared', ownerId: userId, tags: '[]' });
    const qs = await ds.getRepository(Question).save([
      { bankId: bank.id, type: 'single', content: 'Q1', optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]), answer: 'A', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0 },
      { bankId: bank.id, type: 'single', content: 'Q2', optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]), answer: 'B', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0 },
      { bankId: bank.id, type: 'judge', content: 'Q3', answer: '正确', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0 },
    ]);
    const exam = await ds.getRepository(Exam).save({
      name: 'test-exam', bankId: bank.id, creatorId: userId,
      totalScore: 30, passScore: 18, durationMinutes: 30,
      configJson: JSON.stringify({ single: { count: 2, score: 10 }, judge: { count: 1, score: 10 } }),
      status: 'published',
    });
    examId = exam.id;
    let sort = 0;
    for (const q of qs) {
      await ds.getRepository(ExamPaper).save({ examId: exam.id, questionId: q.id, score: 10, sortOrder: sort++ });
    }
  });

  afterAll(async () => { await ds.destroy(); });

  test('首次提交正常完成', async () => {
    const start = await service.start(userId, examId);
    expect(start.recordId).toBeDefined();
    expect(start.questions).toHaveLength(3);
    const answers = start.questions.map(q => ({ questionId: q.questionId, userAnswer: 'A' }));
    const result = await service.submit(userId, { recordId: start.recordId, answers, usedSeconds: 300 });
    expect(result.score).toBeDefined();
    expect(result.totalCount).toBe(3);
    expect(result.correctCount).toBeDefined();
    expect(result.passed).toBeDefined();
  });

  test('重复提交被拒绝', async () => {
    const start = await service.start(userId, examId);
    const answers = start.questions.map(q => ({ questionId: q.questionId, userAnswer: 'A' }));
    await service.submit(userId, { recordId: start.recordId, answers, usedSeconds: 100 });
    await expect(
      service.submit(userId, { recordId: start.recordId, answers, usedSeconds: 200 }),
    ).rejects.toThrow('该记录已交卷');
  });

  test('服务端计时：usedSeconds 从 startedAt 计算，不信任客户端', async () => {
    const start = await service.start(userId, examId);
    // 等待 1.5 秒确保 usedSeconds > 0
    await new Promise(resolve => setTimeout(resolve, 1500));
    const answers = start.questions.map(q => ({ questionId: q.questionId, userAnswer: 'A' }));
    // 客户端传 usedSeconds=99999，服务端应忽略，用 startedAt 计算
    await service.submit(userId, { recordId: start.recordId, answers, usedSeconds: 99999 });
    const rec = await ds.getRepository(ExamRecord).findOneBy({ id: start.recordId });
    expect(rec!.usedSeconds).toBeGreaterThan(0);
    expect(rec!.usedSeconds).toBeLessThan(99999);
  });

  test('历史记录返回考试名称与及格线（回归：AS 别名键映射）', async () => {
    const rows = await service.listRecords(userId);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const r of rows) {
      expect(r.examName).toBe('test-exam');
      expect(r.passScore).toBe(18);
    }
  });
});
