import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, PracticeSession, PracticeAnswer, WrongQuestion, QuestionStat } from './entities';
import { PracticeService } from './practice';

describe('PracticeService', () => {
  let service: PracticeService;
  let ds: DataSource;
  let userId: number;
  let bankId: number;
  const seededAnswers: Record<number, string> = {};

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        TypeOrmModule.forFeature([PracticeSession, PracticeAnswer, Question, QuestionBank, WrongQuestion, QuestionStat]),
      ],
      providers: [PracticeService],
    }).compile();
    service = moduleRef.get(PracticeService);
    ds = moduleRef.get(DataSource);

    const user = await ds.getRepository(User).save({ username: 'tester', password: 'x', role: 'admin' });
    userId = user.id;
    const bank = await ds.getRepository(QuestionBank).save({ name: 'test-bank', subject: 'test', visibility: 'shared', ownerId: userId, tags: '[]' });
    bankId = bank.id;
    const qs = await ds.getRepository(Question).save([
      { bankId, type: 'single', content: 'Q1', optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]), answer: 'A', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0 },
      { bankId, type: 'judge', content: 'Q2', answer: '正确', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0 },
      { bankId, type: 'single', content: 'Q3', optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]), answer: 'B', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0 },
    ]);
    qs.forEach(q => { seededAnswers[q.id] = q.answer; });
  });

  afterAll(async () => { await ds.destroy(); });

  // 恢复不可变性测试中修改的答案
  afterEach(async () => {
    for (const [id, ans] of Object.entries(seededAnswers)) {
      await ds.getRepository(Question).update(Number(id), { answer: ans });
    }
  });

  describe('TASK-003: 会话固化与提交校验', () => {
    test('start() 在 settings 中存储题目快照（含答案）', async () => {
      const res = await service.start(userId, 'admin', { bankId, mode: 'sequential', count: 3 });
      const session = await ds.getRepository(PracticeSession).findOneBy({ id: res.session.id });
      const settings = JSON.parse(session!.settings);
      expect(settings.questions).toBeDefined();
      expect(settings.questions).toHaveLength(3);
      expect(settings.questions[0]).toHaveProperty('answer');
      expect(settings.questions[0]).toHaveProperty('type');
      expect(settings.questions[0]).toHaveProperty('bankId');
    });

    test('submit() 拒绝会话外的题目', async () => {
      const res = await service.start(userId, 'admin', { bankId, mode: 'sequential', count: 1 });
      await expect(
        service.submit(userId, { sessionId: res.session.id, answers: [{ questionId: 99999, userAnswer: 'A' }] }),
      ).rejects.toThrow('不属于本练习会话');
    });

    test('submit() 去重：同一题只取首次答案', async () => {
      const res = await service.start(userId, 'admin', { bankId, mode: 'sequential', count: 1 });
      const qid = res.questions[0].id;
      const result = await service.submit(userId, {
        sessionId: res.session.id,
        answers: [
          { questionId: qid, userAnswer: 'A' },
          { questionId: qid, userAnswer: 'B' },
        ],
      });
      const qResults = result.result.filter(r => r.questionId === qid);
      expect(qResults).toHaveLength(1);
      expect(qResults[0].userAnswer).toBe('A');
    });

    test('submit() 缺失答案按未答处理，不缩小总题数', async () => {
      const res = await service.start(userId, 'admin', { bankId, mode: 'sequential', count: 3 });
      // 只提交 1 个答案，剩余 2 题不提交
      const result = await service.submit(userId, {
        sessionId: res.session.id,
        answers: [{ questionId: res.questions[0].id, userAnswer: 'A' }],
      });
      expect(result.totalCount).toBe(3);
      expect(result.result).toHaveLength(3);
    });

    test('submit() 从快照评分：题库修改不影响已开始会话', async () => {
      const res = await service.start(userId, 'admin', { bankId, mode: 'sequential', count: 1 });
      const qid = res.questions[0].id;
      const originalAnswer = seededAnswers[qid];
      // start 后修改 DB 中题目的答案
      await ds.getRepository(Question).update(qid, { answer: 'WRONG_ANSWER' });
      // 用原始答案提交，快照中存的仍是原始答案
      const result = await service.submit(userId, {
        sessionId: res.session.id,
        answers: [{ questionId: qid, userAnswer: originalAnswer }],
      });
      expect(result.result[0].isCorrect).toBe(true);
      expect(result.result[0].correctAnswer).toBe(originalAnswer);
    });

    test('submit() 正常评分：正确答案判 true，错误答案判 false', async () => {
      const res = await service.start(userId, 'admin', { bankId, mode: 'sequential', count: 3 });
      const q1 = res.questions[0]; // answer=A
      const q2 = res.questions[1]; // answer=正确
      const q3 = res.questions[2]; // answer=B
      const result = await service.submit(userId, {
        sessionId: res.session.id,
        answers: [
          { questionId: q1.id, userAnswer: 'A' },    // 正确
          { questionId: q2.id, userAnswer: '正确' },  // 正确
          { questionId: q3.id, userAnswer: 'A' },    // 错误（答案是B）
        ],
      });
      expect(result.correctCount).toBe(2);
      expect(result.result[0].isCorrect).toBe(true);
      expect(result.result[1].isCorrect).toBe(true);
      expect(result.result[2].isCorrect).toBe(false);
    });
  });

  describe('TASK-005: 提交幂等', () => {
    test('首次提交正常完成', async () => {
      const res = await service.start(userId, 'admin', { bankId, mode: 'sequential', count: 1 });
      const result = await service.submit(userId, {
        sessionId: res.session.id,
        answers: [{ questionId: res.questions[0].id, userAnswer: 'A' }],
      });
      expect(result.score).toBeDefined();
      expect(result.result).toHaveLength(1);
    });

    test('重复提交被拒绝', async () => {
      const res = await service.start(userId, 'admin', { bankId, mode: 'sequential', count: 1 });
      await service.submit(userId, {
        sessionId: res.session.id,
        answers: [{ questionId: res.questions[0].id, userAnswer: 'A' }],
      });
      await expect(
        service.submit(userId, {
          sessionId: res.session.id,
          answers: [{ questionId: res.questions[0].id, userAnswer: 'B' }],
        }),
      ).rejects.toThrow('该练习已交卷');
    });
  });
});
