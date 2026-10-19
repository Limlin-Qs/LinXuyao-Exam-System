import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, AiConfig, CaseQuestion, CaseRecord, User } from './entities';
import { CasesService } from './cases';
import { isCaseExamPoolEligible, REAL_EXAM_SOURCE } from './common';

/**
 * 案例题准入闸门：与综合知识真题（common.isExamPoolEligible）严格同口径。
 * 官方不公布标准答案，网络真题均为回忆版；未人工核实的真题案例不得进入正式训练池，
 * 练习资料不受限。核实后与已确认 AI 题同等准入；来源标识（source/aiGenerated）永不改变。
 */
describe('案例题准入闸门 - case real exam gate', () => {
  let service: CasesService;
  let ds: DataSource;
  let adminId: number;
  let userId: number;
  let cManual: CaseQuestion;
  let cRealPending: CaseQuestion;
  let cRealVerified: CaseQuestion;
  let cAiPending: CaseQuestion;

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
      { username: 'case-gate-admin', password: 'x', role: 'admin' },
      { username: 'case-gate-user', password: 'x', role: 'user' },
    ]);
    adminId = users[0].id;
    userId = users[1].id;

    const repo = ds.getRepository(CaseQuestion);
    const mk = (over: Partial<CaseQuestion> & { title: string }) => repo.save({
      background: '背景', subject: '案例分析',
      subQuestionsJson: JSON.stringify([{ index: 1, question: '问题', maxScore: 10, referencePoints: ['要点'] }]),
      tags: '[]', aiGenerated: 0, ownerId: adminId, ...over,
    } as any);
    cManual = await mk({ title: 'manual-case', source: 'manual' });
    cRealPending = await mk({ title: 'real-case-pending', source: REAL_EXAM_SOURCE });
    cRealVerified = await mk({ title: 'real-case-verified', source: REAL_EXAM_SOURCE, verifiedAt: new Date() });
    cAiPending = await mk({ title: 'ai-case-pending', source: 'ai', aiGenerated: 1 });
  });

  afterAll(async () => { await ds.destroy(); });

  test('isCaseExamPoolEligible 与 isExamPoolEligible 口径一致（非 AI/已确认/已核实真题准入）', () => {
    expect(isCaseExamPoolEligible({ aiGenerated: 0, verifiedAt: null, source: 'manual' })).toBe(true);
    expect(isCaseExamPoolEligible({ aiGenerated: 0, verifiedAt: new Date(), source: REAL_EXAM_SOURCE })).toBe(true);
    expect(isCaseExamPoolEligible({ aiGenerated: 0, verifiedAt: null, source: REAL_EXAM_SOURCE })).toBe(false);
    expect(isCaseExamPoolEligible({ aiGenerated: 1, verifiedAt: null, source: 'ai' })).toBe(false);
    expect(isCaseExamPoolEligible({ aiGenerated: 1, verifiedAt: new Date(), source: 'ai' })).toBe(true);
  });

  test('list 支持按 source/verified 过滤，并逐条标注 poolEligible', async () => {
    const realPending = await service.list(adminId, 1, 50, undefined, REAL_EXAM_SOURCE, '0');
    expect(realPending.total).toBe(1);
    expect(realPending.items[0].id).toBe(cRealPending.id);
    expect(realPending.items[0].verified).toBe(false);
    expect(realPending.items[0].poolEligible).toBe(false);

    const allReal = await service.list(adminId, 1, 50, undefined, REAL_EXAM_SOURCE);
    expect(allReal.total).toBe(2);

    const verifiedOnly = await service.list(adminId, 1, 50, undefined, REAL_EXAM_SOURCE, '1');
    expect(verifiedOnly.total).toBe(1);
    expect(verifiedOnly.items[0].id).toBe(cRealVerified.id);
    expect(verifiedOnly.items[0].poolEligible).toBe(true);
  });

  test('仅管理员可核实案例题', async () => {
    await expect(service.verifyCases(userId, 'user', { ids: [cRealPending.id] }))
      .rejects.toBeInstanceOf(ForbiddenException);
  });

  test('核实真题案例后 verifiedAt 非空且来源保留；取消核实后恢复待核实', async () => {
    const r = await service.verifyCases(adminId, 'admin', { ids: [cRealPending.id, cAiPending.id, cManual.id] });
    expect(r.verified).toBe(true);
    expect(r.changed).toBe(2); // 真题 1 + AI 题 1；普通题不受影响

    const real = await ds.getRepository(CaseQuestion).findOneBy({ id: cRealPending.id });
    expect(real!.verifiedAt).not.toBeNull();
    expect(real!.source).toBe(REAL_EXAM_SOURCE); // 真题不因核实而变来源
    expect(real!.aiGenerated).toBe(0);
    expect((await ds.getRepository(CaseQuestion).findOneBy({ id: cManual.id }))!.verifiedAt).toBeNull();

    await service.verifyCases(adminId, 'admin', { ids: [cRealPending.id], verified: false });
    expect((await ds.getRepository(CaseQuestion).findOneBy({ id: cRealPending.id }))!.verifiedAt).toBeNull();
  });

  test('核实后可进入正式训练池（poolEligible=true）', async () => {
    // 真题已核实（source=real-exam）→ 准入
    const realVerified = await service.list(adminId, 1, 50, undefined, REAL_EXAM_SOURCE, '1');
    expect(realVerified.items.map(i => i.id)).toEqual([cRealVerified.id]);
    expect(realVerified.items.every(i => i.poolEligible)).toBe(true);

    // AI 题核实后同样准入（不带 source 过滤可见）
    const allVerified = await service.list(adminId, 1, 50, undefined, undefined, '1');
    expect(allVerified.items.map(i => i.id)).toEqual(expect.arrayContaining([cRealVerified.id, cAiPending.id]));
    expect(allVerified.items.every(i => i.poolEligible)).toBe(true);
  });
});
