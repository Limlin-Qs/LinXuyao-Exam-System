import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, QuestionStat, Exam, ExamPaper, AiConfig } from './entities';
import { AccessModule } from './access';
import { AiService } from './ai';

/** 押题题池口径 v2 固定样例：未确认 AI 题不进热度榜/知识点热度/押题卷；押题卷分值自洽 */
describe('押题题池口径 v2 - ai.predict', () => {
  let svc: AiService;
  let ds: DataSource;
  let adminId: number;
  let otherId: number;
  let bankId: number;
  let qIds: { v1: number; m1: number; m2: number; m3: number; m4: number; m5: number; p1: number };

  const optJson = JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([AiConfig, Question, QuestionStat, QuestionBank, Exam, ExamPaper]),
      ],
      providers: [AiService],
    }).compile();
    svc = moduleRef.get(AiService);
    ds = moduleRef.get(DataSource);

    const admin = await ds.getRepository(User).save({ username: 'admin-pred', password: 'x', role: 'admin' });
    const other = await ds.getRepository(User).save({ username: 'other-pred', password: 'x', role: 'user' });
    adminId = admin.id;
    otherId = other.id;
    const bank = await ds.getRepository(QuestionBank).save({ name: 'pred-bank', subject: '系统架构设计师', visibility: 'private', ownerId: adminId, tags: '[]' });
    bankId = bank.id;

    // 固定样例：5 道手工题(m*，#11 后视为已回填过审) + 1 道已确认 AI 题(v1) + 1 道未确认 AI 题(p1，热度最高)
    const qRepo = ds.getRepository(Question);
    const mk = (content: string, tags: string[], over: Partial<Question> = {}) =>
      qRepo.save({ bankId, type: 'single', content, optionsJson: optJson, answer: 'A', difficulty: 3, tags: JSON.stringify(tags), source: 'manual', aiGenerated: 0, verifiedAt: new Date(), ...over } as any);
    const m1 = await mk('m1', ['架构设计']);
    const m2 = await mk('m2', ['架构设计']);
    const m3 = await mk('m3', ['数据库系统']);
    const m4 = await mk('m4', ['软件工程']);
    const m5 = await mk('m5', ['计算机网络']);
    const v1 = await mk('v1', ['信息安全'], { source: 'ai', aiGenerated: 1, verifiedAt: new Date() });
    const p1 = await mk('p1', ['系统可靠性'], { source: 'ai', aiGenerated: 1, verifiedAt: null });
    qIds = { v1: v1.id, m1: m1.id, m2: m2.id, m3: m3.id, m4: m4.id, m5: m5.id, p1: p1.id };

    // 热度固定样例：p1(100) > v1(90) > m1(80) > m2(70) > m3(60) > m4(50) > m5(40)
    const sRepo = ds.getRepository(QuestionStat);
    const stat = (questionId: number, heat: number, attempts: number, correct: number) =>
      sRepo.save({ questionId, bankId, totalAttempts: attempts, correctCount: correct, dailyJson: '{}', heatScore: heat, extraJson: '{}' } as any);
    await stat(p1.id, 100, 10, 2);
    await stat(v1.id, 90, 10, 5);
    await stat(m1.id, 80, 8, 6);
    await stat(m2.id, 70, 6, 3);
    await stat(m3.id, 60, 5, 5);
    await stat(m4.id, 50, 4, 2);
    await stat(m5.id, 40, 2, 1);
  });

  afterAll(async () => { await ds.destroy(); });

  test('热度榜剔除未确认 AI 题，排序为固定样例', async () => {
    const r = await svc.predict(adminId, 'admin', { bankId });
    expect(r.poolVersion).toBe(2);
    expect(r.excludedUnverified).toBe(1);
    expect(r.hotQuestions.map(h => h.questionId)).toEqual([qIds.v1, qIds.m1, qIds.m2, qIds.m3, qIds.m4, qIds.m5]);
    expect(r.hotQuestions.every(h => h.content)).toBe(true); // 池内题目均带内容摘要
  });

  test('知识点热度仅统计题池口径内的题目（固定样例排序）', async () => {
    const r = await svc.predict(adminId, 'admin', { bankId });
    expect(r.tagHeat.map(t => t.tag)).toEqual(['架构设计', '信息安全', '数据库系统', '软件工程', '计算机网络']);
    expect(r.tagHeat.find(t => t.tag === '架构设计')!.heat).toBe(150); // m1(80)+m2(70)，p1 的 100 分不计入
    expect(r.tagHeat.some(t => t.tag === '系统可靠性')).toBe(false); // 未确认 AI 题的标签不出现
  });

  test('押题卷只含题池题，分值与 totalScore 自洽', async () => {
    const r = await svc.predict(adminId, 'admin', { bankId, withExam: true });
    expect(r.exam).not.toBeNull();
    const papers = await ds.getRepository(ExamPaper).findBy({ examId: r.exam.id });
    expect(papers).toHaveLength(6);
    expect(papers.every(p => p.score === 10)).toBe(true);
    expect(papers.map(p => p.questionId)).not.toContain(qIds.p1);
    const exam = await ds.getRepository(Exam).findOneBy({ id: r.exam.id });
    expect(exam!.totalScore).toBe(60);
    expect(JSON.parse(exam!.configJson)).toEqual({ single: { count: 6, score: 10 } });
  });

  test('非所有者访问私有题库押题被拒', async () => {
    await expect(svc.predict(otherId, 'user', { bankId })).rejects.toThrow('无权查看此题库统计');
    await expect(svc.predict(otherId, 'user', { bankId, withExam: true })).rejects.toThrow('无权查看此题库统计');
  });
});
