import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, IsNull } from 'typeorm';
import { entities, User, Question, QuestionBank, CaseQuestion, UncertainMark } from './entities';
import {
  UncertainService, recordUncertainMarks, advanceUncertainSchedule, UncertainListQueryDto, DueQueryDto,
} from './uncertain';
import { dueDate, nextIntervalDays } from './common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

/** 需求2 拿不准标记：答对保留、幂等、SM-2 并入复习队列、已掌握退出、userId 隔离 */
describe('拿不准标记 - uncertain', () => {
  let svc: UncertainService;
  let ds: DataSource;
  let userId: number;
  let otherId: number;
  let qid: number;      // 单选题
  let caseId: number;   // 案例题（子问题标记）

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        TypeOrmModule.forFeature([UncertainMark, Question, CaseQuestion]),
      ],
      providers: [UncertainService],
    }).compile();
    svc = moduleRef.get(UncertainService);
    ds = moduleRef.get(DataSource);

    const users = ds.getRepository(User);
    userId = (await users.save(users.create({ username: 'u1', password: 'x' }))).id;
    otherId = (await users.save(users.create({ username: 'u2', password: 'x' }))).id;

    const qRepo = ds.getRepository(Question);
    const bank = await ds.getRepository(QuestionBank).save(ds.getRepository(QuestionBank).create({ ownerId: userId, name: 'b' }));
    qid = (await qRepo.save(qRepo.create({
      bankId: bank.id, type: 'single', content: '拿不准的单选题', answer: 'A',
      optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]),
      analysis: '固定解析：选 A', source: 'manual',
    }))).id;

    const cRepo = ds.getRepository(CaseQuestion);
    caseId = (await cRepo.save(cRepo.create({
      ownerId: userId, title: '案例题',
      background: '背景',
      subQuestionsJson: JSON.stringify([{ index: 1, question: '子问题一', maxScore: 10, referencePoints: ['要点1', '要点2'] }]),
    }))).id;
  });

  test('新标记答对也保留：写入快照并排期次日回看', async () => {
    await svc.mark(userId, { source: 'practice', questionId: qid, userAnswer: 'A' });
    const rows = await ds.getRepository(UncertainMark).findBy({ userId, questionId: qid });
    expect(rows.length).toBe(1);
    const m = rows[0];
    expect(m.masteredAt).toBeNull();
    expect(m.isCorrect).toBeNull();
    expect(m.reviewCount).toBe(0);
    // 次日回看（SM-2 简化：首次间隔 1 天）
    expect(new Date(m.dueAt!).getTime()).toBe(dueDate(1).getTime());

    // 判分后答对（isCorrect=1）不取消标记，仅刷新快照
    await ds.manager.transaction(async (manager) => {
      await recordUncertainMarks(manager, userId, 'practice', [{ questionId: qid, userAnswer: 'A', isCorrect: 1 }]);
    });
    const after = await ds.getRepository(UncertainMark).findBy({ userId, questionId: qid });
    expect(after.length).toBe(1); // 幂等：不新建行
    expect(after[0].isCorrect).toBe(1);
    expect(after[0].masteredAt).toBeNull(); // 答对仍保留
  });

  test('批量标记：案例子问题（caseId+subIndex）与边界（空 items / 无效项跳过）', async () => {
    const r = await svc.bulk(userId, {
      source: 'case',
      items: [
        { caseId, subIndex: 0, userAnswer: '我的作答' },
        { caseId, subIndex: 1, userAnswer: '子问题二' },
        { userAnswer: '无题目引用，应跳过' } as any,
      ],
    });
    expect(r.saved).toBe(2);
    const caseRows = await ds.getRepository(UncertainMark).findBy({ userId, caseId });
    expect(caseRows.map(r => r.subIndex).sort()).toEqual([0, 1]);

    const empty = await svc.bulk(userId, { source: 'practice', items: [] });
    expect(empty.saved).toBe(0);
  });

  test('待回看清单：含我的作答/正确答案/解析，按 userId 隔离', async () => {
    const mine = await svc.list(userId, { page: 1, pageSize: 20, mastered: '0' });
    expect(mine.total).toBe(3);
    const qItem = mine.items.find(i => i.kind === 'question')!;
    expect(qItem.userAnswer).toBe('A');
    expect(qItem.question!.answer).toBe('A');
    expect(qItem.question!.analysis).toBe('固定解析：选 A');
    const cItem = mine.items.find(i => i.kind === 'case' && i.subIndex === 0)!;
    expect(cItem.case!.question).toBe('子问题一');
    expect(cItem.case!.referencePoints).toEqual(['要点1', '要点2']);

    const theirs = await svc.list(otherId, { page: 1, pageSize: 20 });
    expect(theirs.total).toBe(0); // 他人不可见
  });

  test('SM-2 推进：评分 4 延后、评分 1 计失误并次日再看、无标记为 no-op、不自动判已掌握', async () => {
    const m = (await ds.getRepository(UncertainMark).findOneBy({ userId, questionId: qid }))!;

    // 评分 4：reviewCount+1，间隔拉长（nextIntervalDays(1,4)=2*INTERVALS[1]=4 天）
    await ds.manager.transaction(async (manager) => advanceUncertainSchedule(manager, userId, qid, 4));
    let after = (await ds.getRepository(UncertainMark).findOneBy({ id: m.id }))!;
    expect(after.reviewCount).toBe(1);
    expect(after.lapses).toBe(0);
    expect(new Date(after.dueAt!).getTime()).toBe(dueDate(nextIntervalDays(1, 4)).getTime());
    expect(after.masteredAt).toBeNull(); // 不自动判已掌握

    // 评分 1：lapses+1、reviewCount 回退、次日再看
    await ds.manager.transaction(async (manager) => advanceUncertainSchedule(manager, userId, qid, 1));
    after = (await ds.getRepository(UncertainMark).findOneBy({ id: m.id }))!;
    expect(after.lapses).toBe(1);
    expect(after.reviewCount).toBe(Math.max(0, 1 - 2));
    expect(new Date(after.dueAt!).getTime()).toBe(dueDate(1).getTime());
    expect(after.lastReviewAt).not.toBeNull();

    // 无标记的题目：no-op 不报错
    await expect(ds.manager.transaction(async (manager) => advanceUncertainSchedule(manager, userId, 999999, 4))).resolves.toBeUndefined();
  });

  test('到期并入复习队列：仅到期未掌握项出现（kind=uncertain）', async () => {
    // 新标记默认明日到期 → 现在不应出现
    const notDue = await svc.due(userId);
    expect(notDue.every(i => new Date(i.dueAt!).getTime() <= Date.now())).toBe(true);

    // 把一条标记改为已到期
    const row = (await ds.getRepository(UncertainMark).findOneBy({ userId, questionId: qid }))!;
    row.dueAt = new Date(Date.now() - 86400_000);
    await ds.getRepository(UncertainMark).save(row);

    const due = await svc.due(userId);
    expect(due.length).toBe(1);
    expect(due[0].kind).toBe('uncertain');
    expect(due[0].questionId).toBe(qid);
    expect(due[0].question!.answer).toBe('A');

    const c = await svc.dueCount(userId);
    expect(c.total).toBe(3);
    expect(c.due).toBe(1);
  });

  test('已掌握退出复习队列；重复标记可重回队列', async () => {
    const m = (await ds.getRepository(UncertainMark).findOneBy({ userId, questionId: qid }))!;
    await svc.mastered(userId, m.id);
    const mastered = (await ds.getRepository(UncertainMark).findOneBy({ id: m.id }))!;
    expect(mastered.masteredAt).not.toBeNull();

    // 已掌握 → 不再出现在待回看（未掌握）与到期统计
    const list = await svc.list(userId, { mastered: '0' });
    expect(list.items.some(i => i.id === m.id)).toBe(false);
    const masteredList = await svc.list(userId, { mastered: '1' });
    expect(masteredList.items.some(i => i.id === m.id)).toBe(true);
    expect((await svc.dueCount(userId)).total).toBe(2);
    expect((await svc.due(userId)).some(i => i.questionId === qid)).toBe(false);

    // 再次标记 → 重回队列（清空 masteredAt，次日回看）
    await svc.mark(userId, { source: 'exam', questionId: qid, userAnswer: 'B' });
    const re = (await ds.getRepository(UncertainMark).findOneBy({ id: m.id }))!;
    expect(re.masteredAt).toBeNull();
    expect(re.userAnswer).toBe('B');
    expect(new Date(re.dueAt!).getTime()).toBe(dueDate(1).getTime());
    expect((await svc.dueCount(userId)).total).toBe(3);
  });

  test('取消标记删除记录；他人 id 越权 → 404', async () => {
    const m = (await ds.getRepository(UncertainMark).findOneBy({ userId, questionId: qid }))!;
    await expect(svc.mastered(otherId, m.id)).rejects.toThrow('标记不存在');
    await expect(svc.unmark(otherId, m.id)).rejects.toThrow('标记不存在');
    expect(await ds.getRepository(UncertainMark).countBy({ userId, questionId: qid })).toBe(1);

    await svc.unmark(userId, m.id);
    expect(await ds.getRepository(UncertainMark).countBy({ id: m.id })).toBe(0);
  });
});

/** 查询串边界：列表/到期接口的数字参数以字符串到达，须经 @Type(Number) 转换；枚举过滤只接受约定值 */
describe('拿不准查询 DTO - query string 转换', () => {
  test('固定样例：字符串分页转换 + mastered/source 过滤合法值', async () => {
    const dto = plainToInstance(UncertainListQueryDto, { page: '3', pageSize: '10', mastered: '0', source: 'practice' });
    expect(dto.page).toBe(3);
    expect(dto.pageSize).toBe(10);
    await expect(validate(dto)).resolves.toHaveLength(0);

    const due = plainToInstance(DueQueryDto, { count: '5' });
    expect(due.count).toBe(5);
    await expect(validate(due)).resolves.toHaveLength(0);
  });

  test('边界：pageSize=101、count=51、mastered=2、source=unknown → 校验失败', async () => {
    for (const bad of [{ page: '1', pageSize: '101' }, { mastered: '2' }, { source: 'unknown' }]) {
      await expect(validate(plainToInstance(UncertainListQueryDto, bad))).resolves.not.toHaveLength(0);
    }
    await expect(validate(plainToInstance(DueQueryDto, { count: '51' }))).resolves.not.toHaveLength(0);
  });
});
