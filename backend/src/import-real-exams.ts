/**
 * TASK-020：历年真题入库（系统架构设计师·综合知识）
 *
 * 用途：将已下载的清洗版 Markdown 真题解析为结构化题目，按"一套一题库"建库并以
 *   source='real-exam' 入库；导入一律不写 verifiedAt，真题默认"未核实"，受真题闸门约束
 *   （common.isExamPoolEligible），练习可用、正式组卷/押题不可用。
 *
 * 复用脚本模式与 generate-baseline.ts / migrate-assets.ts 一致：直接用 TypeORM 写库，
 * 不依赖运行中的后端；建库/入库按名称+题干去重，可重复执行。
 *
 * 用法（在 backend/ 下执行）：
 *   npx ts-node src/import-real-exams.ts
 *
 * 源文件（gitignored：backend/data/）：
 *   data/real-exams-source/2024下半年-综合知识.md
 *   data/real-exams-source/2025上半年-综合知识.md
 *   data/real-exams-source/2025下半年-综合知识.md
 *   （2024上半年 不在此次入库范围，用户后续用导入弹窗自行处理）
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { mkdirSync, readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { entities, User, QuestionBank, Question } from './entities';
import { REAL_EXAM_SOURCE } from './common';

/* ---------- 环境 ---------- */
function loadEnv(file = '.env') {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv();

const DB = process.env.DB_FILE || 'data/exam.sqlite';
mkdirSync(dirname(DB), { recursive: true });
const SOURCE_DIR = 'data/real-exams-source';

/* ---------- 元数据 ---------- */
interface SetSpec {
  file: string;
  bankName: string;
  year: '2023' | '2024' | '2025' | '2026';
  term: 'h1' | 'h2';
  termLabel: string;
  questionTags: string[];
  subject?: string;
}

const SETS: SetSpec[] = [
  {
    file: '2023下半年-综合知识.md',
    bankName: '系统架构设计师·2023下半年·综合知识',
    year: '2023', term: 'h2', termLabel: '下半年',
    questionTags: ['系统架构设计师', '综合知识', '真题', '2023下半年'],
  },
  {
    file: '2024下半年-综合知识.md',
    bankName: '系统架构设计师·2024下半年·综合知识 (回忆版·待核实)',
    year: '2024', term: 'h2', termLabel: '下半年',
    questionTags: ['系统架构设计师', '综合知识', '真题', '2024下半年'],
  },
  {
    file: '2025上半年-综合知识.md',
    bankName: '系统架构设计师·2025上半年·综合知识 (回忆版·待核实)',
    year: '2025', term: 'h1', termLabel: '上半年',
    questionTags: ['系统架构设计师', '综合知识', '真题', '2025上半年'],
  },
  {
    file: '2025下半年-综合知识.md',
    bankName: '系统架构设计师·2025下半年·综合知识 (回忆版·待核实)',
    year: '2025', term: 'h2', termLabel: '下半年',
    questionTags: ['系统架构设计师', '综合知识', '真题', '2025下半年'],
  },
];

// 智创中心FDE评测卷：官方含答案版doc转md，subject覆盖，描述与标签走FDE口径（非回忆版）
const SETS_FDE: SetSpec[] = [
  {
    file: '2026上半年-智创中心FDE评测.md',
    bankName: '智创中心2026·伴随式研发人员评测·FDE笔试',
    year: '2026', term: 'h1', termLabel: '上半年',
    questionTags: ['智创中心', 'FDE', '伴随式研发', '评测笔试', '2026'],
    subject: '智创中心·伴随式研发评测',
  },
];

const BANK_DESC = (s: SetSpec) =>
  SETS_FDE.includes(s)
    ? `官方含答案版（V2.0-1021）doc转md入库：判断10题（编码A=√/B=×）+单选10题，答案与简析为官方口径。简答/案例2道主观题不入库、人工留档。`
    : `TASK-020 真题入库。来源：GitHub YoungHong1992/ruankao-senior-architecture-designer 清洗版（回忆版）。官方不公布标准答案，答案需人工核实后方可进正式卷/押题。`;

const BANK_TAGS = (s: SetSpec) => (SETS_FDE.includes(s) ? s.questionTags : [...s.questionTags, '回忆版·待核实']);

/* ---------- 解析 ---------- */
interface RawQuestion {
  number: number;
  content: string;
  options: { key: string; text: string }[];
  answer: string;
  analysis: string;
}

/**
 * 解析清洗版 Markdown。
 * 支持两种共享题干格式：
 *  1) `## 第N-M题` + `### 第N题` ... `### 第M题`（2025上下）
 *  2) `## 第N题` 主题干 + `## 第N+1题` ... 仅有"第X题选项："（2024下，跟随题）
 * 共享题干组下每个子题的 content = 共享段 + "【第K空】" 或 "【第K题选项，与上题共用题干】" 标记。
 */
function parseMD(md: string): RawQuestion[] {
  const noFM = md.replace(/^---\n[\s\S]*?\n---\n/, '');
  const parts = noFM.split(/^## 第/m).slice(1);
  const sections = parts.map(s => {
    const nl = s.indexOf('\n');
    return { header: s.slice(0, nl).trim(), body: s.slice(nl + 1) };
  });

  const out: RawQuestion[] = [];
  let lastRealStem = ''; // 给 2024下"仅选项"跟随题借用

  for (const sec of sections) {
    const rangeM = sec.header.match(/^(\d+)-(\d+)题/);
    const singleM = sec.header.match(/^(\d+)题/);
    const subParts = sec.body.split(/^### 第/m).slice(1);
    const hasSubs = rangeM && subParts.length > 0;

    if (hasSubs) {
      // 2025 风格：共享段 + 子节
      const sharedStem = sec.body.split(/^### 第/m)[0].trim();
      for (const sp of subParts) {
        const snl = sp.indexOf('\n');
        const sub = { header: sp.slice(0, snl).trim(), body: sp.slice(snl + 1) };
        const m = sub.header.match(/^(\d+)题/);
        if (!m) continue;
        const num = +m[1];
        const q = parseSubBody(sub.body, sharedStem, num, true);
        out.push(q);
        if (q.content && !q.content.startsWith('【第')) lastRealStem = q.content; // 安全网
      }
      continue;
    }

    if (!singleM) continue;
    const num = +singleM[1];

    // 判断 2024下"仅选项"格式：以"第N题选项："开头的体
    const trimmed = sec.body.replace(/^\s+/, '');
    if (/^第\d+题选项：\s*\n/.test(trimmed) || /^第\d+题选项：\s*$/.test(trimmed.trim())) {
      if (lastRealStem) {
        const q = parseSubBody(sec.body, lastRealStem, num, false, true);
        out.push(q);
      } else {
        console.warn(`  ! 第${num}题疑似"仅选项"格式但找不到上一题题干，已跳过`);
      }
      continue;
    }

    // 普通单题
    const q = parseSubBody(sec.body, '', num, false, false);
    out.push(q);
    if (q.content) lastRealStem = q.content;
  }

  return out;
}

const STEM_STOP = /^- \*\*[A-F]\.\*\*|^\*\*正确答案|^\*\*解析|^\u7b2c\d+\u9898\u9009\u9879\uff1a/; // - **A.** / **正确答案 / **解析 / 第N题选项：
const OPT_RE = /^- \*\*([A-Z])\.\*\*\s*(.*)/; // 单选/多选/判断外选项：A-Z 单字母
const OPT_LABEL_RE = /^\u7b2c\d+\u9898\u9009\u9879\uff1a\s*$/; // 第N题选项：
const ANSWER_RE = /\*\*\u6b63\u786e\u7b54\u6848[：:]\s*([A-Z])/; // 正确答案：X
const ANALYSIS_RE = /^\*\*\u89e3\u6790[：:]/;

function parseSubBody(
  body: string,
  sharedStem: string,
  num: number,
  isRangeSubq: boolean,
  isOptionsOnly: boolean = false,
): RawQuestion {
  const lines = body.split('\n');
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;

  let content = '';
  let detectedOptsOnly = isOptionsOnly;

  // 检测 "第N题选项："
  if (i < lines.length && /^第\d+题选项：\s*$/.test(lines[i].trim())) {
    detectedOptsOnly = true;
    i++;
  }

  if (detectedOptsOnly && sharedStem) {
    content = sharedStem + `\n\n【第${num}题选项，与上题共用题干】`;
  } else {
    const stemLines: string[] = [];
    while (i < lines.length) {
      const line = lines[i];
      if (STEM_STOP.test(line.trim())) break;
      stemLines.push(line);
      i++;
    }
    const subStem = stemLines.join('\n').trim();
    if (isRangeSubq) {
      content = sharedStem
        ? sharedStem + (subStem ? `\n\n【第${num}空】\n${subStem}` : `\n\n【第${num}空】`)
        : subStem;
    } else {
      content = subStem;
    }
  }

  // 选项：跳过"第N题选项："标记行和空行（2024下"主题干+选项标记"格式兼容）
  const options: { key: string; text: string }[] = [];
  while (i < lines.length) {
    const ln = lines[i].trim();
    if (ln === '' || OPT_LABEL_RE.test(ln)) { i++; continue; }
    const m = lines[i].match(OPT_RE);
    if (m) { options.push({ key: m[1], text: m[2].trim() }); i++; }
    else break;
  }

  // 答案：跳过空行
  let answer = '';
  while (i < lines.length && !/正确答案/.test(lines[i])) i++;
  if (i < lines.length) {
    const m = lines[i].match(ANSWER_RE);
    if (m) answer = m[1];
    i++;
  }

  // 解析（题目级 或 组级：在最后一个子题之后）
  let analysis = '';
  while (i < lines.length && !ANALYSIS_RE.test(lines[i].trim())) i++;
  if (i < lines.length) {
    i++;
    const a: string[] = [];
    while (i < lines.length) { a.push(lines[i]); i++; }
    analysis = a.join('\n').trim();
  }

  return { number: num, content, options, answer, analysis };
}

/* ---------- 主流程 ---------- */
async function main() {
  const ds = new DataSource({
    type: 'better-sqlite3' as const,
    database: DB,
    entities,
    synchronize: true,
  });
  await ds.initialize();

  const admin = await ds.getRepository(User).findOneBy({ username: 'admin' });
  if (!admin) { console.error('✗ 未找到 admin 账号，请先 npm run seed'); process.exit(1); }

  let totalImported = 0, totalSkipped = 0, totalInvalid = 0;

  for (const set of [...SETS, ...SETS_FDE]) {
    const mdPath = join(SOURCE_DIR, set.file);
    console.log(`\n===== ${set.bankName} =====`);
    if (!existsSync(mdPath)) {
      console.error(`✗ 缺失源文件: ${mdPath}（已跳过）`);
      continue;
    }
    const md = readFileSync(mdPath, 'utf8');
    const questions = parseMD(md);
    console.log(`解析得到 ${questions.length} 题（源文件 ${Buffer.byteLength(md)} 字节）`);

    // 建库 / 复用
    let bank = await ds.getRepository(QuestionBank).findOneBy({ name: set.bankName });
    if (!bank) {
      bank = await ds.getRepository(QuestionBank).save(ds.getRepository(QuestionBank).create({
        name: set.bankName,
        subject: set.subject || '系统架构设计师',
        description: BANK_DESC(set),
        visibility: 'private', // 私有：仅个人备考使用，不共享/不发布
        ownerId: admin.id,
        tags: JSON.stringify(BANK_TAGS(set)),
      }));
      console.log(`+ 创建题库 (id=${bank.id})`);
    } else {
      console.log(`· 复用已有题库 (id=${bank.id})`);
    }

    // 去重：按内容（题目已存在的跳过）
    const existing = await ds.getRepository(Question).find({ where: { bankId: bank.id } });
    const seenContent = new Set(existing.map(q => q.content));
    console.log(`· 题库已有 ${existing.length} 题，本次将跳过重复题干`);

    let imported = 0, skipped = 0, invalid = 0;
    for (const q of questions) {
      if (!q.content) { invalid++; console.warn(`  ! 第${q.number}题 丢弃：题干为空`); continue; }
      if (q.options.length < 2) { invalid++; console.warn(`  ! 第${q.number}题 丢弃：仅 ${q.options.length} 个选项（题干：${q.content.slice(0, 60)}...）`); continue; }
      if (!q.answer) { invalid++; console.warn(`  ! 第${q.number}题 丢弃：缺答案（题干：${q.content.slice(0, 60)}...）`); continue; }
      if (seenContent.has(q.content)) { skipped++; continue; }
      await ds.getRepository(Question).save(ds.getRepository(Question).create({
        bankId: bank.id,
        type: 'single',
        content: q.content,
        optionsJson: JSON.stringify(q.options),
        answer: q.answer,
        analysis: q.analysis,
        difficulty: 3,
        tags: JSON.stringify(set.questionTags),
        source: REAL_EXAM_SOURCE, // 真题闸门：未核实 → 不进正式组卷/押题
        aiGenerated: 0,
        // verifiedAt 留空：默认"待核实"
      }));
      seenContent.add(q.content);
      imported++;
    }

    bank.questionCount = await ds.getRepository(Question).countBy({ bankId: bank.id });
    await ds.getRepository(QuestionBank).save(bank);

    console.log(`✓ 新增 ${imported}，跳过(已存在) ${skipped}，丢弃(无效) ${invalid}`);
    console.log(`  题库现共 ${bank.questionCount} 题（其中真题·待核实 ${await ds.getRepository(Question).countBy({ bankId: bank.id, source: REAL_EXAM_SOURCE, verifiedAt: null })}）`);

    totalImported += imported; totalSkipped += skipped; totalInvalid += invalid;
  }

  console.log('\n===== 总计 =====');
  console.log(`新增 ${totalImported}，跳过(已存在) ${totalSkipped}，丢弃(无效) ${totalInvalid}`);

  await ds.destroy();
}

main().catch(e => { console.error(e); process.exit(1); });
