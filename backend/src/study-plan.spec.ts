import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource } from 'typeorm';
import { entities, StudyPlan, StudyTask, User } from './entities';
import { CreatePlanDto, CreateTaskDto, StudyPlanService, isoWeekKey } from './study-plan';
import { CreateStudyPlans20261127100000 } from './migrations/20261127100000-CreateStudyPlans';

/**
 * P07 学习计划：计划/任务的增删改查、批量创建、完成状态语义、进度汇总、
 * 周摘要选计划规则，以及用户隔离与删计划级联（事务）。
 */
describe('学习计划 - StudyPlanService', () => {
  let svc: StudyPlanService;
  let ds: DataSource;
  let userId: number;
  let otherId: number;
  let planId: number;
  let secondPlanId: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        TypeOrmModule.forFeature([StudyPlan, StudyTask]),
      ],
      providers: [StudyPlanService],
    }).compile();
    svc = moduleRef.get(StudyPlanService);
    ds = moduleRef.get(DataSource);
    const users = ds.getRepository(User);
    userId = (await users.save(users.create({ username: 'plan-u1', password: 'x' }))).id;
    otherId = (await users.save(users.create({ username: 'plan-u2', password: 'x' }))).id;
  });

  afterAll(async () => { await ds.destroy(); });

  test('isoWeekKey：ISO 年边界、跨年周与 53 周年', () => {
    expect(isoWeekKey(new Date(2026, 0, 1))).toBe('2026-W01');    // 周四，属 2026 第 1 周
    expect(isoWeekKey(new Date(2025, 11, 29))).toBe('2026-W01');  // 上一年 12-29 周一起跨入 2026-W01
    expect(isoWeekKey(new Date(2026, 0, 5))).toBe('2026-W02');
    expect(isoWeekKey(new Date(2026, 11, 28))).toBe('2026-W53');  // 2026-01-01 为周四 → ISO 53 周年
  });

  test('创建计划：标题 trim、非法日历日期拒绝、列表含任务计数', async () => {
    const plan = await svc.create(userId, plainToInstance(CreatePlanDto, { title: ' 软考架构师三战 ', subject: '系统架构设计师', examDate: '2027-05-22' }));
    planId = plan.id;
    expect(plan.title).toBe('软考架构师三战');
    expect(plan.examDate).toBe('2027-05-22');
    expect(plan.status).toBe('active');

    await expect(svc.create(userId, { title: 'x', examDate: '2027-02-30' })).rejects.toBeInstanceOf(BadRequestException);

    const second = await svc.create(userId, { title: '第二计划' });
    secondPlanId = second.id;
    expect(second.examDate).toBeNull();

    const list = await svc.list(userId);
    expect(list.items).toHaveLength(2);
    expect(list.items.find(p => p.id === planId)).toMatchObject({ title: '软考架构师三战', taskCount: 0, doneCount: 0 });
    expect((await svc.list(otherId)).items).toHaveLength(0);
  });

  test('更新计划：可改标题/日期，传 null 清除考试日期，归档改状态', async () => {
    await svc.update(planId, userId, { title: '软考架构师三战（更新）' });
    expect((await svc.detail(planId, userId)).title).toBe('软考架构师三战（更新）');
    await svc.update(planId, userId, { examDate: null });
    expect((await svc.detail(planId, userId)).examDate).toBeNull();
    await svc.update(planId, userId, { examDate: '2027-05-22' });
    await svc.update(secondPlanId, userId, { status: 'archived' });
    expect((await svc.list(userId)).items.find(p => p.id === secondPlanId)?.status).toBe('archived');
    await svc.update(secondPlanId, userId, { status: 'active' });
  });

  test('任务 DTO 边界：标题/周键/科目/联动类型/备注长度', async () => {
    await expect(validate(plainToInstance(CreateTaskDto, { title: '案例：真题 90min 动手写' }))).resolves.toHaveLength(0);
    await expect(validate(plainToInstance(CreateTaskDto, { title: 'x', weekKey: '2026-W49', subjectArea: '论文', notes: '自评分' }))).resolves.toHaveLength(0);
    for (const bad of [
      { title: '' },
      { title: 'x'.repeat(201) },
      { title: 'x', weekKey: '2026-W99' },
      { title: 'x', weekKey: '2026-W1' },
      { title: 'x', subjectArea: '数学' },
      { title: 'x', targetType: 'video' },
      { title: 'x', notes: 'n'.repeat(1001) },
    ]) {
      await expect(validate(plainToInstance(CreateTaskDto, bad))).resolves.not.toHaveLength(0);
    }
  });

  test('添加任务：单条与批量数组、trim 标题、按周过滤；空批/超上限/单条不合法整体拒绝', async () => {
    const single = await svc.addTasks(planId, userId, [{ title: ' 综合：错题章节碎片刷题 ', weekKey: '2026-W49', subjectArea: '综合', phase: 'P1' }]);
    expect(single.created).toBe(1);
    expect(single.items[0]).toMatchObject({ title: '综合：错题章节碎片刷题', weekKey: '2026-W49', phase: 'P1', targetType: 'none', status: 'todo' });

    const batch = await svc.addTasks(planId, userId, [
      { title: '案例：2019下真题 90min 动手写', weekKey: '2026-W49', subjectArea: '案例', notes: '严格计时，对评分标准自评' },
      { title: '论文：成稿①改机考打字复写', weekKey: '2026-W50', subjectArea: '论文', notes: '2500字/2h 计时' },
      { title: '案例：数据库设计专项', weekKey: '2026-W50', subjectArea: '案例' },
    ]);
    expect(batch.created).toBe(3);

    expect((await svc.listTasks(planId, userId, '2026-W49')).items).toHaveLength(2);
    expect((await svc.listTasks(planId, userId)).items).toHaveLength(4);

    await expect(svc.addTasks(planId, userId, [])).rejects.toThrow('未提供任务内容');
    await expect(svc.addTasks(planId, userId, Array(51).fill({ title: 'x' }))).rejects.toThrow('单次最多添加 50 条任务');
    await expect(svc.addTasks(planId, userId, [{ title: 'ok' }, { title: '', weekKey: '2026-W49' }])).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.addTasks(planId, userId, ['一行文本'])).rejects.toThrow('格式不正确');
    // 整体拒绝后不留半成品
    expect((await svc.listTasks(planId, userId)).items).toHaveLength(4);
  });

  test('勾选完成：doneAt 记录首次完成时刻，改备注不重置；回退/跳过清空', async () => {
    const task = (await svc.listTasks(planId, userId, '2026-W49')).items[0];
    const done = await svc.updateTask(planId, task.id, userId, { status: 'done' });
    expect(done.status).toBe('done');
    expect(done.doneAt).toBeTruthy();

    const edited = await svc.updateTask(planId, task.id, userId, { notes: '自评 42/45' });
    expect(new Date(edited.doneAt as any).getTime()).toBe(new Date(done.doneAt as any).getTime());

    const reverted = await svc.updateTask(planId, task.id, userId, { status: 'todo' });
    expect(reverted.doneAt).toBeNull();
    const skipped = await svc.updateTask(planId, task.id, userId, { status: 'skipped' });
    expect(skipped.status).toBe('skipped');
    expect(skipped.doneAt).toBeNull();
    await svc.updateTask(planId, task.id, userId, { status: 'done' }); // 恢复为完成，供进度统计
  });

  test('用户隔离：他人对计划与任务均不可见且不可改', async () => {
    await expect(svc.detail(planId, otherId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.update(planId, otherId, { title: '偷改' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.remove(planId, otherId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.addTasks(planId, otherId, [{ title: 'x' }])).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.progress(planId, otherId)).rejects.toBeInstanceOf(NotFoundException);

    const task = (await svc.listTasks(planId, userId)).items[1];
    await expect(svc.updateTask(planId, task.id, otherId, { status: 'done' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.removeTask(planId, task.id, otherId)).rejects.toBeInstanceOf(NotFoundException);
    expect((await svc.listTasks(planId, userId)).items).toHaveLength(4);
  });

  test('进度汇总：总数/完成数/分科目完成率/距考试天数', async () => {
    const p = await svc.progress(planId, userId);
    expect(p.total).toBe(4);
    expect(p.done).toBe(1);
    expect(p.skipped).toBe(0);
    expect(p.rate).toBe(25);
    const byArea = new Map(p.bySubjectArea.map(a => [a.subjectArea, a]));
    expect(byArea.get('综合')).toMatchObject({ total: 1, done: 1, rate: 100 });
    expect(byArea.get('案例')).toMatchObject({ total: 2, done: 0, rate: 0 });
    expect(byArea.get('论文')).toMatchObject({ total: 1, done: 0, rate: 0 });
    const expectedDays = Math.round((new Date('2027-05-22T00:00:00').getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
    expect(p.daysToExam).toBe(expectedDays);
    expect(p.examDate).toBe('2027-05-22');
  });

  test('周摘要：取 active 计划与当前周任务数；归档计划不被选中', async () => {
    const current = isoWeekKey();
    // 先归档另一计划排除干扰（updatedAt 仅秒级精度，不做时间排序假设）
    await svc.update(secondPlanId, userId, { status: 'archived' });
    await svc.addTasks(planId, userId, [
      { title: '本周：综合限时练', weekKey: current, subjectArea: '综合' },
      { title: '本周：论文提纲整理', weekKey: current, subjectArea: '论文' },
    ]);
    const summary = await svc.weekSummary(userId);
    expect(summary.plan).toMatchObject({ id: planId, title: '软考架构师三战（更新）', examDate: '2027-05-22' });
    expect(summary.weekKey).toBe(current);
    expect(summary.total).toBe(2);
    expect(summary.done).toBe(0);

    await svc.update(planId, userId, { status: 'archived' });
    expect((await svc.weekSummary(userId)).plan).toBeNull(); // 两个计划均已归档，周摘要不再选中
  });

  test('删除单条任务：仅删除目标任务，重复删除 404', async () => {
    const target = (await svc.listTasks(planId, userId, '2026-W50')).items.find(t => t.title.startsWith('案例：数据库'));
    await svc.removeTask(planId, target.id, userId);
    expect((await svc.listTasks(planId, userId, '2026-W50')).items).toHaveLength(1);
    await expect(svc.removeTask(planId, target.id, userId)).rejects.toBeInstanceOf(NotFoundException);
  });

  test('删除计划：事务级联删除任务，不影响他人数据', async () => {
    const otherPlan = await svc.create(otherId, { title: '他人计划' });
    await svc.addTasks(otherPlan.id, otherId, [{ title: '他人任务', weekKey: '2026-W49' }]);
    await svc.remove(planId, userId);

    await expect(svc.detail(planId, userId)).rejects.toBeInstanceOf(NotFoundException);
    expect(await ds.getRepository(StudyTask).countBy({ planId })).toBe(0);
    expect(await ds.getRepository(StudyTask).countBy({ planId: otherPlan.id })).toBe(1);
    expect(await ds.getRepository(StudyPlan).countBy({ id: otherPlan.id })).toBe(1);
    expect((await svc.list(userId)).items.map(p => p.id)).toEqual([secondPlanId]);
  });
});

describe('学习计划表迁移', () => {
  test('空库可升级并回滚，重复执行不产生额外迁移', async () => {
    const ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', migrations: [CreateStudyPlans20261127100000] });
    await ds.initialize();
    try {
      expect(await ds.runMigrations()).toHaveLength(1);
      expect(await ds.createQueryRunner().hasTable('study_plans')).toBe(true);
      expect(await ds.createQueryRunner().hasTable('study_tasks')).toBe(true);
      expect(await ds.runMigrations()).toHaveLength(0);
      await ds.undoLastMigration();
      expect(await ds.createQueryRunner().hasTable('study_plans')).toBe(false);
      expect(await ds.createQueryRunner().hasTable('study_tasks')).toBe(false);
    } finally { await ds.destroy(); }
  });

  test('已有数据升级保留原表记录', async () => {
    const ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', migrations: [CreateStudyPlans20261127100000] });
    await ds.initialize();
    try {
      await ds.query('CREATE TABLE users (id integer PRIMARY KEY, username varchar NOT NULL)');
      await ds.query('INSERT INTO users (id, username) VALUES (1, ?)', ['existing-user']);
      await ds.runMigrations();
      expect(await ds.query('SELECT username FROM users WHERE id = 1')).toEqual([{ username: 'existing-user' }]);
      expect(await ds.createQueryRunner().hasTable('study_plans')).toBe(true);
    } finally { await ds.destroy(); }
  });
});
