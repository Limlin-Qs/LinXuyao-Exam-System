import { INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, AiConfig, CaseQuestion, CaseRecord, User } from './entities';
import { CasesController, CasesService } from './cases';
import { JwtAuthGuard } from './common';

describe('CasesService history', () => {
  let service: CasesService;
  let ds: DataSource;
  let ownerId: number;
  let otherUserId: number;
  let caseId: number;
  let reviewedRecordId: number;
  let submittedRecordId: number;
  let inProgressRecordId: number;

  const snapshot = {
    title: '快照中的案例标题',
    background: '历史案例背景',
    knowledgeDomain: '系统架构',
    subType: '架构设计',
    totalTimeMinutes: 45,
    difficulty: 4,
    subQuestions: [{ index: 1, question: '如何设计？', maxScore: 10, referencePoints: ['边界清晰', '可观测'] }],
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        TypeOrmModule.forFeature([CaseQuestion, CaseRecord, AiConfig]),
      ],
      providers: [CasesService],
    }).compile();
    service = moduleRef.get(CasesService);
    ds = moduleRef.get(DataSource);

    const users = await ds.getRepository(User).save([
      { username: 'case-owner', password: 'x', role: 'user' },
      { username: 'case-other', password: 'x', role: 'user' },
    ]);
    ownerId = users[0].id;
    otherUserId = users[1].id;
    const caseRow = await ds.getRepository(CaseQuestion).save({
      title: '后来修改的标题', background: '当前背景', ownerId,
      subQuestionsJson: JSON.stringify(snapshot.subQuestions), tags: '[]',
    });
    caseId = caseRow.id;
    const records = await ds.getRepository(CaseRecord).save([
      {
        caseId, userId: ownerId, snapshotJson: JSON.stringify(snapshot),
        answersJson: JSON.stringify([{ subQuestionIndex: 1, userAnswer: '我的历史答案' }]),
        reviewJson: JSON.stringify([{ subQuestionIndex: 1, score: 6, scoredPoints: [0], missedTypes: ['质量属性遗漏'] }]),
        aiAnalysis: JSON.stringify({ model: 'test-model', generatedAt: '2026-09-11T08:00:00.000Z', analysis: { summary: '历史点评' } }),
        status: 'reviewed', attemptNumber: 1, totalScore: 6, maxScore: 10, usedSeconds: 300,
        startedAt: new Date('2026-09-11T07:50:00.000Z'), submittedAt: new Date('2026-09-11T07:55:00.000Z'),
      },
      {
        caseId, userId: ownerId, snapshotJson: JSON.stringify(snapshot),
        answersJson: JSON.stringify([{ subQuestionIndex: 1, userAnswer: '等待复盘的答案' }]),
        status: 'submitted', attemptNumber: 2, maxScore: 10,
        startedAt: new Date('2026-09-11T08:30:00.000Z'), submittedAt: new Date('2026-09-11T08:35:00.000Z'),
      },
      {
        caseId, userId: ownerId, snapshotJson: JSON.stringify(snapshot), status: 'reviewed',
        reviewJson: JSON.stringify([{ subQuestionIndex: 1, score: 5, scoredPoints: [0], missedTypes: [] }]),
        attemptNumber: 3, totalScore: 5, maxScore: 10,
      },
      {
        caseId, userId: ownerId, snapshotJson: JSON.stringify(snapshot), status: 'in_progress',
        attemptNumber: 4, maxScore: 10, startedAt: new Date('2026-09-11T09:00:00.000Z'),
      },
      {
        caseId, userId: otherUserId, snapshotJson: JSON.stringify(snapshot), status: 'reviewed',
        attemptNumber: 1, totalScore: 10, maxScore: 10,
      },
    ]);
    reviewedRecordId = records[0].id;
    submittedRecordId = records[1].id;
    inProgressRecordId = records[3].id;
  });

  afterAll(async () => { await ds.destroy(); });

  test('案例列表只汇总当前用户的次数与最近记录', async () => {
    const result = await service.list(ownerId, 1, 10);
    expect(result.items[0].attemptCount).toBe(4);
    expect(result.items[0].latestRecord).toMatchObject({ recordId: inProgressRecordId, status: 'in_progress' });
  });

  test('记录列表按用户与状态隔离，并保留快照标题兜底能力', async () => {
    const result = await service.listRecords(ownerId, 1, 10, caseId, 'reviewed');
    expect(result.total).toBe(2);
    expect(result.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ recordId: reviewedRecordId, status: 'reviewed' }),
    ]));
    expect((await service.listRecords(otherUserId, 1, 10)).total).toBe(1);
  });

  test('已提交详情完整返回不可变快照、复盘和已保存 AI 点评', async () => {
    const detail = await service.recordDetail(reviewedRecordId, ownerId);
    expect(detail.title).toBe('快照中的案例标题');
    expect(detail.answers).toEqual([{ subQuestionIndex: 1, userAnswer: '我的历史答案' }]);
    expect(detail.review[0]).toMatchObject({ score: 6, missedTypes: ['质量属性遗漏'] });
    expect(detail.subQuestions[0].referencePoints).toEqual(['边界清晰', '可观测']);
    expect(detail.aiAnalysis).toMatchObject({ model: 'test-model', analysis: { summary: '历史点评' } });
  });

  test('进行中详情不泄露参考得分点', async () => {
    const detail = await service.recordDetail(inProgressRecordId, ownerId);
    expect(detail.subQuestions[0]).not.toHaveProperty('referencePoints');
  });

  test('其他用户读取详情返回 404', async () => {
    await expect(service.recordDetail(reviewedRecordId, otherUserId)).rejects.toBeInstanceOf(NotFoundException);
  });

  test('已提交记录可以继续复盘，保存后不可重复覆盖', async () => {
    const result = await service.review(submittedRecordId, ownerId, {
      review: [{ subQuestionIndex: 1, score: 7, scoredPoints: [0], missedTypes: ['质量属性遗漏'] }],
    });
    expect(result).toMatchObject({ status: 'reviewed', totalScore: 7, maxScore: 10 });
    await expect(service.review(submittedRecordId, ownerId, {
      review: [{ subQuestionIndex: 1, score: 8, scoredPoints: [0], missedTypes: [] }],
    })).rejects.toThrow('历史记录不可重复覆盖');
  });

  test('复盘拒绝超出子问题满分或引用不存在的得分点', async () => {
    const rec = await ds.getRepository(CaseRecord).save({
      caseId, userId: ownerId, snapshotJson: JSON.stringify(snapshot), status: 'submitted', attemptNumber: 5, maxScore: 10,
    });
    await expect(service.review(rec.id, ownerId, {
      review: [{ subQuestionIndex: 1, score: 11, scoredPoints: [0], missedTypes: [] }],
    })).rejects.toThrow('得分不能超过满分');
    await expect(service.review(rec.id, ownerId, {
      review: [{ subQuestionIndex: 1, score: 5, scoredPoints: [2], missedTypes: [] }],
    })).rejects.toThrow('包含无效得分点');
  });

  test('已有 AI 点评不可被静默覆盖', async () => {
    await expect(service.aiAnalysis(reviewedRecordId, ownerId)).rejects.toThrow('不会覆盖历史结果');
  });

  test('记录列表可以按遗漏类型筛选', async () => {
    const result = await service.listRecords(ownerId, 1, 10, undefined, 'reviewed', '质量属性遗漏');
    expect(result.total).toBe(2);
    expect(result.items.map(item => item.recordId)).toEqual(expect.arrayContaining([reviewedRecordId, submittedRecordId]));
  });

  test('案例错因聚合按当前用户隔离，并按类型、知识域和案例统计', async () => {
    const result = await service.mistakeSummary(ownerId);
    expect(result).toMatchObject({ pendingReview: 1, totalReviewedRecords: 3, recordsWithMisses: 2, totalMissMarks: 2 });
    expect(result.byType).toContainEqual({ name: '质量属性遗漏', count: 2 });
    expect(result.byDomain).toContainEqual({ name: '系统架构', count: 2 });
    expect(result.byCase[0]).toMatchObject({ caseId, count: 2, available: true });
    expect(result.details).toHaveLength(2);
    expect(await service.mistakeSummary(otherUserId)).toMatchObject({ pendingReview: 0, recordsWithMisses: 0, totalMissMarks: 0 });
  });

  test('原案例删除后，历史详情与列表仍从快照恢复标题', async () => {
    await ds.getRepository(CaseQuestion).delete(caseId);
    expect((await service.recordDetail(reviewedRecordId, ownerId)).title).toBe('快照中的案例标题');
    expect((await service.listRecords(ownerId, 1, 10)).items[0].caseTitle).toBe('快照中的案例标题');
  });
});

describe('CasesController route order', () => {
  let app: INestApplication;
  const listRecords = jest.fn().mockResolvedValue({ items: [], total: 0 });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [CasesController],
      providers: [{ provide: CasesService, useValue: { listRecords } }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => { user?: { id: number; role: string } } } }) => {
          context.switchToHttp().getRequest().user = { id: 7, role: 'user' };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => { await app.close(); });

  test('GET /cases/records 命中静态记录列表而非动态案例详情', async () => {
    const address = app.getHttpServer().address();
    if (!address || typeof address === 'string') throw new Error('测试服务未监听 TCP 端口');
    const response = await fetch(`http://127.0.0.1:${address.port}/cases/records?page=1&pageSize=10&status=reviewed`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [], total: 0 });
    expect(listRecords).toHaveBeenCalledWith(7, 1, 10, undefined, 'reviewed', undefined, undefined);
  });
});

describe('CasesService subject 过滤（TASK-023 我的考试）', () => {
  let service: CasesService;
  let ds: DataSource;
  let userId: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        TypeOrmModule.forFeature([CaseQuestion, CaseRecord, AiConfig]),
      ],
      providers: [CasesService],
    }).compile();
    service = moduleRef.get(CasesService);
    ds = moduleRef.get(DataSource);

    const user = await ds.getRepository(User).save({ username: 'exam-line-user', password: 'x', role: 'user' });
    userId = user.id;
    const subQuestionsJson = JSON.stringify([{ index: 1, question: '如何设计？', maxScore: 10, referencePoints: ['边界清晰'] }]);
    const rows = await ds.getRepository(CaseQuestion).save([
      { title: '架构师案例', background: '背景', subject: '系统架构设计师', ownerId: userId, subQuestionsJson: subQuestionsJson, tags: '[]' },
      { title: 'FDE简答', background: '背景', subject: '智创研发评测', ownerId: userId, subQuestionsJson: subQuestionsJson, tags: '[]' },
    ]);
    await ds.getRepository(CaseRecord).save(rows.map((c, i) => ({
      caseId: c.id, userId, snapshotJson: JSON.stringify({ title: c.title }), status: 'submitted',
      attemptNumber: 1, maxScore: 10, submittedAt: new Date(`2026-10-0${i + 1}T08:00:00.000Z`),
    })));
  });

  afterAll(async () => { await ds.destroy(); });

  test('list 按 subject 精确过滤，缺省返回全量', async () => {
    const fde = await service.list(userId, 1, 10, undefined, undefined, undefined, '智创研发评测');
    expect(fde.total).toBe(1);
    expect(fde.items[0].title).toBe('FDE简答');
    expect((await service.list(userId, 1, 10, undefined, undefined, undefined, '系统架构设计师')).items[0].title).toBe('架构师案例');
    expect((await service.list(userId, 1, 10)).total).toBe(2);
  });

  test('listRecords 经案例题 subject 过滤历史记录，缺省全量', async () => {
    const fde = await service.listRecords(userId, 1, 10, undefined, undefined, undefined, '智创研发评测');
    expect(fde.total).toBe(1);
    expect(fde.items[0].caseTitle).toBe('FDE简答');
    expect((await service.listRecords(userId, 1, 10, undefined, undefined, undefined, '系统架构设计师')).total).toBe(1);
    expect((await service.listRecords(userId, 1, 10)).total).toBe(2);
  });
});
