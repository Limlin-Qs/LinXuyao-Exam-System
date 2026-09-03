import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, DecisionCard, DecisionCardAttempt } from './entities';
import { CardsService, CardMissedType } from './cards';

/** TASK-009：决策训练卡——人工确认闸门、先作答后揭示、私域隔离、复盘与级联删除 */
describe('决策训练卡 - TASK-009', () => {
  let cards: CardsService;
  let ds: DataSource;
  let ownerId: number;
  let otherId: number;
  let draftCard: DecisionCard;
  let verifiedCard: DecisionCard;
  let otherCard: DecisionCard;

  const baseCard = {
    title: '单体还是微服务',
    scenario: '个人备考系统，无容量数据，需要快速迭代。',
    constraints: '无运维人力；无监控与 SLO',
    qualityAttributes: '可开发性、可调试性',
    candidates: [
      { name: '模块化单体', description: '按领域分模块的单进程' },
      { name: '直接微服务', description: '按领域拆为独立服务' },
      { name: '单体+消息队列', description: '单体外加全家桶组件' },
    ],
    decisionIndex: 0,
    tradeoffs: '无容量证据时分布式成本大于收益。',
    reference: 'ADR-0001',
    reevaluation: '某领域需要独立扩缩容且进程内隔离不满足。',
    tags: ['架构设计', '微服务'],
  };

  const cardRepo = () => ds.getRepository(DecisionCard);
  const attemptRepo = () => ds.getRepository(DecisionCardAttempt);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        TypeOrmModule.forFeature([DecisionCard, DecisionCardAttempt]),
      ],
      providers: [CardsService],
    }).compile();
    cards = moduleRef.get(CardsService);
    ds = moduleRef.get(DataSource);

    const owner = await ds.getRepository(User).save({ username: 'owner-t9', password: 'x', role: 'user' });
    const other = await ds.getRepository(User).save({ username: 'other-t9', password: 'x', role: 'user' });
    ownerId = owner.id;
    otherId = other.id;

    const created = await cards.create(ownerId, { ...baseCard } as any);
    draftCard = (await cardRepo().findOneBy({ id: created.id }))!;
    const v = await cards.create(ownerId, { ...baseCard, title: 'AI 题入卷闸门' } as any);
    verifiedCard = (await cardRepo().findOneBy({ id: v.id }))!;
    await cards.verify(ownerId, { ids: [verifiedCard.id] }, true);
    const o = await cards.create(otherId, { ...baseCard, title: '他人卡片' } as any);
    otherCard = (await cardRepo().findOneBy({ id: o.id }))!;
  });

  afterAll(async () => { await ds.destroy(); });

  test('创建卡：decisionIndex 越界被拒', async () => {
    await expect(cards.create(ownerId, { ...baseCard, decisionIndex: 3 } as any)).rejects.toThrow('decisionIndex');
    await expect(cards.create(ownerId, { ...baseCard, candidates: [{ name: '唯一方案' }, { name: '方案二' }], decisionIndex: 2 } as any)).rejects.toThrow('decisionIndex');
  });

  test('私域隔离：他人 GET/作答/编辑/删除/确认均为 404 或 0 生效', async () => {
    await expect(cards.get(otherCard.id, ownerId)).rejects.toThrow('训练卡不存在');
    await expect(cards.attempt(otherCard.id, ownerId, { chosenIndex: 0, reasoning: 'r' })).rejects.toThrow('训练卡不存在');
    await expect(cards.update(otherCard.id, ownerId, { title: 'x' } as any)).rejects.toThrow('训练卡不存在');
    await expect(cards.remove(otherCard.id, ownerId)).rejects.toThrow('训练卡不存在');
    const res = await cards.verify(ownerId, { ids: [otherCard.id] }, true);
    expect(res.affected).toBe(0);
    expect((await cardRepo().findOneBy({ id: otherCard.id }))!.verifiedAt).toBeNull();
    // 列表互相不可见
    const mine = await cards.list(ownerId, {});
    expect(mine.map((c: any) => c.id)).not.toContain(otherCard.id);
    expect((await cards.list(otherId, {})).map((c: any) => c.id)).toEqual([otherCard.id]);
  });

  test('可见性：草稿 owner 全文；已确认未练卡不泄露决策/权衡/参考/重评条件', async () => {
    const draft = await cards.get(draftCard.id, ownerId);
    expect(draft.revealed).toBe(true);
    expect(draft.tradeoffs).toBe(baseCard.tradeoffs);
    expect(draft.decisionIndex).toBe(0);

    const hidden = await cards.get(verifiedCard.id, ownerId);
    expect(hidden.revealed).toBe(false);
    expect(hidden.decisionIndex).toBeUndefined();
    expect(hidden.tradeoffs).toBeUndefined();
    expect(hidden.reference).toBeUndefined();
    expect(hidden.reevaluation).toBeUndefined();
    // 题面字段照常返回（候选可见）
    expect(hidden.candidates).toHaveLength(3);
  });

  test('训练闸门：未确认草稿不能作答', async () => {
    await expect(cards.attempt(draftCard.id, ownerId, { chosenIndex: 0, reasoning: '先答' })).rejects.toThrow('尚未人工确认');
  });

  test('作答校验：chosenIndex 越界被拒', async () => {
    await expect(cards.attempt(verifiedCard.id, ownerId, { chosenIndex: 3, reasoning: 'r' })).rejects.toThrow('chosenIndex');
    await expect(cards.attempt(verifiedCard.id, ownerId, { chosenIndex: -1, reasoning: 'r' })).rejects.toThrow('chosenIndex');
  });

  test('先作答后揭示：作答落库后返回参考结论，attemptNumber 递增，chosenName 留快照', async () => {
    const a1 = await cards.attempt(verifiedCard.id, ownerId, { chosenIndex: 1, reasoning: '微服务听起来先进' });
    expect(a1.attemptNumber).toBe(1);
    expect(a1.isConsistent).toBe(false); // 选了 1，参考决策是 0
    expect(a1.decisionName).toBe('模块化单体');
    expect(a1.tradeoffs).toBe(baseCard.tradeoffs);
    expect(a1.reevaluation).toBe(baseCard.reevaluation);
    const saved = await attemptRepo().findOneBy({ id: a1.attemptId });
    expect(saved!.chosenName).toBe('直接微服务');

    const a2 = await cards.attempt(verifiedCard.id, ownerId, { chosenIndex: 0, reasoning: '二刷：无容量证据先单体' });
    expect(a2.attemptNumber).toBe(2);
    expect(a2.isConsistent).toBe(true);

    // 已练过 → 详情全文返回，历史倒序
    const detail = await cards.get(verifiedCard.id, ownerId);
    expect(detail.revealed).toBe(true);
    expect(detail.decisionIndex).toBe(0);
    expect(detail.attempts).toHaveLength(2);
    expect(detail.attempts[0].attemptNumber).toBe(2);
  });

  test('复盘：一次作答仅一次复盘；他人复盘记录 404', async () => {
    const a = await cards.attempt(verifiedCard.id, ownerId, { chosenIndex: 0, reasoning: '三刷' });
    const r = await cards.reviewAttempt(verifiedCard.id, a.attemptId, ownerId, {
      missedTypes: [CardMissedType.CONSTRAINT_MISSED, CardMissedType.TRADEOFF_WEAK], missedNotes: '忽略了运维成本',
    });
    expect(r.reviewedAt).toBeTruthy();
    await expect(cards.reviewAttempt(verifiedCard.id, a.attemptId, ownerId, { missedTypes: [] })).rejects.toThrow('已复盘');
    await expect(cards.reviewAttempt(verifiedCard.id, a.attemptId, otherId, { missedTypes: [] })).rejects.toThrow('训练卡不存在');
    const saved = await attemptRepo().findOneBy({ id: a.attemptId });
    expect(JSON.parse(saved!.missedTypesJson!)).toEqual(['约束遗漏', '取舍理由不足']);
  });

  test('批量确认/取消：仅作用本人卡片；取消后已练历史保留', async () => {
    const c = await cards.create(ownerId, { ...baseCard, title: '待确认卡A' } as any);
    const res = await cards.verify(ownerId, { ids: [c.id, otherCard.id] }, true);
    expect(res.affected).toBe(1);
    const un = await cards.verify(ownerId, { ids: [c.id] }, false);
    expect(un.affected).toBe(1);
    expect((await cardRepo().findOneBy({ id: c.id }))!.verifiedAt).toBeNull();
    // verifiedCard 取消确认不影响作答历史
    await cards.verify(ownerId, { ids: [verifiedCard.id] }, false);
    const detail = await cards.get(verifiedCard.id, ownerId);
    expect(detail.attempts.length).toBeGreaterThanOrEqual(3);
    await cards.verify(ownerId, { ids: [verifiedCard.id] }, true);
  });

  test('编辑：候选缩减导致 decisionIndex 越界被拒且不落库', async () => {
    const c = await cards.create(ownerId, { ...baseCard, title: '决策在末位的卡', decisionIndex: 2 } as any);
    await expect(cards.update(c.id, ownerId, {
      candidates: [{ name: '方案一' }, { name: '方案二' }],
    } as any)).rejects.toThrow('decisionIndex');
    const saved = await cardRepo().findOneBy({ id: c.id });
    expect(JSON.parse(saved!.candidatesJson)).toHaveLength(3);
    // 同步携带 decisionIndex 的合法编辑通过
    await cards.update(c.id, ownerId, {
      candidates: [{ name: '方案一' }, { name: '方案二' }], decisionIndex: 1,
    } as any);
    const ok = await cardRepo().findOneBy({ id: c.id });
    expect(JSON.parse(ok!.candidatesJson)).toHaveLength(2);
    expect(ok!.decisionIndex).toBe(1);
  });

  test('删除：级联清除作答记录（同一事务）', async () => {
    const c = await cards.create(ownerId, { ...baseCard, title: '级联删除卡' } as any);
    await cards.verify(ownerId, { ids: [c.id] }, true);
    const a = await cards.attempt(c.id, ownerId, { chosenIndex: 0, reasoning: 'x' });
    expect(await attemptRepo().countBy({ cardId: c.id })).toBe(1);
    await cards.remove(c.id, ownerId);
    expect(await cardRepo().findOneBy({ id: c.id })).toBeNull();
    expect(await attemptRepo().countBy({ cardId: c.id })).toBe(0);
    expect(await attemptRepo().findOneBy({ id: a.attemptId })).toBeNull();
  });

  test('列表筛选：status=draft/verified 与 domain=tags[0] 精确匹配', async () => {
    await cards.create(ownerId, { ...baseCard, title: '域筛选卡', tags: ['数据库系统', '选型'] } as any);
    const drafts = await cards.list(ownerId, { status: 'draft' });
    expect(drafts.every((c: any) => c.isDraft)).toBe(true);
    const archOnly = await cards.list(ownerId, { domain: '架构设计' });
    expect(archOnly.length).toBeGreaterThan(0);
    expect(archOnly.every((c: any) => c.tags[0] === '架构设计')).toBe(true);
    await expect(cards.list(ownerId, { status: 'bogus' })).rejects.toThrow('status');
  });
});
