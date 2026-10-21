/**
 * 调优批次2/#11 审核门：存量数据迁移。
 *
 * 口径变化：isExamPoolEligible 收口为 verifiedAt-only（无免审——所有来源的题目
 * 一律人工过审后才进练习题池/正式组卷/押题）。为保证存量数据不被整体锁死：
 *   1. 补齐 questions 表 5 个新列（backend 以 synchronize 自动加列，此处兜底，幂等）；
 *   2. 回填：历史上“非 AI 生成且非真题”的存量题（旧口径下免审直入题池）视为
 *      已过审，verifiedAt 置为脚本执行时间；AI 生成题与真题（source=real-exam）
 *      保持待审——它们在旧口径下同样未入池，行为不变。
 *
 * 注意：本项目 TypeORM 未配置命名策略，SQLite 列名与实体属性同名（camelCase）；
 * 脚本启动时校验列名风格，异常命名直接报错退出，不做隐式转换。
 *
 * 用法（在 backend/ 下执行）：npx ts-node src/migrate-review-gate.ts
 * 可重复执行（列存在则跳过；回填只作用于 verifiedAt 仍为空的存量题）。
 */
import 'reflect-metadata';
import { existsSync, readFileSync } from 'fs';
import { DataSource } from 'typeorm';
import { entities } from './entities';

function loadEnv(file = '.env') {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv();

const DB = process.env.DB_FILE || 'data/exam.sqlite';

async function main() {
  const ds = new DataSource({ type: 'better-sqlite3' as const, database: DB, entities, synchronize: false });
  await ds.initialize();
  const runner = ds.createQueryRunner();
  const tableCols = (await runner.query(`PRAGMA table_info(questions)`) as any[]).map((c: any) => c.name);
  // 本项目 TypeORM 未配置命名策略，SQLite 列名与实体属性同名（camelCase）；异常命名直接报错，避免误迁移
  if (!tableCols.includes('verifiedAt')) throw new Error('questions 表缺少 verifiedAt 列，请先用新版后端启动一次（synchronize 自动加列）后重试');

  const columns: [string, string][] = [
    ['rejectedAt', 'DATETIME'],
    ['rejectReason', 'TEXT'],
    ['aiReviewFlag', 'VARCHAR(32)'],
    ['aiReviewReason', 'TEXT'],
    ['aiReviewAt', 'DATETIME'],
  ];
  let added = 0;
  for (const [name, type] of columns) {
    if (!tableCols.includes(name)) {
      await runner.query(`ALTER TABLE questions ADD COLUMN ${name} ${type}`);
      added++;
      console.log(`+ questions.${name}`);
    }
  }

  const now = new Date().toISOString();
  // 存量非 AI、非真题 → 视为已过审（旧口径下它们免审直入题池）；AI 题与真题保持待审
  const result = await runner.query(
    `UPDATE questions SET "verifiedAt" = ? WHERE "verifiedAt" IS NULL AND NOT ("aiGenerated" = 1 OR source = 'real-exam')`,
    [now],
  );
  const backfilled = result.changes ?? 0;

  // 仅供参考的状态统计
  const [stat] = await runner.query(
    `SELECT
       SUM(CASE WHEN "verifiedAt" IS NULL AND "rejectedAt" IS NULL THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN "rejectedAt" IS NOT NULL THEN 1 ELSE 0 END) AS rejected,
       SUM(CASE WHEN "verifiedAt" IS NOT NULL THEN 1 ELSE 0 END) AS approved
     FROM questions`,
  );
  console.log(`迁移完成：新增列 ${added} 个；回填已过审 ${backfilled} 题；当前待审核 ${stat.pending} / 已打回 ${stat.rejected} / 已过审 ${stat.approved}`);
  await ds.destroy();
}

main().catch(e => { console.error('迁移失败：', e?.message || e); process.exit(1); });
