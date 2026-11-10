import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, AiConfig, EssayQuestion, EssayRecord, User } from './entities';
import { EssaysService } from './essays';
import { isCaseExamPoolEligible, REAL_EXAM_SOURCE } from './common';

/**
 * 论文训练（TASK-013）：题目/提纲/正文/用时/版本记录、草稿不覆盖原稿、自评不可重复覆盖、
 * 用户隔离，以及真题准入闸门（与 common.isCaseExamPoolEligible 同口径）。
 */
describe('EssaysService', () => {
  let service: EssaysService;
  let ds: DataSource;
  let adminId: number;
  let ownerId: number;
  let otherId: number;
  let essayId: number;
  let recordId: number;

  const requirements = ['概要叙述项目与本人工作。', '论述指定知识点。', '结合项目说明问题与效果。'];
  const outline = [
    { label: '对应要求一', content: '说明项目背景与本人职责。' },
    { label: '对应要求二', content: '给出理论要点。' },
  ];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        TypeOrmModule.forFeature([EssayQuestion, EssayRecord, AiConfig]),
      ],
      providers: [EssaysService],
    }).compile();
    service = moduleRef.get(EssaysService);
    ds = moduleRef.get(DataSource);

    const users = await ds.getRepository(User).save([
      { username: 'essay-admin', password: 'x', role: 'admin' },
      { username: 'essay-owner', password: 'x', role: 'user' },
      { username: 'essay-other', password: 'x', role: 'user' },
    ]);
    adminId = users[0].id;
    ownerId = users[1].id;
    otherId = users[2].id;
  });

  afterAll(async () => { await ds.destroy(); });

  test('仅管理员可创建论文题，且必须提供写作要求', async () => {
    await expect(service.create(ownerId, 'user', { title: 'x', requirements })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.create(adminId, 'admin', { title: 'x', requirements: [] })).rejects.toBeInstanceOf(BadRequestException);
  });

  test('listSets 按 setKey 分组并统计用户作答', async () => {
    const a = await service.create(adminId, 'admin', { title: '论数据分片', setKey: '2024-h2', year: '2024', session: 'h2', orderIndex: 1, requirements, outline, maxScore: 75, totalTimeMinutes: 120 });
    await service.create(adminId, 'admin', { title: '论云原生', setKey: '2024-h2', year: '2024', session: 'h2', orderIndex: 2, requirements });
    await service.create(adminId, 'admin', { title: '论无服务器', setKey: '2025-h2', year: '2025', session: 'h2', orderIndex: 1, requirements });
    essayId = a.id;

    const sets = await service.listSets(adminId, 1, 10);
    expect(sets.total).toBe(2);
    const s2024 = sets.items.find(s => s.setKey === '2024-h2')!;
    expect(s2024.label).toBe('2024下半年');
    expect(s2024.topicCount).toBe(2);
    expect(s2024.topics[0].attemptCount).toBe(0);
  });

  test('get 默认隐藏参考提纲，仅创建者/管理员 full=true 可见', async () => {
    const plain = await service.get(essayId, ownerId, 'user');
    expect(plain.outline).toBeUndefined();
    expect(plain.requirements).toEqual(requirements);

    // 论文由 admin 创建，普通用户即使 full=true 也不可见（提交后方可通过记录详情查看）
    const userFull = await service.get(essayId, ownerId, 'user', true);
    expect(userFull.outline).toBeUndefined();

    const adminFull = await service.get(essayId, adminId, 'admin', true);
    expect(adminFull.outline).toEqual(outline);
  });

  test('start 幂等复用未提交记录，并返回已保存草稿', async () => {
    const first = await service.start(essayId, ownerId);
    recordId = first.recordId;
    expect(first.attemptNumber).toBe(1);
    expect(first.requirements).toEqual(requirements);

    const again = await service.start(essayId, ownerId);
    expect(again.recordId).toBe(recordId);
    expect(again.attemptNumber).toBe(1);

    await service.saveDraft(recordId, ownerId, { draft: '我的初稿内容' });
    const resumed = await service.start(essayId, ownerId);
    expect(resumed.draft).toBe('我的初稿内容');
  });

  test('进行中详情不泄露参考提纲与正文', async () => {
    const detail = await service.recordDetail(recordId, ownerId);
    expect(detail.status).toBe('in_progress');
    expect(detail.outline).toBeUndefined();
    expect(detail.content).toBe('');
    expect(detail.draft).toBe('我的初稿内容');
  });

  test('提交空正文被拒绝；提交后正文冻结且不可重复提交', async () => {
    await expect(service.submit(recordId, ownerId, { content: '   ' })).rejects.toBeInstanceOf(BadRequestException);

    const r = await service.submit(recordId, ownerId, { content: '这是正式提交的论文正文，包含项目背景与架构决策。' });
    expect(r.status).toBe('submitted');
    expect(r.version).toBe(1);
    expect(r.wordCount).toBeGreaterThan(0);

    await expect(service.submit(recordId, ownerId, { content: '再提交一次' })).rejects.toThrow('不可重复提交');

    const detail = await service.recordDetail(recordId, ownerId);
    expect(detail.content).toContain('正式提交');
    expect(detail.outline).toEqual(outline); // 提交后展示参考提纲
  });

  test('其他用户读取记录返回 404（私域隔离）', async () => {
    await expect(service.recordDetail(recordId, otherId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.saveDraft(recordId, otherId, { draft: 'x' })).rejects.toBeInstanceOf(NotFoundException);
  });

  test('自评：越界索引与超满分被拒绝，保存后不可重复覆盖', async () => {
    await expect(service.selfReview(recordId, ownerId, { selfCheck: [{ index: 9, covered: true }] })).rejects.toThrow('不存在');
    await expect(service.selfReview(recordId, ownerId, { selfCheck: [{ index: 1, covered: true }], selfScore: 999 })).rejects.toThrow('不能超过满分');

    const r = await service.selfReview(recordId, ownerId, {
      selfCheck: [{ index: 1, covered: true, note: '已写清' }, { index: 2, covered: false }],
      selfScore: 60,
    });
    expect(r).toMatchObject({ status: 'reviewed', selfScore: 60, maxScore: 75 });

    await expect(service.selfReview(recordId, ownerId, { selfCheck: [{ index: 1, covered: true }] })).rejects.toThrow('不可重复覆盖');
  });

  test('记录列表按用户隔离并携带标题兜底', async () => {
    expect((await service.listRecords(ownerId, 1, 10)).total).toBe(1);
    expect((await service.listRecords(otherId, 1, 10)).total).toBe(0);
    const mine = await service.listRecords(ownerId, 1, 10);
    expect(mine.items[0]).toMatchObject({ questionId: essayId, status: 'reviewed' });
  });

  test('论文准入闸门：真题未核实不进正式池，管理员核实后准入', async () => {
    expect(isCaseExamPoolEligible({ aiGenerated: 0, verifiedAt: null, source: REAL_EXAM_SOURCE })).toBe(false);

    const real = await service.create(adminId, 'admin', {
      title: '论分布式事务', setKey: '2023-h2', year: '2023', session: 'h2',
      requirements, source: REAL_EXAM_SOURCE,
    });
    let sets = await service.listSets(adminId, 1, 10, '2023-h2');
    let topic = sets.items[0].topics.find(t => t.id === real.id)!;
    expect(topic.verified).toBe(false);
    expect(topic.poolEligible).toBe(false);

    await expect(service.verifyEssays(ownerId, 'user', { ids: [real.id] })).rejects.toBeInstanceOf(ForbiddenException);
    const vr = await service.verifyEssays(adminId, 'admin', { ids: [real.id] });
    expect(vr.changed).toBe(1);

    sets = await service.listSets(adminId, 1, 10, '2023-h2');
    topic = sets.items[0].topics.find(t => t.id === real.id)!;
    expect(topic.verified).toBe(true);
    expect(topic.poolEligible).toBe(true);
    expect((await ds.getRepository(EssayQuestion).findOneBy({ id: real.id }))!.source).toBe(REAL_EXAM_SOURCE);

    await service.verifyEssays(adminId, 'admin', { ids: [real.id], verified: false });
    expect((await ds.getRepository(EssayQuestion).findOneBy({ id: real.id }))!.verifiedAt).toBeNull();
  });

  test('listSets 按 subject 过滤（TASK-023 我的考试），缺省全量', async () => {
    await service.create(adminId, 'admin', {
      title: 'FDE论文线预留', subject: '智创研发评测', setKey: 'FDE-2026', year: '2026', session: 'h2',
      orderIndex: 1, requirements,
    });
    const fde = await service.listSets(adminId, 1, 10, undefined, '智创研发评测');
    expect(fde.total).toBe(1);
    expect(fde.items[0].topics[0].title).toBe('FDE论文线预留');
    // 未显式传 subject 的题目统一归属系统架构设计师，FDE 预留题不应混入
    expect((await service.listSets(adminId, 1, 10, undefined, '系统架构设计师')).total).toBe(3);
    expect((await service.listSets(adminId, 1, 10)).total).toBeGreaterThanOrEqual(3);
  });
});
