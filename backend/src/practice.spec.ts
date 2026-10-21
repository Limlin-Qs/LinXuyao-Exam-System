import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, PracticeSession, PracticeAnswer, WrongQuestion, QuestionStat } from './entities';
import { AccessModule } from './access';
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
        AccessModule,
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
    // #11 审核门：手工/导入题入库需过审才进练习题池；此处置 verifiedAt 模拟存量回填（migrate-review-gate）
    const qs = await ds.getRepository(Question).save([
      { bankId, type: 'single', content: 'Q1', optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]), answer: 'A', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0, verifiedAt: new Date() },
      { bankId, type: 'judge', content: 'Q2', answer: '正确', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0, verifiedAt: new Date() },
      { bankId, type: 'single', content: 'Q3', optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]), answer: 'B', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0, verifiedAt: new Date() },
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

  describe('#9 判分反馈回显选项文本', () => {
    test('submit() 结果逐题带题干/题型/选项文本与作答快照', async () => {
      const res = await service.start(userId, 'admin', { bankId, mode: 'sequential', count: 3 });
      const result = await service.submit(userId, {
        sessionId: res.session.id,
        answers: [
          { questionId: res.questions[0].id, userAnswer: 'B' }, // 答错：反馈需能回显错误选项与正确选项的文本
          { questionId: res.questions[1].id, userAnswer: '正确' },
          { questionId: res.questions[2].id, userAnswer: 'B' },
        ],
      });
      const wrong = result.result[0];
      expect(wrong.content).toBe('Q1');
      expect(wrong.type).toBe('single');
      expect(wrong.options).toEqual([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]);
      expect(wrong.userAnswer).toBe('B');
      expect(wrong.correctAnswer).toBe('A');
      // 判断题无选项数组：返回空数组，前端按「正确/错误」固定展开
      const judge = result.result[1];
      expect(judge.type).toBe('judge');
      expect(judge.options).toEqual([]);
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

  describe('TASK-007: 按知识域筛选', () => {
    let dbank: number;
    const dq: Record<string, number> = {};

    beforeAll(async () => {
      dbank = (await ds.getRepository(QuestionBank).save({ name: 'domain-bank', subject: 'test', visibility: 'shared', ownerId: userId, tags: '[]' })).id;
      const single = (content: string, tags: string) =>
        ({ bankId: dbank, type: 'single', content, optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]), answer: 'A', difficulty: 3, tags, source: 'manual', aiGenerated: 0, verifiedAt: new Date() });
      const rows = await ds.getRepository(Question).save([
        single('d1', '["域X"]'),
        { bankId: dbank, type: 'judge', content: 'd2', answer: '正确', difficulty: 3, tags: '["域X"]', source: 'manual', aiGenerated: 0, verifiedAt: new Date() },
        single('d3', '["域Y"]'),
        single('d4', '[]'),
      ]);
      ['d1', 'd2', 'd3', 'd4'].forEach((k, i) => { dq[k] = rows[i].id; });
      // 错题：d1（域X）与 d3（域Y）各一条未掌握记录
      await ds.getRepository(WrongQuestion).save([
        { userId, questionId: dq.d1, bankId: dbank, wrongCount: 1, mastered: 0 },
        { userId, questionId: dq.d3, bankId: dbank, wrongCount: 1, mastered: 0 },
      ]);
    });

    test('start() domain 只返回 tags[0] 匹配的题目', async () => {
      const res = await service.start(userId, 'admin', { bankId: dbank, mode: 'sequential', count: 10, domain: '域X' });
      expect(res.questions).toHaveLength(2);
      expect(res.questions.every((q: any) => q.tags[0] === '域X')).toBe(true);
    });

    test('start() domain=未标注 命中无标签题目（与 /stats/domains 口径一致）', async () => {
      const res = await service.start(userId, 'admin', { bankId: dbank, mode: 'sequential', count: 10, domain: '未标注' });
      expect(res.questions).toHaveLength(1);
      expect(res.questions[0].tags).toEqual([]);
    });

    test('start() 无匹配知识域时给出明确错误', async () => {
      await expect(
        service.start(userId, 'admin', { bankId: dbank, mode: 'random', count: 5, domain: '不存在域' }),
      ).rejects.toThrow('暂无可用题目');
    });

    test('start() 错题模式下 domain 同样生效', async () => {
      const res = await service.start(userId, 'admin', { bankId: dbank, mode: 'wrong', count: 10, domain: '域X' });
      expect(res.questions).toHaveLength(1);
      expect(res.questions[0].id).toBe(dq.d1);
    });

    test('start() settings 记录 domain 供回溯', async () => {
      const res = await service.start(userId, 'admin', { bankId: dbank, mode: 'random', count: 1, domain: '域X' });
      const session = await ds.getRepository(PracticeSession).findOneBy({ id: res.session.id });
      expect(JSON.parse(session!.settings).domain).toBe('域X');
    });
  });
});

/** 需求3 练习记录：列表/详情的题库名映射（回归：AS 别名与 r.b_name 不一致导致题库列为空） */
describe('练习记录 bankName 映射', () => {
  let service: PracticeService;
  let ds: DataSource;
  let userId: number;
  let bankId: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([PracticeSession, PracticeAnswer, Question, QuestionBank, WrongQuestion, QuestionStat]),
      ],
      providers: [PracticeService],
    }).compile();
    service = moduleRef.get(PracticeService);
    ds = moduleRef.get(DataSource);
    const user = await ds.getRepository(User).save({ username: 'tester2', password: 'x', role: 'admin' });
    userId = user.id;
    const bank = await ds.getRepository(QuestionBank).save({ name: 'bankName回归库', subject: 'test', visibility: 'shared', ownerId: userId, tags: '[]' });
    bankId = bank.id;
    await ds.getRepository(Question).save([
      { bankId, type: 'single', content: 'Q1', optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]), answer: 'A', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0, verifiedAt: new Date() },
    ]);
  });

  afterAll(async () => { await ds.destroy(); });

  test('history() 返回题库名；sessionDetail() 会话对象附带 bankName', async () => {
    const start = await service.start(userId, 'admin', { bankId, mode: 'random', count: 1 });
    await service.submit(userId, { sessionId: start.session.id, answers: [] });

    const rows = await service.history(userId);
    const row = rows.find((r: any) => r.id === start.session.id);
    expect(row).toBeDefined();
    expect(row!.bankName).toBe('bankName回归库');

    const detail = await service.sessionDetail(userId, start.session.id);
    expect(detail.session.bankName).toBe('bankName回归库');
  });
});
