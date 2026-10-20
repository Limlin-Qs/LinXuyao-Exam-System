import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { validateSync } from 'class-validator';
import { entities, User, QuestionBank, Question, QuestionStat } from './entities';
import { AccessModule } from './access';
import { BanksService, ImportQuestionsDto } from './banks';
import { isExamPoolEligible, REAL_EXAM_SOURCE } from './common';

/** 题目导入/导出闭环：模板格式互逆、round-trip、所有权与可见性、数量上限 */
describe('题目导入/导出 - banks import/export', () => {
  let banks: BanksService;
  let ds: DataSource;
  let ownerId: number;
  let otherId: number;
  let bankPrivateId: number; // owner 私有库
  let bankSharedId: number;  // owner 共享库
  let bankOtherId: number;   // other 私有库

  const importBody = (format: string, content: string) => ({ format, content }) as any;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        AccessModule,
        TypeOrmModule.forFeature([QuestionBank, Question, QuestionStat]),
      ],
      providers: [BanksService],
    }).compile();
    banks = moduleRef.get(BanksService);
    ds = moduleRef.get(DataSource);

    const owner = await ds.getRepository(User).save({ username: 'owner-ie', password: 'x', role: 'user' });
    const other = await ds.getRepository(User).save({ username: 'other-ie', password: 'x', role: 'user' });
    ownerId = owner.id;
    otherId = other.id;

    const bankRepo = ds.getRepository(QuestionBank);
    bankPrivateId = (await bankRepo.save({ name: 'private-lib', subject: '系统架构设计师', visibility: 'private', ownerId, tags: '[]' })).id;
    bankSharedId = (await bankRepo.save({ name: 'shared-lib', subject: '系统架构设计师', visibility: 'shared', ownerId, tags: '[]' })).id;
    bankOtherId = (await bankRepo.save({ name: 'other-lib', subject: '系统架构设计师', visibility: 'private', ownerId: otherId, tags: '[]' })).id;
  });

  afterAll(async () => { await ds.destroy(); });

  test('TXT 导入：多选判定、判断题型推断、题库计数同步', async () => {
    const txt = [
      '1. 下列关于模块化单体的说法正确的是？',
      'A. 必须拆分为微服务',
      'B. 单体内可按领域边界划分模块',
      'C. 不适合个人或小团队',
      'D. 不能使用关系型数据库',
      '答案：B',
      '解析：领域边界优先。',
      '',
      '2. 关于质量属性，下列说法正确的有？',
      'A. ATAM 用于评估架构',
      'B. 质量属性可互相替代',
      'C. 场景包含刺激与响应',
      '答案：A,C',
      '',
      '3. SQLite 仅适用于本地开发与演示环境',
      '答案：正确',
      '解析：见 ADR-0002。',
    ].join('\n');
    const r = await banks.importQuestions(bankPrivateId, ownerId, 'user', importBody('txt', txt));
    expect(r.imported).toBe(3);

    const rows = await ds.getRepository(Question).find({ where: { bankId: bankPrivateId }, order: { id: 'ASC' } });
    expect(rows.map(q => q.type)).toEqual(['single', 'multiple', 'judge']);
    expect(rows[0].answer).toBe('B');
    expect(rows[1].answer).toBe('A,C');
    expect(rows[0].source).toBe('import');
    const bank = await ds.getRepository(QuestionBank).findOneBy({ id: bankPrivateId });
    expect(bank!.questionCount).toBe(3);
  });

  test('JSON 导入：type/difficulty/tags/options 字段保留', async () => {
    const json = JSON.stringify([
      { type: 'fill', content: '栈的特点是____，队列的特点是____', answer: '先进后出|先进先出', difficulty: 2, tags: ['数据结构'] },
      { type: 'single', content: '选一个', options: [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }], answer: 'A', aiGenerated: true, verified: true },
    ]);
    const r = await banks.importQuestions(bankPrivateId, ownerId, 'user', importBody('json', json));
    expect(r.imported).toBe(2);
    const rows = await ds.getRepository(Question).find({ where: { bankId: bankPrivateId, type: 'fill' } });
    expect(rows).toHaveLength(1);
    expect(rows[0].difficulty).toBe(2);
    expect(JSON.parse(rows[0].tags)).toEqual(['数据结构']);
    // 题内未声明来源 → 默认 import；aiGenerated 不随请求串改（导入一律 0）
    expect(rows[0].source).toBe('import');
    expect(rows[0].aiGenerated).toBe(0);
  });

  test('导出 JSON round-trip：导出内容可直接回灌 import（新库字段还原）', async () => {
    const exp = await banks.exportQuestions(bankPrivateId, ownerId, 'user', 'json');
    expect(exp.format).toBe('json');
    expect(exp.count).toBe(5);

    const r2 = await banks.importQuestions(bankOtherId, otherId, 'user', importBody('json', exp.content));
    expect(r2.imported).toBe(5);
    const restored = await ds.getRepository(Question).find({ where: { bankId: bankOtherId }, order: { id: 'ASC' } });
    const src = await ds.getRepository(Question).find({ where: { bankId: bankPrivateId }, order: { id: 'ASC' } });
    // 题干/题型/难度/标签/选项/答案/解析均还原
    expect(restored.map(q => [q.type, q.content, q.difficulty, q.tags, q.answer])).toEqual(src.map(q => [q.type, q.content, q.difficulty, q.tags, q.answer]));
    expect(restored[0].optionsJson).toBe(src[0].optionsJson);
  });

  test('导出 TXT round-trip：与 TXT 导入格式互逆（题干/选项/答案/解析还原）', async () => {
    const exp = await banks.exportQuestions(bankPrivateId, ownerId, 'user', 'txt');
    expect(exp.format).toBe('txt');
    expect(exp.content).toContain('1. 下列关于模块化单体的说法正确的是？');
    expect(exp.content).toContain('答案：正确');

    const r2 = await banks.importQuestions(bankSharedId, ownerId, 'user', importBody('txt', exp.content));
    expect(r2.imported).toBe(5);
    const src = await ds.getRepository(Question).find({ where: { bankId: bankPrivateId }, order: { id: 'ASC' } });
    const restored = await ds.getRepository(Question).find({ where: { bankId: bankSharedId }, order: { id: 'ASC' } });
    expect(restored.map(q => [q.content, q.answer, q.analysis])).toEqual(src.map(q => [q.content, q.answer, q.analysis]));
    expect(restored[0].optionsJson).toBe(src[0].optionsJson);
    // 选择题/判断题类型可还原；已知损失：TXT 不保留难度/标签，填空题退化为简答（无选项 + 答案非判断词）
    expect(restored.slice(0, 3).map(q => q.type)).toEqual(src.slice(0, 3).map(q => q.type));
    expect(restored[3].type).toBe('essay');
    expect(restored[3].answer).toBe(src[3].answer);
  });

  test('越权：非所有者不能导入他人私有库', async () => {
    await expect(banks.importQuestions(bankPrivateId, otherId, 'user', importBody('txt', '1. x\n答案：A'))).rejects.toThrow('无权操作此题库');
  });

  test('导出可见性：私有库非所有者 404，共享库读者可导出，非可见库 404', async () => {
    await expect(banks.exportQuestions(bankPrivateId, otherId, 'user', 'json')).rejects.toThrow('题库不存在');
    // 共享库：other 是读者（ADR-0003 只读共享），可导出
    const shared = await banks.exportQuestions(bankSharedId, otherId, 'user', 'json');
    expect(shared.count).toBeGreaterThan(0);
    // other 的私有库对 owner 不可见（owner 非管理员）
    await expect(banks.exportQuestions(bankOtherId, ownerId, 'user', 'json')).rejects.toThrow('题库不存在');
  });

  test('导入上限：单次超过 1000 道题拒绝且不落库', async () => {
    const big = Array.from({ length: 1001 }, (_, i) => `${i + 1}. 题${i}\n答案：A`).join('\n\n');
    const before = await ds.getRepository(Question).countBy({ bankId: bankSharedId });
    await expect(banks.importQuestions(bankSharedId, ownerId, 'user', importBody('txt', big))).rejects.toThrow('单次最多导入 1000');
    expect(await ds.getRepository(Question).countBy({ bankId: bankSharedId })).toBe(before);
  });

  test('导出上限：题库超过 5000 道题拒绝导出并提示拆分', async () => {
    // bulk insert 构造 5001 题（现有 5 题不够）
    const need = 5001;
    const rows = Array.from({ length: need }, (_, i) => ({ bankId: bankOtherId, type: 'single', content: `bulk-${i}`, optionsJson: null, answer: 'A', difficulty: 3, tags: '[]', source: 'manual' }));
    // 分批插入，避免单条 SQL 绑定参数超过 SQLite 上限
    for (let i = 0; i < rows.length; i += 500) await ds.getRepository(Question).insert(rows.slice(i, i + 500) as any[]);
    await expect(banks.exportQuestions(bankOtherId, otherId, 'user', 'json')).rejects.toThrow('超过单次导出上限 5000');
    // 管理员同样受限（上限为全局口径，与角色无关）
    await expect(banks.exportQuestions(bankOtherId, ownerId, 'admin', 'json')).rejects.toThrow('超过单次导出上限 5000');
    // 清理 bulk 数据，避免影响其它用例统计
    await ds.getRepository(Question).delete({ bankId: bankOtherId, content: In(Array.from({ length: need }, (_, i) => `bulk-${i}`)) });
  });

  test('真题来源导入：source=real-exam 且默认未核实（受闸门约束），练习不受限', async () => {
    const r = await banks.importQuestions(bankPrivateId, ownerId, 'user', {
      format: 'json',
      source: REAL_EXAM_SOURCE,
      content: JSON.stringify([
        { type: 'single', content: '真题-架构风格', options: [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }], answer: 'A', tags: ['架构设计'] },
      ]),
    } as any);
    expect(r.imported).toBe(1);
    const q = await ds.getRepository(Question).findOneBy({ bankId: bankPrivateId, content: '真题-架构风格' });
    expect(q).toBeTruthy();
    expect(q!.source).toBe(REAL_EXAM_SOURCE);
    expect(q!.verifiedAt).toBeNull(); // 导入不写核实时间
    expect(q!.aiGenerated).toBe(0);   // 导入不会是 AI 题
    // 未核实真题不得进入正式组卷/押题口径（与 common.isExamPoolEligible 一致）
    expect(isExamPoolEligible(q!)).toBe(false);
    // 练习按 bankId+type 取题、不按 source 过滤：真题仍可练习（错题/统计照常记录）
    const practicePool = await ds.getRepository(Question).findBy({ bankId: bankPrivateId, type: 'single' });
    expect(practicePool.some(x => x.id === q!.id)).toBe(true);
  });

  test('导入来源白名单：DTO 拦截非法来源，服务层兜底回退 import', async () => {
    // DTO 层：source 仅接受 import / real-exam
    const bad = Object.assign(new ImportQuestionsDto(), { format: 'txt', source: 'manual', content: '1. x\n答案：A' });
    expect(validateSync(bad).some(e => e.property === 'source')).toBe(true);
    const okDto = Object.assign(new ImportQuestionsDto(), { format: 'txt', source: REAL_EXAM_SOURCE, content: '1. x\n答案：A' });
    expect(validateSync(okDto)).toHaveLength(0);
    // 服务层兜底：直接调用（绕过 ValidationPipe）传未知来源也只会落为 import
    await banks.importQuestions(bankSharedId, ownerId, 'user', { format: 'txt', source: 'manual', content: '1. 普通-来源兜底\n答案：A' } as any);
    const q = await ds.getRepository(Question).findOneBy({ bankId: bankSharedId, content: '普通-来源兜底' });
    expect(q!.source).toBe('import');
  });
});
