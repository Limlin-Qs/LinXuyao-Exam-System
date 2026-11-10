/**
 * TASK-013 扩展：历年真题入库（系统架构设计师·论文）
 *
 * 用途：将已下载的清洗版 Markdown 论文真题解析为结构化论文题，按“一论题一题”入库；
 *   同年场次的多个论题共享 setKey（用于“四选一”套题分组）；source='real-exam'、verifiedAt 留空
 *   （未核实），受论文准入闸门约束（common.isCaseExamPoolEligible）。
 *
 * 复用脚本模式与 import-real-exams.ts / import-real-exam-cases.ts 一致：直接用 TypeORM 写库，
 * 不依赖运行中的后端；按（标题, setKey）去重，可重复执行。
 *
 * 用法（在 backend/ 下执行）：
 *   npx ts-node src/import-real-exam-essays.ts
 *
 * 源文件（gitignored：backend/data/real-exams-source/essay/）：
 *   2020h2.md ... 2025h2.md（下半年，每年一份，每份 4 个论题）
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { mkdirSync, readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { entities, User, EssayQuestion } from './entities';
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
const SOURCE_DIR = 'data/real-exams-source/essay';

/* ---------- 元数据 ---------- */
interface SetSpec { file: string; year: number; yearLabel: string; setKey: string; }

const SETS: SetSpec[] = [2020, 2021, 2022, 2023, 2024, 2025].map(year => ({
  file: `${year}h2.md`,
  year,
  yearLabel: `${year}下半年`,
  setKey: `${year}-h2`,
}));

const ESSAY_TAGS = (s: SetSpec) => ['系统架构设计师', '论文', '真题', s.yearLabel, '回忆版·待核实'];

/* ---------- 解析 ---------- */
const CN_NUM: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

interface OutlineItem { label: string; content: string; }
interface ParsedEssay { order: number; title: string; background: string; requirements: string[]; outline: OutlineItem[]; }

function stripFm(md: string): string {
  return md.replace(/^\uFEFF/, '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
}

/** 解析有序列表（1. 2. 3.），支持跨行续写 */
function parseNumberedList(content: string): string[] {
  const items: string[] = [];
  let idx = -1;
  for (const raw of content.split(/\r?\n/)) {
    const m = raw.match(/^\s*\d+\.\s+(.*)$/);
    if (m) { items.push(m[1].trim()); idx = items.length - 1; }
    else if (idx >= 0 && raw.trim()) items[idx] += '\n' + raw.trim();
  }
  return items;
}

/** 解析参考提纲：优先 `#### 对应要求N`；否则按有序列表切分 */
function parseOutline(content: string): OutlineItem[] {
  const parts = content.split(/\r?\n#### /);
  if (parts.length > 1) {
    return parts.slice(1).map(p => {
      const nl = p.indexOf('\n');
      return {
        label: (nl === -1 ? p : p.slice(0, nl)).trim(),
        content: (nl === -1 ? '' : p.slice(nl + 1)).trim(),
      };
    });
  }
  return parseNumberedList(content).map((t, i) => ({ label: `提纲${i + 1}`, content: t }));
}

function parseEssayFile(md: string, set: SetSpec): ParsedEssay[] {
  const noFm = stripFm(md);
  const blocks = noFm.split(/\r?\n## 试题/).slice(1);
  const out: ParsedEssay[] = [];
  for (const block of blocks) {
    const nl = block.indexOf('\n');
    const header = (nl === -1 ? block : block.slice(0, nl)).trim();
    const body = nl === -1 ? '' : block.slice(nl + 1);

    const om = header.match(/^([一二三四五六七八九十])/);
    if (!om) continue;
    const order = CN_NUM[om[1]];
    const title = (header.match(/^[一二三四五六七八九十]\s*[:：]\s*(.+)$/)?.[1] || header).trim();

    // 拆三级节区
    const secs = body.split(/\r?\n### /);
    const intro = (secs[0] || '').trim();
    let requirements: string[] = [];
    let outline: OutlineItem[] = [];
    for (const p of secs.slice(1)) {
      const nl2 = p.indexOf('\n');
      const h = (nl2 === -1 ? p : p.slice(0, nl2)).trim();
      const c = nl2 === -1 ? '' : p.slice(nl2 + 1);
      if (/^写作要求/.test(h)) requirements = parseNumberedList(c);
      else if (/^(参考提纲|备考提示)/.test(h)) outline = parseOutline(c);
    }

    out.push({ order, title, background: intro, requirements, outline });
  }
  return out;
}

/* ---------- 主流程 ---------- */
async function main() {
  const DRY = process.env.DRY === '1';

  if (DRY) {
    console.log('*** DRY RUN：仅解析，不写库 ***');
    for (const set of SETS) {
      const mdPath = join(SOURCE_DIR, set.file);
      if (!existsSync(mdPath)) { console.error(`✗ 缺失源文件: ${mdPath}`); continue; }
      const essays = parseEssayFile(readFileSync(mdPath, 'utf8'), set);
      console.log(`\n===== ${set.yearLabel}（${essays.length} 个论题）=====`);
      for (const e of essays) {
        console.log(`  试题${e.order}：${e.title}`);
        console.log(`    背景 ${e.background.length} 字；写作要求 ${e.requirements.length} 条；提纲 ${e.outline.length} 条 ${e.outline.map(o => o.label).join('/')}`);
      }
    }
    return;
  }

  const ds = new DataSource({ type: 'better-sqlite3' as const, database: DB, entities, synchronize: true });
  await ds.initialize();

  const admin = await ds.getRepository(User).findOneBy({ username: 'admin' });
  if (!admin) { console.error('✗ 未找到 admin 账号，请先 npm run seed'); process.exit(1); }

  let totalImported = 0, totalSkipped = 0, totalInvalid = 0;

  for (const set of SETS) {
    const mdPath = join(SOURCE_DIR, set.file);
    console.log(`\n===== ${set.yearLabel} 论文 =====`);
    if (!existsSync(mdPath)) { console.error(`✗ 缺失源文件: ${mdPath}（已跳过）`); continue; }
    const md = readFileSync(mdPath, 'utf8');
    const essays = parseEssayFile(md, set);
    console.log(`解析得到 ${essays.length} 个论题（源文件 ${Buffer.byteLength(md)} 字节）`);

    let imported = 0, skipped = 0, invalid = 0;
    for (const e of essays) {
      if (!e.title || !e.requirements.length) { invalid++; console.warn(`  ! 试题${e.order} 丢弃：缺标题或写作要求`); continue; }
      const existing = await ds.getRepository(EssayQuestion).findOneBy({ title: e.title, setKey: set.setKey });
      if (existing) { skipped++; continue; }
      await ds.getRepository(EssayQuestion).save(ds.getRepository(EssayQuestion).create({
        title: e.title,
        subject: '系统架构设计师',
        setKey: set.setKey,
        year: String(set.year),
        session: 'h2',
        orderIndex: e.order,
        background: e.background,
        requirementsJson: JSON.stringify(e.requirements),
        outlineJson: JSON.stringify(e.outline),
        maxScore: 75,
        totalTimeMinutes: 120,
        difficulty: 3,
        tags: JSON.stringify(ESSAY_TAGS(set)),
        source: REAL_EXAM_SOURCE, // 真题闸门：未核实 → 不进正式训练池
        aiGenerated: 0,
        verifiedAt: null,
        ownerId: admin.id,
      }));
      imported++;
      console.log(`  + 试题${e.order}：${e.title}（要求 ${e.requirements.length} 条，提纲 ${e.outline.length} 条）`);
    }
    console.log(`✓ 新增 ${imported}，跳过(已存在) ${skipped}，丢弃(无效) ${invalid}`);
    totalImported += imported; totalSkipped += skipped; totalInvalid += invalid;
  }

  console.log('\n===== 总计 =====');
  console.log(`新增 ${totalImported}，跳过(已存在) ${totalSkipped}，丢弃(无效) ${totalInvalid}`);
  const total = await ds.getRepository(EssayQuestion).countBy({ subject: '系统架构设计师', source: REAL_EXAM_SOURCE });
  console.log(`论文题库现有真题·待核实 ${total} 个论题`);

  await ds.destroy();
}

main().catch(e => { console.error(e); process.exit(1); });
