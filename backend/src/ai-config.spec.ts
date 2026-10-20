import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, QuestionStat, Exam, ExamPaper } from './entities';
import { AccessModule } from './access';
import { AiService } from './ai';
import { AIClient, aiEnvConfig, envAiClient } from './common';

/**
 * #12 AI 配置收敛：唯一配置源 backend/.env
 * - DB（ai_configs）不再被读取/写入，前端只读状态
 * - 状态接口只返回掩码尾号，密钥本体不泄漏
 * - 调用失败报错带诊断信息（模型 @ 服务 + key 尾号，脱敏）
 */
describe('AI 配置收敛（#12）', () => {
  let svc: AiService;
  let ds: DataSource;
  const savedEnv: Record<string, string | undefined> = {};

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([Question, QuestionStat, QuestionBank, Exam, ExamPaper]),
      ],
      providers: [AiService],
    }).compile();
    svc = moduleRef.get(AiService);
    ds = moduleRef.get(DataSource);
    await ds.getRepository(User).save({ username: 'ai-cfg-user', password: 'x', role: 'admin' });
    for (const k of ['AI_API_KEY', 'AI_MODEL', 'AI_BASE_URL']) savedEnv[k] = process.env[k];
  });

  afterAll(async () => {
    for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await ds.destroy();
  });

  afterEach(() => {
    delete process.env.AI_API_KEY;
    delete process.env.AI_MODEL;
    delete process.env.AI_BASE_URL;
    (global as any).fetch = savedFetch;
  });

  const savedFetch = global.fetch;

  test('未配置 AI_API_KEY：envAiClient 明确报错并指向 .env', () => {
    expect(() => envAiClient()).toThrow('AI 未配置：请在 backend/.env 设置 AI_API_KEY');
  });

  test('aiEnvConfig：模型/地址来自 .env，尾号脱敏只露 4 位', () => {
    process.env.AI_API_KEY = 'sk-real-key-abcd1234';
    process.env.AI_MODEL = 'deepseek-reasoner';
    process.env.AI_BASE_URL = 'https://api.deepseek.com';
    const c = aiEnvConfig();
    expect(c.model).toBe('deepseek-reasoner');
    expect(c.baseUrl).toBe('https://api.deepseek.com');
    expect(c.apiKeyTail).toBe('••••1234');
    expect(c.apiKeyTail).not.toContain('sk-real');
  });

  test('getConfig()：只返回掩码尾号，完整密钥不出现', async () => {
    process.env.AI_API_KEY = 'sk-secret-zzzz9999';
    const c = await svc.getConfig();
    expect(c.apiKeySet).toBe(true);
    expect(c.keySource).toBe('env');
    expect(c.apiKeyTail).toBe('••••9999');
    expect(JSON.stringify(c)).not.toContain('sk-secret');
  });

  test('AIClient 401：报错带「鉴权失败」+ 模型 @ 服务 + key 尾号', async () => {
    process.env.AI_API_KEY = 'sk-wrong-key-7777';
    (global as any).fetch = jest.fn().mockResolvedValue({ ok: false, status: 401 });
    const ai = envAiClient();
    await expect(ai.chat([{ role: 'user', content: 'hi' }])).rejects.toThrow(
      /鉴权失败.*deepseek-chat @ api\.deepseek\.com.*••••7777/,
    );
  });

  test('AIClient 连接失败：报错同样带诊断信息', async () => {
    process.env.AI_API_KEY = 'sk-any-key-0000';
    (global as any).fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const ai = envAiClient();
    await expect(ai.chat([{ role: 'user', content: 'hi' }])).rejects.toThrow(/AI 服务连接失败：.*••••0000/);
  });

  test('testConnectivity()：成功返回结构与延迟', async () => {
    process.env.AI_API_KEY = 'sk-ok-key-1111';
    (svc as any).client = () => ({ chat: async () => 'ok' });
    const r = await svc.testConnectivity();
    expect(r.ok).toBe(true);
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
    expect(r.apiKeyTail).toBe('••••1111');
  });

  test('testConnectivity() 失败：记录最近错误，getConfig() 可见且不重置', async () => {
    process.env.AI_API_KEY = 'sk-bad-key-2222';
    (svc as any).client = () => ({ chat: async () => { throw new Error('AI 调用失败（HTTP 401）：鉴权失败，请检查 .env 中 AI_API_KEY 是否正确'); } });
    const r = await svc.testConnectivity();
    expect(r.ok).toBe(false);
    expect(r.error).toContain('鉴权失败');
    const c = await svc.getConfig();
    expect(c.lastError?.message).toContain('鉴权失败');
    expect(c.lastError?.at).toBeTruthy();
  });
});
