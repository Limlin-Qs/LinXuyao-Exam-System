import { ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth';
import { entities } from './entities';
import { StudyPlanModule, isoWeekKey } from './study-plan';

/** P07 学习计划 HTTP 层：数组 body 批量创建、勾完成、周过滤、周摘要，以及账号隔离与输入边界 */
describe('学习计划 HTTP 接口 - 用户隔离与批量任务', () => {
  let app: any;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AuthModule,
        StudyPlanModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${address.port}/api`;
  });

  afterAll(async () => { if (app) await app.close(); });

  async function request(path: string, token = '', init: RequestInit = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
    });
    return { status: response.status, body: await response.json() };
  }

  test('建计划 → 批量贴任务 → 勾完成 → 周过滤 → 进度/周摘要（主流程）', async () => {
    expect((await request('/study-plans')).status).toBe(401);

    const a = await request('/auth/register', '', { method: 'POST', body: JSON.stringify({ username: 'http-plan-a', password: '123456' }) });
    const b = await request('/auth/register', '', { method: 'POST', body: JSON.stringify({ username: 'http-plan-b', password: '123456' }) });
    const tokenA: string = a.body.token;
    const tokenB: string = b.body.token;

    const plan = await request('/study-plans', tokenA, { method: 'POST', body: JSON.stringify({ title: ' 软考架构师三战 ', subject: '系统架构设计师', examDate: '2027-05-22' }) });
    expect(plan.status).toBe(201);
    expect(plan.body.title).toBe('软考架构师三战');
    const planId = plan.body.id;

    // 12 月首周验收种子：数组 body 逐条创建
    const week = '2026-W49';
    const tasks = await request(`/study-plans/${planId}/tasks`, tokenA, {
      method: 'POST',
      body: JSON.stringify([
        { title: '案例：2019下真题 90min 严格计时动手写，对评分标准自评', weekKey: week, subjectArea: '案例', phase: 'P1' },
        { title: '论文：成稿①改机考打字复写（2500字/2h 计时）', weekKey: week, subjectArea: '论文' },
        { title: '综合：错题章节碎片刷题 ×2（各30min）', weekKey: week, subjectArea: '综合' },
      ]),
    });
    expect(tasks.status).toBe(201);
    expect(tasks.body.created).toBe(3);

    // 单对象 body 同样支持
    const single = await request(`/study-plans/${planId}/tasks`, tokenA, { method: 'POST', body: JSON.stringify({ title: '综合：真题第二遍', weekKey: '2026-W50', subjectArea: '综合' }) });
    expect(single.status).toBe(201);
    expect(single.body.created).toBe(1);

    // 勾完成第一条
    const done = await request(`/study-plans/${planId}/tasks/${tasks.body.items[0].id}`, tokenA, { method: 'PATCH', body: JSON.stringify({ status: 'done', notes: '自评 40/45' }) });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('done');
    expect(done.body.doneAt).toBeTruthy();

    const w49 = await request(`/study-plans/${planId}/tasks?weekKey=${week}`, tokenA);
    expect(w49.status).toBe(200);
    expect(w49.body.items).toHaveLength(3);
    expect(w49.body.items.filter((t: any) => t.status === 'done')).toHaveLength(1);

    const progress = await request(`/study-plans/${planId}/progress`, tokenA);
    expect(progress.body.total).toBe(4);
    expect(progress.body.done).toBe(1);
    expect(progress.body.rate).toBe(25);
    const expectedDays = Math.round((new Date('2027-05-22T00:00:00').getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
    expect(progress.body.daysToExam).toBe(expectedDays);

    // 周摘要：当前周由服务端计算
    await request(`/study-plans/${planId}/tasks`, tokenA, { method: 'POST', body: JSON.stringify([{ title: '本周：错题回看', weekKey: isoWeekKey(), subjectArea: '综合' }]) });
    const summary = await request('/study-plans/week-summary', tokenA);
    expect(summary.status).toBe(200);
    expect(summary.body.plan.id).toBe(planId);
    expect(summary.body.weekKey).toBe(isoWeekKey());
    expect(summary.body.total).toBe(1);
    expect(summary.body.done).toBe(0);

    // 账号 B 全程不可见 A 的计划（列表为空、详情/改/删/任务均 404）
    expect((await request('/study-plans', tokenB)).body.items).toEqual([]);
    const attempts: [string, string][] = [
      ['GET', `/study-plans/${planId}`],
      ['PATCH', `/study-plans/${planId}`],
      ['DELETE', `/study-plans/${planId}`],
      ['GET', `/study-plans/${planId}/tasks`],
      ['POST', `/study-plans/${planId}/tasks`],
      ['GET', `/study-plans/${planId}/progress`],
    ];
    for (const [method, path] of attempts) {
      const res = await request(path, tokenB, {
        method,
        body: method === 'POST' ? JSON.stringify({ title: 'x' }) : method === 'PATCH' ? JSON.stringify({ title: 'x' }) : undefined,
      });
      expect(res.status).toBe(404);
    }
    const cross = await request(`/study-plans/${planId}/tasks/${tasks.body.items[1].id}`, tokenB, { method: 'PATCH', body: JSON.stringify({ status: 'done' }) });
    expect(cross.status).toBe(404);
    expect((await request(`/study-plans/${planId}/tasks`, tokenA)).body.items).toHaveLength(5);
    expect((await request('/study-plans/week-summary', tokenB)).body.plan).toBeNull();
  });

  test('HTTP 边界：非法周键/科目/联动类型/备注超长/日历日期与无效 ID 均被拒绝', async () => {
    const account = await request('/auth/register', '', { method: 'POST', body: JSON.stringify({ username: 'http-plan-validation', password: '123456' }) });
    const token = account.body.token;
    const plan = await request('/study-plans', token, { method: 'POST', body: JSON.stringify({ title: '校验计划' }) });
    const planId = plan.body.id;

    for (const bad of [
      { title: '' },
      { title: 'x', weekKey: '2026-W99' },
      { title: 'x', weekKey: '2026-W1' },
      { title: 'x', subjectArea: '数学' },
      { title: 'x', notes: 'n'.repeat(1001) },
      { title: 'x', targetType: 'video' },
    ]) {
      expect((await request(`/study-plans/${planId}/tasks`, token, { method: 'POST', body: JSON.stringify([bad]) })).status).toBe(400);
    }
    expect((await request('/study-plans', token, { method: 'POST', body: JSON.stringify({ title: 'x', examDate: '2027-13-01' }) })).status).toBe(400);
    expect((await request('/study-plans/not-a-number', token)).status).toBe(400);
    expect((await request(`/study-plans/${planId}/tasks/not-a-number`, token, { method: 'PATCH', body: JSON.stringify({ status: 'done' }) })).status).toBe(400);
    expect((await request(`/study-plans/${planId}/tasks`, token, { method: 'POST', body: JSON.stringify(['一行文本']) })).status).toBe(400);
  });
});
