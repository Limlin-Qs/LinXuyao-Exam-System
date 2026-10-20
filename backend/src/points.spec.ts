import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, QuestionStat, PointLog, BankUnlock } from './entities';
import { AccessModule } from './access';
import { BanksService } from './banks';
import {
  PointsService, POINT_RULES_V1, POINT_REF, awardQuestionVerifyPoints, PointsQueryDto,
} from './points';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

/** 需求5 积分激励：审核通过 +1（幂等）+ 积分兑换题库（含事务与越权） */
describe('积分激励 - points', () => {
  let points: PointsService;
  let banks: BanksService;
  let ds: DataSource;
  let uploaderId: number;   // 题目贡献人
  let ownerId: number;      // 题库所有者（历史题无 createdBy 时的回退对象）
  let otherId: number;
  let bankOwnId: number;    // uploader 自己的定价题库
  let bankLegacyId: number; // owner 的题库（历史题回退对象）
  let bankOtherId: number;  // other 的定价题库（可兑换）
  let bankFreeId: number;   // other 的未定价题库
  let qUploaded: Question;
  let qVerify: Question;    // 专用于核实路径发积分（幂等键独立）
  let qLegacy: Question;    // 无 createdBy 的历史题

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([User, QuestionBank, Question, QuestionStat, PointLog, BankUnlock]),
      ],
      providers: [PointsService, BanksService],
    }).compile();
    points = moduleRef.get(PointsService);
    banks = moduleRef.get(BanksService);
    ds = moduleRef.get(DataSource);

    const users = ds.getRepository(User);
    uploaderId = (await users.save(users.create({ username: 'uploader', password: 'x' }))).id;
    ownerId = (await users.save(users.create({ username: 'owner', password: 'x' }))).id;
    otherId = (await users.save(users.create({ username: 'other', password: 'x' }))).id;

    const bankRepo = ds.getRepository(QuestionBank);
    bankOwnId = (await bankRepo.save(bankRepo.create({ ownerId: uploaderId, name: '自定价库', exchangePoints: 50 }))).id;
    bankLegacyId = (await bankRepo.save(bankRepo.create({ ownerId, name: '历史库', exchangePoints: 0 }))).id;
    bankOtherId = (await bankRepo.save(bankRepo.create({ ownerId: otherId, name: '可兑换库', exchangePoints: 30, visibility: 'shared' }))).id;
    bankFreeId = (await bankRepo.save(bankRepo.create({ ownerId: otherId, name: '免费库', exchangePoints: 0, visibility: 'shared' }))).id;

    const qRepo = ds.getRepository(Question);
    qUploaded = await qRepo.save(qRepo.create({
      bankId: bankOwnId, type: 'single', content: '贡献人上传的题', answer: 'A',
      optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]),
      createdBy: uploaderId, aiGenerated: 1, source: 'ai',
    }));
    qVerify = await qRepo.save(qRepo.create({
      bankId: bankOwnId, type: 'single', content: '核实路径发积分的题', answer: 'B',
      optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]),
      createdBy: uploaderId, aiGenerated: 1, source: 'ai',
    }));
    qLegacy = await qRepo.save(qRepo.create({
      bankId: bankLegacyId, type: 'judge', content: '历史遗留题', answer: '正确',
      source: 'manual', aiGenerated: 1,
    }));
  });

  test('规则版本固定样例：POINT_RULES_V1 审核通过每题 +1 分', () => {
    expect(POINT_RULES_V1.version).toBe(1);
    expect(POINT_RULES_V1.perQuestionVerified).toBe(1);
  });

  test('审核通过给贡献人 +1 分，重复发放幂等（终身一次）', async () => {
    const bank = await ds.getRepository(QuestionBank).findOneBy({ id: bankOwnId });
    const first = await awardQuestionVerifyPoints(ds.manager, qUploaded, bank);
    const second = await awardQuestionVerifyPoints(ds.manager, qUploaded, bank);
    expect(first).toBe(true);
    expect(second).toBe(false); // 幂等键命中，不重复发
    const u = await ds.getRepository(User).findOneBy({ id: uploaderId });
    expect(u!.points).toBe(1);
    const logs = await ds.getRepository(PointLog).findBy({ userId: uploaderId, refType: POINT_REF.QUESTION_VERIFY, refId: qUploaded.id });
    expect(logs.length).toBe(1);
    expect(logs[0].delta).toBe(1);
  });

  test('历史题无 createdBy 回退题库所有者', async () => {
    const bank = await ds.getRepository(QuestionBank).findOneBy({ id: bankLegacyId });
    await awardQuestionVerifyPoints(ds.manager, qLegacy, bank);
    const u = await ds.getRepository(User).findOneBy({ id: ownerId });
    expect(u!.points).toBe(1);
  });

  test('批量核实发积分；取消核实不回扣；重新核实不重复发', async () => {
    const r1 = await banks.verifyQuestions(bankOwnId, uploaderId, 'user', { ids: [qVerify.id] });
    expect(r1.verified).toBe(1);
    let u = await ds.getRepository(User).findOneBy({ id: uploaderId });
    expect(u!.points).toBe(2); // 1（直接发放样例）+ 1（核实路径首次落 verifiedAt）

    // 取消核实：不回扣
    await banks.updateQuestion(qVerify.id, uploaderId, 'user', { verified: false });
    u = await ds.getRepository(User).findOneBy({ id: uploaderId });
    expect(u!.points).toBe(2);

    // 重新核实：幂等键命中，不重复发
    const r2 = await banks.verifyQuestions(bankOwnId, uploaderId, 'user', { ids: [qVerify.id] });
    expect(r2.verified).toBe(1);
    u = await ds.getRepository(User).findOneBy({ id: uploaderId });
    expect(u!.points).toBe(2);
  });

  test('积分明细只对本人可见（userId 隔离）且分页上限 100', async () => {
    const mine = await points.summary(uploaderId, { page: 1, pageSize: 999 });
    expect(mine.points).toBe(2);
    expect(mine.rulesVersion).toBe(POINT_RULES_V1.version);
    expect(mine.pageSize).toBe(100);
    expect(mine.logs.every(l => l.refType === POINT_REF.QUESTION_VERIFY)).toBe(true);

    const theirs = await points.summary(otherId, { page: 1, pageSize: 20 });
    expect(theirs.points).toBe(0);
    expect(theirs.logs.length).toBe(0); // 他人明细不串数据
  });

  test('可兑换列表：排除自己的、已解锁的、未定价的，且只含元信息', async () => {
    const list = await points.exchangeable(uploaderId);
    const ids = list.map(b => b.id);
    expect(ids).toContain(bankOtherId);
    expect(ids).not.toContain(bankOwnId);   // 自己的库
    expect(ids).not.toContain(bankFreeId);  // 未定价
    const item = list.find(b => b.id === bankOtherId)!;
    expect(item.exchangePoints).toBe(30);
    expect((item as any).questions).toBeUndefined(); // 不泄露题目
  });

  test('兑换：不能兑换自己的题库 / 未定价题库', async () => {
    await expect(points.exchange(uploaderId, { bankId: bankOwnId })).rejects.toThrow('不能兑换自己的题库');
    await expect(points.exchange(uploaderId, { bankId: bankFreeId })).rejects.toThrow('未开放积分兑换');
  });

  test('兑换：余额不足拒绝且不落半成品', async () => {
    await expect(points.exchange(uploaderId, { bankId: bankOtherId })).rejects.toThrow('积分不足');
    expect(await ds.getRepository(BankUnlock).countBy({ userId: uploaderId })).toBe(0);
    const u = await ds.getRepository(User).findOneBy({ id: uploaderId });
    expect(u!.points).toBe(2); // 未扣分
  });

  test('兑换成功：扣分 + 解锁记录 + 明细；重复兑换幂等不重复扣分', async () => {
    // 先充值到足够积分（直接落库，模拟其他途径获得）
    await ds.getRepository(User).update({ id: uploaderId }, { points: 100 });

    const r = await points.exchange(uploaderId, { bankId: bankOtherId });
    expect(r.ok).toBe(true);
    expect(r.alreadyUnlocked).toBe(false);
    expect(r.pointsSpent).toBe(30);
    let u = await ds.getRepository(User).findOneBy({ id: uploaderId });
    expect(u!.points).toBe(70);

    const unlock = await ds.getRepository(BankUnlock).findOneBy({ userId: uploaderId, bankId: bankOtherId });
    expect(unlock).not.toBeNull();
    expect(unlock!.pointsSpent).toBe(30);
    const log = await ds.getRepository(PointLog).findOneBy({ userId: uploaderId, refType: POINT_REF.BANK_EXCHANGE, refId: bankOtherId });
    expect(log!.delta).toBe(-30);

    const again = await points.exchange(uploaderId, { bankId: bankOtherId });
    expect(again.alreadyUnlocked).toBe(true);
    u = await ds.getRepository(User).findOneBy({ id: uploaderId });
    expect(u!.points).toBe(70); // 不重复扣分
    expect(await ds.getRepository(BankUnlock).countBy({ userId: uploaderId, bankId: bankOtherId })).toBe(1);

    // 解锁状态
    const st = await points.unlockStatus(uploaderId, bankOtherId);
    expect(st).toEqual({ unlocked: true, pointsSpent: 30 });
    // 已解锁不再出现在可兑换列表
    expect((await points.exchangeable(uploaderId)).map(b => b.id)).not.toContain(bankOtherId);
  });

  test('兑换不存在的题库 → 404', async () => {
    await expect(points.exchange(otherId, { bankId: 99999 })).rejects.toThrow('题库不存在');
  });
});

/** 查询串边界：GET /points 的 page/pageSize 以字符串到达，必须经 @Type(Number) 转换后通过校验 */
describe('积分查询 DTO - query string 转换', () => {
  test('固定样例：字符串 "2"/"20" 转数字后通过；缺失可选字段通过', async () => {
    const dto = plainToInstance(PointsQueryDto, { page: '2', pageSize: '20' });
    expect(dto.page).toBe(2);
    expect(dto.pageSize).toBe(20);
    await expect(validate(dto)).resolves.toHaveLength(0);

    const empty = plainToInstance(PointsQueryDto, {});
    await expect(validate(empty)).resolves.toHaveLength(0);
  });

  test('边界：page=0、pageSize=101、pageSize 非数字 → 校验失败', async () => {
    for (const bad of [{ page: '0', pageSize: '20' }, { page: '1', pageSize: '101' }, { page: 'abc', pageSize: '20' }]) {
      const dto = plainToInstance(PointsQueryDto, bad);
      await expect(validate(dto)).resolves.not.toHaveLength(0);
    }
  });
});
