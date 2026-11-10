import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, PracticeSession, PracticeAnswer, WrongQuestion, Exam, ExamRecord, QuestionStat, UncertainMark } from './entities';
import { AccessModule } from './access';
import { StatsService } from './stats';

// TASK-007: /stats/domains 按知识域聚合的固定样例测试
describe('StatsService.domains（知识域掌握度）', () => {
  let service: StatsService;
  let ds: DataSource;
  let uid: number; // 主用户
  let otherId: number; // 另一用户（隔离验证）
  const qs: Record<string, number> = {};

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([QuestionBank, Question, PracticeSession, PracticeAnswer, WrongQuestion, Exam, ExamRecord, QuestionStat, UncertainMark]),
      ],
      providers: [StatsService],
    }).compile();
    service = moduleRef.get(StatsService);
    ds = moduleRef.get(DataSource);

    const users = await ds.getRepository(User).save([
      { username: 'stat-user', password: 'x', role: 'user' },
      { username: 'stat-other', password: 'x', role: 'user' },
    ]);
    uid = users[0].id;
    otherId = users[1].id;
    const bank = await ds.getRepository(QuestionBank).save({ name: 'stats-bank', subject: 'test', visibility: 'shared', ownerId: uid, tags: '[]' });

    const single = (content: string, tags: string, answer: string) =>
      ({ bankId: bank.id, type: 'single', content, optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]), answer, difficulty: 3, tags, source: 'manual', aiGenerated: 0 });
    const rows = await ds.getRepository(Question).save([
      single('q1', '["域A"]', 'A'),
      single('q2', '["域A"]', 'B'),
      { bankId: bank.id, type: 'essay', content: 'q3', answer: '参考要点', difficulty: 3, tags: '["域A"]', source: 'manual', aiGenerated: 0 },
      single('q4', '["域B"]', 'A'),
      { bankId: bank.id, type: 'judge', content: 'q5', answer: '错误', difficulty: 3, tags: '["域B"]', source: 'manual', aiGenerated: 0 },
      single('q6', '[]', 'A'),
    ]);
    ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].forEach((k, i) => { qs[k] = rows[i].id; });

    // 主用户练习：q1 对、q2 错、q3 简答待判（不计入判分样本）
    const s1 = await ds.getRepository(PracticeSession).save({ userId: uid, bankId: bank.id, mode: 'random', totalCount: 3, correctCount: 1, score: 33 });
    const ans = ds.getRepository(PracticeAnswer);
    await ans.save([
      { sessionId: s1.id, questionId: qs.q1, userAnswer: 'A', isCorrect: 1, answeredAt: new Date() },
      { sessionId: s1.id, questionId: qs.q2, userAnswer: 'A', isCorrect: 0, answeredAt: new Date() },
      { sessionId: s1.id, questionId: qs.q3, userAnswer: '写了一些', isCorrect: null, answeredAt: new Date() },
    ]);
    // 其他用户的作答：不得计入主用户统计
    const s2 = await ds.getRepository(PracticeSession).save({ userId: otherId, bankId: bank.id, mode: 'random', totalCount: 1, correctCount: 1, score: 100 });
    await ans.save([{ sessionId: s2.id, questionId: qs.q1, userAnswer: 'A', isCorrect: 1, answeredAt: new Date() }]);

    // 主用户考试：q4、q5 全对（从快照+answersJson 重算）；另有一条未交卷记录应被忽略
    const recRepo = ds.getRepository(ExamRecord);
    await recRepo.save({
      examId: 1, userId: uid, startedAt: new Date(), submittedAt: new Date(), totalCount: 2,
      snapshotJson: JSON.stringify([
        { questionId: qs.q4, type: 'single', answer: 'A', score: 5, bankId: bank.id },
        { questionId: qs.q5, type: 'judge', answer: '错误', score: 5, bankId: bank.id },
      ]),
      answersJson: JSON.stringify({ [qs.q4]: 'A', [qs.q5]: '错误' }),
    });
    await recRepo.save({ examId: 2, userId: uid, startedAt: new Date(), totalCount: 0, snapshotJson: '[]', answersJson: '{}' });

    // 错题：q2 复发（wrongCount=2）且昨天到期；q4 仅错过一次且明天才到期
    const wrong = ds.getRepository(WrongQuestion);
    const yesterday = new Date(Date.now() - 24 * 3600 * 1000);
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
    await wrong.save([
      { userId: uid, questionId: qs.q2, bankId: bank.id, wrongCount: 2, mastered: 0, dueAt: yesterday },
      { userId: uid, questionId: qs.q4, bankId: bank.id, wrongCount: 1, mastered: 0, dueAt: tomorrow },
    ]);

    // 交互热度（站内口径，与个人掌握度分开）
    await ds.getRepository(QuestionStat).save([
      { questionId: qs.q1, bankId: bank.id, heatScore: 10 },
      { questionId: qs.q4, bankId: bank.id, heatScore: 5 },
    ]);
  });

  afterAll(async () => { await ds.destroy(); });

  test('域聚合：正确率/判分样本/覆盖率/复发/到期/热度', async () => {
    const { domains } = await service.domains(uid, 'user');
    const byName = Object.fromEntries(domains.map((d: any) => [d.domain, d]));

    const a = byName['域A'];
    expect(a).toMatchObject({ attempts: 3, graded: 2, correctRate: 50, answeredQuestions: 3, totalQuestions: 3, coverage: 100, wrongTotal: 1, wrongOpen: 1, relapseCount: 1, relapseRate: 100, dueCount: 1, heat: 10 });

    const b = byName['域B'];
    expect(b).toMatchObject({ attempts: 2, graded: 2, correctRate: 100, heat: 5, wrongTotal: 1, wrongOpen: 1, relapseCount: 0, relapseRate: 0, dueCount: 0 });

    // 未作答的域排在最后，正确率为 null 而不是 0
    const untagged = byName['未标注'];
    expect(untagged).toMatchObject({ attempts: 0, correctRate: null, coverage: 0, totalQuestions: 1 });
  });

  test('排序：有判分样本的按正确率升序（薄弱在前），无样本殿后', async () => {
    const { domains } = await service.domains(uid, 'user');
    expect(domains.map((d: any) => d.domain)).toEqual(['域A', '域B', '未标注']);
  });

  test('趋势：近 7 天 + 累计，样本量随行（简答待判计入作答不计入判分）', async () => {
    const { trend, totals } = await service.domains(uid, 'user');
    expect(trend).toHaveLength(7);
    const today = trend[trend.length - 1];
    expect(today).toMatchObject({ answered: 5, graded: 4, correct: 3, rate: 75 });
    expect(trend.slice(0, 6).every((t: any) => t.answered === 0 && t.rate === null)).toBe(true);
    expect(totals).toMatchObject({ attempts: 5, graded: 4, correct: 3, correctRate: 75 });
  });

  test('用户隔离：其他用户的作答与错题不计入', async () => {
    const { domains, totals } = await service.domains(otherId, 'user');
    expect(totals).toMatchObject({ attempts: 1, graded: 1, correct: 1 });
    const a = domains.find((d: any) => d.domain === '域A');
    expect(a).toMatchObject({ attempts: 1, correctRate: 100, wrongTotal: 0, dueCount: 0 });
  });
});

/** 回归：dashboard recent 的 AS 别名与映射键不一致会导致题库名为空 */
describe('StatsService.dashboard（总览）', () => {
  test('recent 带题库名；拿不准计数为 0', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([QuestionBank, Question, PracticeSession, PracticeAnswer, WrongQuestion, Exam, ExamRecord, QuestionStat, UncertainMark]),
      ],
      providers: [StatsService],
    }).compile();
    const service = moduleRef.get(StatsService);
    const ds = moduleRef.get(DataSource);
    const user = await ds.getRepository(User).save({ username: 'dash-user', password: 'x', role: 'user' });
    const bank = await ds.getRepository(QuestionBank).save({ name: 'dash-bank', subject: 'test', visibility: 'shared', ownerId: user.id, tags: '[]' });
    await ds.getRepository(PracticeSession).save({ userId: user.id, bankId: bank.id, mode: 'random', totalCount: 1, correctCount: 1, score: 100 });

    const d = await service.dashboard(user.id, 'user');
    expect(d.recent.length).toBeGreaterThan(0);
    expect(d.recent[0].bankName).toBe('dash-bank');
    expect(d.uncertainCount).toBe(0);
    expect(d.uncertainDue).toBe(0);
    await ds.destroy();
  });

  /** #7 首页待回看口径：N=全部未清除标记，M=已到期；已掌握不计入（新标记 dueAt=次日时 N>0 而 M=0 是正常态） */
  test('待回看双口径：uncertainCount=未清除总数，uncertainDue=已到期数', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([QuestionBank, Question, PracticeSession, PracticeAnswer, WrongQuestion, Exam, ExamRecord, QuestionStat, UncertainMark]),
      ],
      providers: [StatsService],
    }).compile();
    const service = moduleRef.get(StatsService);
    const ds = moduleRef.get(DataSource);
    const user = await ds.getRepository(User).save({ username: 'dash-u2', password: 'x', role: 'user' });
    const bank = await ds.getRepository(QuestionBank).save({ name: 'dash-bank2', subject: 'test', visibility: 'shared', ownerId: user.id, tags: '[]' });
    const q = await ds.getRepository(Question).save({ bankId: bank.id, type: 'single', content: 'q', optionsJson: '[]', answer: 'A', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0 });
    const marks = await ds.getRepository(UncertainMark).save([
      { userId: user.id, questionId: q.id, source: 'practice', dueAt: new Date(Date.now() - 86400000) }, // 未到期→已到期
      { userId: user.id, questionId: q.id, source: 'practice', dueAt: new Date(Date.now() + 86400000) }, // 未掌握但未到期：只计 N
      { userId: user.id, questionId: q.id, source: 'practice', dueAt: new Date(Date.now() - 86400000), masteredAt: new Date() }, // 已掌握：两个口径都不计
    ]);
    expect(marks).toHaveLength(3);
    const d = await service.dashboard(user.id, 'user');
    expect(d.uncertainCount).toBe(2);
    expect(d.uncertainDue).toBe(1);
    await ds.destroy();
  });
});
