import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BadGatewayException } from '@nestjs/common';
import { entities, User, QuestionBank, Question, QuestionStat, Exam, ExamPaper, AiConfig, PointLog } from './entities';
import { AccessModule } from './access';
import { AiService, AI_ANALYSIS_MARKER } from './ai';
import { AIClient } from './common';

/** 需求4 AI 补解析：贡献人触发、防覆盖（400）、生成标识、免费不扣积分 */
describe('AI 补解析 - fillAnalysis', () => {
  let ai: AiService;
  let ds: DataSource;
  let uploaderId: number;
  let otherId: number;
  let adminId: number;
  let qEmpty1: Question;      // 贡献人题目，缺解析
  let qEmpty2: Question;
  let qEmpty3: Question;
  let qAdminTarget: Question; // 供管理员补解析（createdBy 为他人）
  let qFilled: Question;      // 已有人工解析
  let qOther: Question;       // 其他贡献人的题

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([AiConfig, Question, QuestionStat, QuestionBank, Exam, ExamPaper]),
      ],
      providers: [AiService],
    }).compile();
    ai = moduleRef.get(AiService);
    ds = moduleRef.get(DataSource);

    // 打桩 AI 通道（不打真实网络）：返回固定解析正文
    (ai as any).client = async () => ({ chat: async () => '固定生成的解析正文' });

    const users = ds.getRepository(User);
    uploaderId = (await users.save(users.create({ username: 'uploader', password: 'x' }))).id;
    otherId = (await users.save(users.create({ username: 'other', password: 'x' }))).id;
    adminId = (await users.save(users.create({ username: 'admin', password: 'x', role: 'admin' }))).id;

    const bankRepo = ds.getRepository(QuestionBank);
    const bank = await bankRepo.save(bankRepo.create({ ownerId: uploaderId, name: 'AI 补解析库' }));
    const qRepo = ds.getRepository(Question);
    const base = {
      bankId: bank.id, type: 'single' as const, answer: 'A',
      optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]),
    };
    qEmpty1 = await qRepo.save(qRepo.create({ ...base, content: '缺解析的题一', analysis: '', createdBy: uploaderId }));
    qEmpty2 = await qRepo.save(qRepo.create({ ...base, content: '缺解析的题二', analysis: '', createdBy: uploaderId }));
    qEmpty3 = await qRepo.save(qRepo.create({ ...base, content: '缺解析的题三', analysis: '', createdBy: uploaderId }));
    qAdminTarget = await qRepo.save(qRepo.create({ ...base, content: '管理员代补的题', analysis: '', createdBy: otherId }));
    qFilled = await qRepo.save(qRepo.create({ ...base, content: '已有人工解析的题', analysis: '人工原创解析，不得覆盖', createdBy: uploaderId }));
    qOther = await qRepo.save(qRepo.create({ ...base, content: '他人贡献的题', analysis: '', createdBy: otherId }));
  });

  test('贡献人单题补解析：写入解析并带「AI 生成·待核实」标识', async () => {
    const r = await ai.fillAnalysis(uploaderId, 'user', { questionIds: [qEmpty1.id] });
    expect(r.ok).toBe(true);
    expect(r.generated).toBe(1);
    expect(r.items[0].analysis.startsWith(AI_ANALYSIS_MARKER)).toBe(true);
    expect(r.items[0].analysis).toContain('固定生成的解析正文');

    const q = await ds.getRepository(Question).findOneBy({ id: qEmpty1.id });
    expect(q!.analysis.startsWith(AI_ANALYSIS_MARKER)).toBe(true);
    expect(q!.analysisAiGenerated).toBe(1); // 生成标识保留，人工改写后才清除
  });

  test('AI 补解析对贡献人免费：不写积分明细、不扣分', async () => {
    expect(await ds.getRepository(PointLog).countBy({ userId: uploaderId })).toBe(0);
    const u = await ds.getRepository(User).findOneBy({ id: uploaderId });
    expect(u!.points ?? 0).toBe(0);
  });

  test('批量补解析（2 题）', async () => {
    const r = await ai.fillAnalysis(uploaderId, 'user', { questionIds: [qEmpty2.id, qEmpty3.id] });
    expect(r.generated).toBe(2);
    for (const id of [qEmpty2.id, qEmpty3.id]) {
      const q = await ds.getRepository(Question).findOneBy({ id });
      expect(q!.analysisAiGenerated).toBe(1);
    }
  });

  test('非贡献人触发 → 403；管理员可为任意题补', async () => {
    await expect(ai.fillAnalysis(otherId, 'user', { questionIds: [qEmpty2.id] }))
      .rejects.toThrow('只有题目贡献人可以触发 AI 补解析');
    const r = await ai.fillAnalysis(adminId, 'admin', { questionIds: [qAdminTarget.id] });
    expect(r.generated).toBe(1);
    const q = await ds.getRepository(Question).findOneBy({ id: qAdminTarget.id });
    expect(q!.analysisAiGenerated).toBe(1);
  });

  test('已有解析拒绝覆盖：400 且原文一字不动', async () => {
    await expect(ai.fillAnalysis(uploaderId, 'user', { questionIds: [qFilled.id] }))
      .rejects.toThrow('已有解析，不会被覆盖');
    const q = await ds.getRepository(Question).findOneBy({ id: qFilled.id });
    expect(q!.analysis).toBe('人工原创解析，不得覆盖');
    expect(q!.analysisAiGenerated).toBeFalsy();
  });

  test('批量中一题已有解析 → 整批拒绝，不落半成品', async () => {
    const target = await ds.getRepository(Question).save(ds.getRepository(Question).create({
      bankId: qEmpty1.bankId, type: 'judge', content: '批量中的缺解析题', answer: '正确', analysis: '', createdBy: uploaderId,
    }));
    await expect(ai.fillAnalysis(uploaderId, 'user', { questionIds: [qFilled.id, target.id] }))
      .rejects.toThrow('已有解析，不会被覆盖');
    const q = await ds.getRepository(Question).findOneBy({ id: target.id });
    expect(String(q!.analysis || '').trim()).toBe(''); // 未被写入
  });

  test('越权：为他人贡献的题补解析 → 403，题目不变', async () => {
    await expect(ai.fillAnalysis(uploaderId, 'user', { questionIds: [qOther.id] }))
      .rejects.toThrow('只有题目贡献人可以触发 AI 补解析');
    const q = await ds.getRepository(Question).findOneBy({ id: qOther.id });
    expect(String(q!.analysis || '').trim()).toBe('');
  });

  test('边界输入：空 ids → 400；超过 20 题 → 400；不存在的题 → 404', async () => {
    await expect(ai.fillAnalysis(uploaderId, 'user', { questionIds: [] })).rejects.toThrow('未指定题目');
    await expect(ai.fillAnalysis(uploaderId, 'user', { questionIds: Array.from({ length: 21 }, (_, i) => 1000 + i) }))
      .rejects.toThrow('单次最多补 20 道题的解析');
    await expect(ai.fillAnalysis(uploaderId, 'user', { questionIds: [qEmpty1.id, 99999] }))
      .rejects.toThrow('部分题目不存在');
  });

  test('重复触发防覆盖：已生成过的解析再次触发 → 400（生成结果同样受保护）', async () => {
    await expect(ai.fillAnalysis(uploaderId, 'user', { questionIds: [qEmpty1.id] }))
      .rejects.toThrow('已有解析，不会被覆盖');
  });

  test('生成中途失败：整批不落库（先生成完再统一保存，不留半成品）', async () => {
    const qRepo = ds.getRepository(Question);
    const base = {
      bankId: qEmpty1.bankId, type: 'single' as const, answer: 'A',
      optionsJson: JSON.stringify([{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }]),
    };
    const a = await qRepo.save(qRepo.create({ ...base, content: '中途失败题A', analysis: '', createdBy: uploaderId }));
    const b = await qRepo.save(qRepo.create({ ...base, content: '中途失败题B', analysis: '', createdBy: uploaderId }));
    const okClient = (ai as any).client;
    let calls = 0;
    (ai as any).client = async () => ({
      chat: async () => {
        calls += 1;
        if (calls > 1) throw new BadGatewayException('AI 服务调用失败（HTTP 500），请检查服务端 AI 配置');
        return '固定生成的解析正文';
      },
    });
    try {
      await expect(ai.fillAnalysis(uploaderId, 'user', { questionIds: [a.id, b.id] }))
        .rejects.toThrow('AI 服务调用失败（HTTP 500）');
    } finally {
      (ai as any).client = okClient;
    }
    for (const id of [a.id, b.id]) {
      const q = await qRepo.findOneBy({ id });
      expect(String(q!.analysis || '').trim()).toBe('');
      expect(q!.analysisAiGenerated).toBeFalsy();
    }
  });
});

/** 回归：AI 上游错误必须转成干净的 502，且不把上游正文/模型原文带进错误信息与日志 */
describe('AIClient 上游错误脱敏', () => {
  const client = new AIClient({ baseUrl: 'https://ai.example.test', apiKey: 'sk-test', model: 'm' });
  const userMsg = [{ role: 'user' as const, content: 'hi' }];
  afterEach(() => { jest.restoreAllMocks(); });

  test('上游 401 → 502 干净错误，不含上游响应正文', async () => {
    jest.spyOn(globalThis as any, 'fetch').mockResolvedValue({
      ok: false, status: 401,
      text: async () => '{"error":{"code":"1000","message":"身份验证失败。"}}',
    } as any);
    const err: any = await client.chat(userMsg).catch(e => e);
    expect(err).toBeInstanceOf(BadGatewayException);
    expect(err.getStatus()).toBe(502);
    expect(err.message).toContain('HTTP 401');
    expect(err.message).not.toContain('身份验证失败'); // 上游正文不得外泄
    expect(JSON.stringify(err.getResponse())).not.toContain('身份验证失败');
  });

  test('网络异常 → 502 干净错误，带模型@服务+key尾号诊断，不含底层异常细节', async () => {
    jest.spyOn(globalThis as any, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    const err: any = await client.chat(userMsg).catch(e => e);
    expect(err).toBeInstanceOf(BadGatewayException);
    expect(err.getStatus()).toBe(502);
    // #12：报错带诊断信息（模型 @ 服务 + key 尾号），但不含底层异常与完整密钥
    expect(err.message).toBe('AI 服务连接失败：m @ ai.example.test（key ••••test），请检查 AI_BASE_URL 与网络');
    expect(err.message).not.toContain('fetch failed');
    expect(err.message).not.toContain('sk-test');
  });

  test('响应体无法解析 → 502 干净错误', async () => {
    jest.spyOn(globalThis as any, 'fetch').mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } } as any);
    const err: any = await client.chat(userMsg).catch(e => e);
    expect(err).toBeInstanceOf(BadGatewayException);
    expect(err.message).not.toContain('bad json');
  });

  test('chatJSON 拿到非 JSON → 错误信息不回显模型原文', async () => {
    jest.spyOn(globalThis as any, 'fetch').mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ choices: [{ message: { content: '这不是JSON·敏感原文片段' } }] }),
    } as any);
    const err: any = await client.chatJSON(userMsg).catch(e => e);
    expect(err).toBeInstanceOf(BadGatewayException);
    expect(err.message).toContain('JSON');
    expect(err.message).not.toContain('敏感原文片段');
  });
});
