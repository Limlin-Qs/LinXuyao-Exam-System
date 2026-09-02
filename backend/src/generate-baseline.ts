/**
 * TASK-006：按知识地图批量生成系统架构设计师·综合知识单选题
 *
 * 生成逻辑：每个一级知识域一次 AI 调用，生成 N 道四选一单选题，逐题校验
 * （4 选项 / 答案在选项内 / 解析非空 / 题干去重），不合规丢弃并补齐重试。
 * 写入题库时 source='ai'、aiGenerated=1、verifiedAt=null，等待人工确认后才可进入正式卷。
 *
 * 用法（在 backend/ 下执行）：
 *   npm run generate-baseline -- --dry-run --domains D8 --per-domain 3   # 冒烟：真实调用但不写库
 *   npm run generate-baseline                                            # 全量：9 域 × 默认 11 题
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { mkdirSync, readFileSync, existsSync } from 'fs';
import { dirname } from 'path';
import { entities, QuestionBank, Question, User } from './entities';
import { AIClient, norm } from './common';

/* ---------- 环境与参数 ---------- */
function loadEnv(file = '.env') {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv();

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string, def: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const DRY_RUN = flag('dry-run');
const PER_DOMAIN = Math.min(Math.max(Number(opt('per-domain', '11')), 1), 20);
const ONLY_DOMAINS = (opt('domains', '') || '').toUpperCase().split(',').map(s => s.trim()).filter(Boolean);

const BANK_NAME = '系统架构设计师-综合知识基线';

/* ---------- 知识地图（docs/knowledge-map.md D1-D9） ---------- */
const DOMAINS: { code: string; name: string; topics: string[] }[] = [
  { code: 'D1', name: '架构设计', topics: ['架构风格总览', '分层架构', '客户端/服务器C/S', '微服务架构', '微内核架构', '云原生', '服务网格Istio', 'K8s声明式API', '事件驱动架构', 'CQRS', 'SOA', 'Serverless', '设计模式', '架构评估ATAM', '质量属性', '中间件'] },
  { code: 'D2', name: '软件工程', topics: ['需求工程', '面向对象', 'UML建模', '软件测试', '软件维护'] },
  { code: 'D3', name: '数据库系统', topics: ['关系数据库与范式', '事务ACID', '索引', 'SQL', '分布式数据库', 'NoSQL'] },
  { code: 'D4', name: '计算机网络', topics: ['TCP/IP', 'HTTP/HTTPS', 'ARP/RARP', '网络安全'] },
  { code: 'D5', name: '操作系统', topics: ['进程与线程', '死锁', '内存管理', '文件系统'] },
  { code: 'D6', name: '信息安全', topics: ['加密与SSL/TLS', '认证与授权', '安全架构'] },
  { code: 'D7', name: '系统可靠性', topics: ['冗余设计', '故障恢复', '限流熔断'] },
  { code: 'D8', name: '系统工程与项目管理', topics: ['项目管理', '系统建模'] },
  { code: 'D9', name: '数据结构与算法', topics: ['排序算法', '栈与队列', '树'] },
];

/* ---------- 校验 ---------- */
interface DraftQ { content: string; options: { key: string; text: string }[]; answer: string; analysis: string; difficulty: number; tags: string[]; }

function validate(raw: any, domainName: string, seen: Set<string>): DraftQ | { error: string } {
  const content = String(raw?.content || '').trim();
  if (content.length < 8) return { error: '题干过短' };
  const key = norm(content);
  if (seen.has(key)) return { error: '题干重复' };
  const options = Array.isArray(raw?.options) ? raw.options : [];
  if (options.length !== 4) return { error: `选项数 ${options.length}≠4` };
  const keys = options.map((o: any) => String(o?.key || '').trim().toUpperCase());
  if (new Set(keys).size !== 4 || keys.some(k => !/^[A-D]$/.test(k))) return { error: '选项键不合法' };
  if (options.some((o: any) => !String(o?.text || '').trim())) return { error: '选项文本为空' };
  const answer = String(raw?.answer || '').trim().toUpperCase();
  if (!keys.includes(answer)) return { error: `答案 ${answer} 不在选项内` };
  const analysis = String(raw?.analysis || '').trim();
  if (analysis.length < 10) return { error: '解析过短' };
  const aiTags = (Array.isArray(raw?.tags) ? raw.tags : []).map((t: any) => String(t).trim()).filter(Boolean);
  const tags = [...new Set([domainName, ...aiTags])].slice(0, 4);
  return { content, options: options.map((o: any, i: number) => ({ key: keys[i], text: String(o.text).trim() })), answer, analysis, difficulty: Math.min(Math.max(Number(raw?.difficulty) || 3, 1), 5), tags };
}

/* ---------- 主流程 ---------- */
async function main() {
  const apiKey = process.env.AI_API_KEY || '';
  if (!apiKey) { console.error('✗ 未配置 AI_API_KEY（backend/.env）'); process.exit(1); }
  const ai = new AIClient({
    baseUrl: process.env.AI_BASE_URL || 'https://api.deepseek.com',
    apiKey,
    model: process.env.AI_MODEL || 'deepseek-chat',
  });

  const DB = process.env.DB_FILE || 'data/exam.sqlite';
  mkdirSync(dirname(DB), { recursive: true });
  const ds = new DataSource({ type: 'better-sqlite3' as const, database: DRY_RUN ? ':memory:' : DB, entities, synchronize: true });
  await ds.initialize();

  try {
    let bank: QuestionBank | null = null;
    let existingNorms = new Set<string>();
    if (!DRY_RUN) {
      const admin = await ds.getRepository(User).findOneBy({ username: 'admin' });
      if (!admin) { console.error('✗ 未找到 admin 账号，先运行 npm run seed'); process.exit(1); }
      bank = await ds.getRepository(QuestionBank).findOneBy({ name: BANK_NAME });
      if (!bank) {
        bank = await ds.getRepository(QuestionBank).save(ds.getRepository(QuestionBank).create({
          name: BANK_NAME, subject: '系统架构设计师',
          description: 'TASK-006 基线测评题库：AI 按知识地图（D1-D9）生成，逐题人工确认后进入正式卷',
          visibility: 'private', ownerId: admin.id, tags: JSON.stringify(['系统架构设计师', '综合知识', 'AI生成·待确认']),
        }));
        console.log(`+ 已创建题库「${BANK_NAME}」(id=${bank.id})`);
      } else {
        console.log(`· 复用已有题库「${BANK_NAME}」(id=${bank.id})`);
      }
      const prev = await ds.getRepository(Question).find({ where: { bankId: bank.id } });
      existingNorms = new Set(prev.map(q => norm(q.content)));
      if (prev.length) console.log(`· 库内已有 ${prev.length} 题（本次跳过重复题干）`);
    }

    const qRepo = ds.getRepository(Question);
    const report: { code: string; name: string; kept: number; discarded: number; duplicates: number }[] = [];
    let total = 0;

    for (const d of DOMAINS.filter(x => !ONLY_DOMAINS.length || ONLY_DOMAINS.includes(x.code))) {
      const kept: DraftQ[] = [];
      let discarded = 0, duplicates = 0;
      const seen = new Set([...existingNorms]);

      for (let attempt = 1; attempt <= 3 && kept.length < PER_DOMAIN; attempt++) {
        const need = PER_DOMAIN - kept.length;
        const avoidText = attempt > 1 && seen.size ? `不要与以下已有题干重复（截选）：\n${[...seen].slice(-30).map(s => `- ${s.slice(0, 60)}`).join('\n')}\n` : '';
        const prompt = [
          `你是系统架构设计师考试（软考高级）的资深出题专家。请为上午综合知识科目出一批单项选择题。`,
          `【知识域】${d.name}`,
          `【需覆盖的二级主题】${d.topics.join('、')}`,
          `【数量】${need} 道，尽量均匀覆盖上述主题。`,
          avoidText,          `出题要求：`,
          `- 难度贴近真题中等水平：概念辨析、场景选型、特征判断，不出复杂计算题`,
          `- 每题恰好 4 个选项（A-D），只有一个正确答案；题干严谨无歧义，干扰项有迷惑性但明确错误`,
          `- answer 为单个字母；analysis 说明正确项理由及主要干扰项为何错`,
          `- tags 的第一个元素为该题所属二级主题名称`,
          ``,
          `返回严格 JSON：{"questions":[{"content":"题干","options":[{"key":"A","text":"..."},{"key":"B","text":"..."},{"key":"C","text":"..."},{"key":"D","text":"..."}],"answer":"A","analysis":"解析","difficulty":3,"tags":["二级主题"]}]}`,
        ].filter(Boolean).join('\n');

        let data: any;
        try {
          data = await ai.chatJSON(
            [{ role: 'system', content: '你是严谨的出题专家，只输出 JSON。' }, { role: 'user', content: prompt }],
            { temperature: 0.8, maxTokens: 8192 },
          );
        } catch (e: any) {
          console.error(`  [${d.code} ${d.name}] 第 ${attempt} 次调用失败：${String(e.message || e).slice(0, 160)}`);
          continue;
        }
        const items = Array.isArray(data?.questions) ? data.questions : [];
        let ok = 0;
        for (const raw of items) {
          const v = validate(raw, d.name, seen);
          if ('error' in v) { discarded++; if (v.error === '题干重复') duplicates++; continue; }
          seen.add(norm(v.content));
          kept.push(v);
          ok++;
        }
        console.log(`  [${d.code} ${d.name}] 第 ${attempt} 轮：返回 ${items.length}，有效新增 ${ok}，累计 ${kept.length}/${PER_DOMAIN}`);
        if (!items.length) break;
      }

      if (!DRY_RUN && bank && kept.length) {
        await ds.transaction(async manager => {
          for (const q of kept) {
            await manager.getRepository(Question).save(manager.getRepository(Question).create({
              bankId: bank!.id, type: 'single', content: q.content,
              optionsJson: JSON.stringify(q.options), answer: q.answer, analysis: q.analysis,
              difficulty: q.difficulty, tags: JSON.stringify(q.tags),
              source: 'ai', aiGenerated: 1, // verifiedAt 留空：待人工确认
            }));
          }
        });
        bank.questionCount = await qRepo.countBy({ bankId: bank.id });
        await ds.getRepository(QuestionBank).save(bank);
      }
      total += kept.length;
      report.push({ code: d.code, name: d.name, kept: kept.length, discarded, duplicates });
      if (DRY_RUN && kept.length) {
        const s = kept[0];
        console.log(`  样题[${d.code}]：${s.content}\n    ${s.options.map(o => `${o.key}. ${o.text}`).join('  ')}\n    答案：${s.answer}  难度：${s.difficulty}  tags：${s.tags.join('/')}\n    解析：${s.analysis.slice(0, 120)}`);
      }
      if (kept.length < PER_DOMAIN) console.warn(`  ⚠ [${d.code} ${d.name}] 仅得 ${kept.length}/${PER_DOMAIN} 题`);
    }

    console.log('\n===== 生成汇总 =====');
    for (const r of report) console.log(`${r.code} ${r.name}：入库 ${r.kept}，丢弃 ${r.discarded}（含重复 ${r.duplicates}）`);
    console.log(`共生成 ${total} 题。${DRY_RUN ? '（dry-run，未写库）' : `题库「${BANK_NAME}」待人工确认后进入正式卷。`}`);
  } finally {
    await ds.destroy();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
