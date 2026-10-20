import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, WrongQuestion, ReviewLog, QuestionStat } from './entities';
import { AccessModule } from './access';
import { UncertainModule } from './uncertain';
import { ReviewService } from './review';

describe('ReviewService - TASK-004', () => {
  let service: ReviewService;
  let ds: DataSource;
  let userId: number;
  let judgeQid: number;  // 判断题 answer=正确
  let singleQid: number; // 单选题 answer=A
  let essayQid: number;  // 简答题

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        UncertainModule,
        TypeOrmModule.forFeature([WrongQuestion, ReviewLog, Question, QuestionStat, QuestionBank]),
      ],
      providers: [ReviewService],
    }).compile();
    service = moduleRef.get(ReviewService);
    ds = moduleRef.get(DataSource);

    const user = await ds.getRepository(User).save({ username: 'reviewer', password: 'x', role: 'admin' });
    userId = user.id;
    const bank = await ds.getRepository(QuestionBank).save({ name: 'test-bank', subject: 'test', visibility: 'shared', ownerId: userId, tags: '[]' });
    const qs = await ds.getRepository(Question).save([
      { bankId: bank.id, type: 'judge', content: 'HTTPS可加密传输', answer: '正确', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0 },
      { bankId: bank.id, type: 'single', content: '模块划分原则？', optionsJson: JSON.stringify([{ key: 'A', text: '高内聚低耦合' }, { key: 'B', text: '低内聚高耦合' }]), answer: 'A', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0 },
      { bankId: bank.id, type: 'essay', content: '简述TCP三次握手', answer: 'SYN, SYN+ACK, ACK', difficulty: 3, tags: '[]', source: 'manual', aiGenerated: 0 },
    ]);
    judgeQid = qs[0].id;
    singleQid = qs[1].id;
    essayQid = qs[2].id;
  });

  afterAll(async () => { await ds.destroy(); });

  test('客观题服务端判分：正确答案 → isCorrect=true', async () => {
    const r = await service.answer(userId, 'admin', { questionId: judgeQid, userAnswer: '正确', rating: 5 });
    expect(r.isCorrect).toBe(true);
  });

  test('客观题服务端判分：错误答案 → isCorrect=false', async () => {
    const r = await service.answer(userId, 'admin', { questionId: judgeQid, userAnswer: '错误', rating: 1 });
    expect(r.isCorrect).toBe(false);
  });

  test('客户端不能直接指定正确结果：correct 参数被忽略', async () => {
    // 传 correct=true 但 userAnswer=错误，服务端应按 userAnswer 判分
    const r = await service.answer(userId, 'admin', { questionId: judgeQid, userAnswer: '错误', correct: true, rating: 5 } as any);
    expect(r.isCorrect).toBe(false);
  });

  test('简答题保持待评：isCorrect=null', async () => {
    const r = await service.answer(userId, 'admin', { questionId: essayQid, userAnswer: 'TCP三次握手过程', rating: 3 });
    expect(r.isCorrect).toBe(null);
    expect(r.message).toContain('待评');
  });

  test('SM-2 默认 rating 由服务端判分结果决定', async () => {
    // 正确答案不传 rating → 默认应为 4
    await service.answer(userId, 'admin', { questionId: singleQid, userAnswer: 'A' });
    const logCorrect = await ds.getRepository(ReviewLog).findOne({ where: { userId, questionId: singleQid }, order: { id: 'DESC' } });
    expect(logCorrect!.rating).toBe(4);

    // 错误答案不传 rating → 默认应为 1
    await service.answer(userId, 'admin', { questionId: singleQid, userAnswer: 'B' });
    const logWrong = await ds.getRepository(ReviewLog).findOne({ where: { userId, questionId: singleQid }, order: { id: 'DESC' } });
    expect(logWrong!.rating).toBe(1);
  });

  test('recordOutcome 使用服务端判分结果', async () => {
    const before = await ds.getRepository(QuestionStat).findOneBy({ questionId: judgeQid });
    const beforeAttempts = before?.totalAttempts || 0;
    const beforeCorrect = before?.correctCount || 0;

    // 提交正确答案
    await service.answer(userId, 'admin', { questionId: judgeQid, userAnswer: '正确', rating: 5 });
    const after1 = await ds.getRepository(QuestionStat).findOneBy({ questionId: judgeQid });
    expect(after1!.totalAttempts).toBe(beforeAttempts + 1);
    expect(after1!.correctCount).toBe(beforeCorrect + 1);

    // 提交错误答案
    await service.answer(userId, 'admin', { questionId: judgeQid, userAnswer: '错误', rating: 1 });
    const after2 = await ds.getRepository(QuestionStat).findOneBy({ questionId: judgeQid });
    expect(after2!.totalAttempts).toBe(beforeAttempts + 2);
    expect(after2!.correctCount).toBe(beforeCorrect + 1); // 不增加
  });
});
