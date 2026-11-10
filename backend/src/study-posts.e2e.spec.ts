import { ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth';
import { entities } from './entities';
import { StudyPostsModule } from './study-posts';

describe('备考岗位 HTTP 接口 - 账号绑定', () => {
  let app: any;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AuthModule,
        StudyPostsModule,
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

  test('登录账号添加后重新查询仍存在，另一账号不可见且不能删除', async () => {
    expect((await request('/study-posts')).status).toBe(401);
    const a = await request('/auth/register', '', { method: 'POST', body: JSON.stringify({ username: 'http-post-a', password: '123456' }) });
    const b = await request('/auth/register', '', { method: 'POST', body: JSON.stringify({ username: 'http-post-b', password: '123456' }) });
    const tokenA = a.body.token;
    const tokenB = b.body.token;

    const added = await request('/study-posts', tokenA, { method: 'POST', body: JSON.stringify({ subject: '  系统架构设计师  ' }) });
    expect(added.status).toBe(201);
    expect(added.body.subject).toBe('系统架构设计师');

    // 模拟刷新后重新从服务端读取，而非复用添加响应
    const refreshed = await request('/study-posts', tokenA);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.map((p: any) => p.subject)).toEqual(['系统架构设计师']);
    expect((await request('/study-posts', tokenB)).body).toEqual([]);

    expect((await request(`/study-posts/${added.body.id}`, tokenB, { method: 'DELETE' })).status).toBe(404);
    expect((await request('/study-posts', tokenA)).body).toHaveLength(1);

    const duplicate = await request('/study-posts', tokenA, { method: 'POST', body: JSON.stringify({ subject: '系统架构设计师' }) });
    expect(duplicate.body.id).toBe(added.body.id);
    expect((await request('/study-posts', tokenA)).body).toHaveLength(1);

    expect((await request(`/study-posts/${added.body.id}`, tokenA, { method: 'DELETE' })).status).toBe(200);
    expect((await request('/study-posts', tokenA)).body).toEqual([]);
  });

  test('HTTP 边界：空白、超长岗位和无效 ID 均被拒绝', async () => {
    const account = await request('/auth/register', '', { method: 'POST', body: JSON.stringify({ username: 'http-post-validation', password: '123456' }) });
    const token = account.body.token;
    for (const subject of ['   ', '岗'.repeat(51)]) {
      expect((await request('/study-posts', token, { method: 'POST', body: JSON.stringify({ subject }) })).status).toBe(400);
    }
    expect((await request('/study-posts/not-a-number', token, { method: 'DELETE' })).status).toBe(400);
  });
});
