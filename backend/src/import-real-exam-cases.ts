/**
 * TASK-020 扩展：历年真题入库（系统架构设计师·案例分析）
 *
 * 用途：将已下载的清洗版 Markdown 案例真题解析为结构化案例题，按“一试题一案例题”入库；
 *   source='real-exam'、verifiedAt 留空（未核实），受案例准入闸门约束（common.isCaseExamPoolEligible）；
 *   练习可用、正式训练池需人工核实后方可准入。
 *
 * 复用脚本模式与 import-real-exams.ts / migrate-assets.ts 一致：直接用 TypeORM 写库，
 * 不依赖运行中的后端；按标题去重，可重复执行。
 *
 * 用法（在 backend/ 下执行）：
 *   npx ts-node src/import-real-exam-cases.ts
 *
 * 源文件（gitignored：backend/data/real-exams-source/case/）：
 *   2020h2.md ... 2025h2.md（下半年，每年一份，每份 5 道试题）
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { mkdirSync, readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { entities, User, CaseQuestion } from './entities';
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
const SOURCE_DIR = 'data/real-exams-source/case';

/* ---------- 元数据 ---------- */
interface SetSpec { file: string; year: number; yearLabel: string; }

const SETS: SetSpec[] = [2020, 2021, 2022, 2023, 2024, 2025].map(year => ({
  file: `${year}h2.md`,
  year,
  yearLabel: `${year}下半年`,
}));

const BANK_TAG = (s: SetSpec) => ['系统架构设计师', '案例分析', '真题', s.yearLabel, '回忆版·待核实'];

/* ---------- 解析 ---------- */
const CN_NUM: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

interface CaseSubQ { index: number; question: string; maxScore: number; referencePoints: string[]; }
interface ParsedCase { order: number; yearLabel: string; subtitle: string; background: string; subs: CaseSubQ[]; }

/** 子问题标题：`#### 问题1（13分）` / `### 问题 1（14 分）`；分数可缺省 */
const SUBQ_RE = /^问题\s*(\d+)\s*(?:[（(]\s*(\d+)\s*分\s*[)）])?/;
/** 答案块标题：`#### 问题1` 或 `【问题1】` */
const ANS_RE = /^(?:####\s*)?问题\s*(\d+)/;
const ANS_BRACKET_RE = /^【问题\s*(\d+)】\s*(.*)$/;

function stripFm(md: string): string {
  return md.replace(/^\uFEFF/, '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
}

/** 把答案文本切成参考得分点：逐行，剔除空行、分割线与 markdown 表格分隔行 */
function toPoints(text: string): string[] {
  const pts = text.split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && !/^\|[\s:|-]+\|$/.test(l) && l !== '---');
  return pts.length ? pts : (text.trim() ? [text.trim()] : []);
}

/** 解析单个 `###` 节区：返回 [header, content] */
function splitH3(body: string): { intro: string; sections: Array<{ header: string; content: string }> } {
  const parts = body.split(/\r?\n### /);
  const intro = parts[0] || '';
  const sections = parts.slice(1).map(p => {
    const nl = p.indexOf('\n');
    return nl === -1 ? { header: p.trim(), content: '' } : { header: p.slice(0, nl).trim(), content: p.slice(nl + 1) };
  });
  return { intro, sections };
}

/**
 * 变体三（2022/2023）：`#### 参考答案` 内嵌于子问题节区。
 * 返回 { qText, aText }，并剥离 2023 的 `【问题N】` 标记（保留同行剩余文本）。
 */
function splitEmbeddedAnswer(content: string): { qText: string; aText: string } {
  const idx = content.search(/\r?\n####\s*参考答案/);
  if (idx === -1) return { qText: content.trim(), aText: '' };
  const qText = content.slice(0, idx).trim();
  const aText = content.slice(idx)
    .replace(/^\r?\n####\s*参考答案[^\n]*\r?\n?/, '')
    .trim()
    .replace(/^【问题\s*\d+】\s*/, '');
  return { qText, aText };
}

/** 从 `### 问题` 容器中切出 `#### 问题N（X分）` 子问题 */
function parseSubFromContainer(content: string): CaseSubQ[] {
  const parts = content.split(/\r?\n#### /);
  const out: CaseSubQ[] = [];
  for (const p of parts.slice(1)) {
    const nl = p.indexOf('\n');
    const header = (nl === -1 ? p : p.slice(0, nl)).trim();
    const bodyText = nl === -1 ? '' : p.slice(nl + 1);
    const m = header.match(SUBQ_RE);
    if (!m) continue;
    const { qText, aText } = splitEmbeddedAnswer(bodyText);
    out.push({ index: +m[1], question: qText, maxScore: m[2] ? +m[2] : 0, referencePoints: aText ? toPoints(aText) : [] });
  }
  return out;
}

/** 解析答案区：`#### 问题N` 或 `【问题N】`，返回 index → 原文 */
function parseAnswers(content: string): Map<number, string> {
  const chunks = new Map<number, string[]>();
  let cur: number | null = null;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    const bm = line.match(ANS_BRACKET_RE);
    if (bm) { cur = +bm[1]; chunks.set(cur, bm[2] ? [bm[2]] : []); continue; }
    if (/^####\s*/.test(line)) {
      const hm = line.replace(/^####\s*/, '').match(ANS_RE);
      if (hm) { cur = +hm[1]; chunks.set(cur, []); continue; }
    }
    if (cur !== null) chunks.get(cur)!.push(raw);
  }
  const map = new Map<number, string>();
  for (const [k, v] of chunks) map.set(k, v.join('\n').trim());
  return map;
}

function parseCaseFile(md: string, yearLabel: string): ParsedCase[] {
  const noFm = stripFm(md);
  const blocks = noFm.split(/\r?\n## 试题/).slice(1);
  const out: ParsedCase[] = [];
  for (const block of blocks) {
    const nl = block.indexOf('\n');
    const header = (nl === -1 ? block : block.slice(0, nl)).trim();
    const body = nl === -1 ? '' : block.slice(nl + 1);

    const om = header.match(/^([一二三四五六七八九十])/);
    if (!om) continue;
    const order = CN_NUM[om[1]];
    // 主题：`: 面向质量属性的软件架构设计` 或题目自带的说明文字
    const subtitle = (header.match(/[:：]\s*([^（(]+)/)?.[1] || '').trim();

    const { intro, sections } = splitH3(body);
    let background = intro.trim();
    const subs: CaseSubQ[] = [];
    let ansText = '';

    for (const sec of sections) {
      const h = sec.header;
      if (/^说明/.test(h)) { background = [background, sec.content.trim()].filter(Boolean).join('\n\n'); continue; }
      if (/^参考答案/.test(h)) { ansText = sec.content; continue; }
      if (/^解析/.test(h)) { ansText += '\n' + sec.content; continue; }
      if (/^问题\s*$/.test(h) || /^问题[（(]/.test(h)) { subs.push(...parseSubFromContainer(sec.content)); continue; }
      const single = h.match(SUBQ_RE);
      if (single) {
        // 变体二（2024）：`### 问题 N（X分）` 独立成节；变体三（2022/2023）：节内可能内嵌 `#### 参考答案`
        const { qText, aText } = splitEmbeddedAnswer(sec.content);
        subs.push({ index: +single[1], question: qText, maxScore: single[2] ? +single[2] : 0, referencePoints: aText ? toPoints(aText) : [] });
        continue;
      }
      // 未识别的三级标题（如“版本 A”）并入上一子问题正文，避免丢失
      if (subs.length) subs[subs.length - 1].question += `\n\n### ${h}\n${sec.content.trim()}`;
    }

    // 回填参考要点
    if (ansText) {
      const ansMap = parseAnswers(ansText);
      for (const sq of subs) {
        const t = ansMap.get(sq.index);
        if (t) sq.referencePoints = toPoints(t);
      }
    }

    subs.sort((a, b) => a.index - b.index);
    out.push({ order, yearLabel, subtitle, background, subs });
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
      const cases = parseCaseFile(readFileSync(mdPath, 'utf8'), set.yearLabel);
      console.log(`\n===== ${set.yearLabel}（${cases.length} 道试题）=====`);
      for (const c of cases) {
        const title = `${c.yearLabel} · 试题${c.order}${c.subtitle ? '：' + c.subtitle : ''}`;
        const noAns = c.subs.filter(s => !s.referencePoints.length).map(s => s.index);
        console.log(`  ${title}`);
        console.log(`    背景 ${c.background.length} 字；子问 ${c.subs.length}：${c.subs.map(s => `${s.index}(${s.maxScore}分,${s.referencePoints.length}点)`).join(' ')}${noAns.length ? ' ⚠无答案:' + noAns.join(',') : ''}`);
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
    console.log(`\n===== ${set.yearLabel} 案例分析 =====`);
    if (!existsSync(mdPath)) { console.error(`✗ 缺失源文件: ${mdPath}（已跳过）`); continue; }
    const md = readFileSync(mdPath, 'utf8');
    const cases = parseCaseFile(md, set.yearLabel);
    console.log(`解析得到 ${cases.length} 道试题（源文件 ${Buffer.byteLength(md)} 字节）`);

    let imported = 0, skipped = 0, invalid = 0;
    for (const c of cases) {
      const title = `${c.yearLabel} · 试题${c.order}${c.subtitle ? '：' + c.subtitle : ''}`;
      if (!c.subs.length) { invalid++; console.warn(`  ! ${title} 丢弃：未解析出子问题`); continue; }
      const existing = await ds.getRepository(CaseQuestion).findOneBy({ title, subject: '系统架构设计师' });
      if (existing) { skipped++; continue; }
      await ds.getRepository(CaseQuestion).save(ds.getRepository(CaseQuestion).create({
        title,
        background: c.background || '（原题无说明文字）',
        subject: '系统架构设计师',
        knowledgeDomain: '',
        subType: '',
        subQuestionsJson: JSON.stringify(c.subs),
        totalTimeMinutes: 60,
        difficulty: 3,
        tags: JSON.stringify(BANK_TAG(set)),
        source: REAL_EXAM_SOURCE, // 真题闸门：未核实 → 不进正式训练池
        aiGenerated: 0,
        verifiedAt: null, // 默认待核实
        ownerId: admin.id,
      }));
      imported++;
      const pts = c.subs.reduce((n, s) => n + (s.referencePoints.length ? 1 : 0), 0);
      console.log(`  + ${title}（${c.subs.length} 子问，${pts} 有答案）`);
    }
    console.log(`✓ 新增 ${imported}，跳过(已存在) ${skipped}，丢弃(无效) ${invalid}`);
    totalImported += imported; totalSkipped += skipped; totalInvalid += invalid;
  }

  console.log('\n===== 总计 =====');
  console.log(`新增 ${totalImported}，跳过(已存在) ${totalSkipped}，丢弃(无效) ${totalInvalid}`);
  const total = await ds.getRepository(CaseQuestion).countBy({ subject: '系统架构设计师', source: REAL_EXAM_SOURCE });
  console.log(`案例题库现有真题·待核实 ${total} 道`);

  await ds.destroy();
}

main().catch(e => { console.error(e); process.exit(1); });
