// TASK-015 学习数据备份与校验
// 用法：
//   npm run backup                          # 备份当前库到 data/backups/（自动脱敏 AI Key）
//   npm run backup -- --check <file.sqlite> # 校验备份文件完整性/Key脱敏/数据量
// 说明：
//   - 使用 SQLite 在线备份 API，后端运行中也可安全备份
//   - 备份副本中 ai_configs.apiKey 一律置空；backend/.env 不属于备份范围
//   - 同时生成同名 .json 清单（时间、来源、各表行数、算法版本），便于抽查与比对
import 'reflect-metadata';
import Database from 'better-sqlite3';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';

const COUNT_TABLES = [
  'users', 'question_banks', 'questions', 'question_stats',
  'practice_sessions', 'practice_answers', 'wrong_questions', 'review_logs',
  'exams', 'exam_papers', 'exam_records', 'case_questions', 'case_records',
  'kb_documents', 'kb_chunks', 'kb_vectors', 'ai_configs',
] as const;

function openRo(file: string) {
  return new Database(file, { readonly: true });
}

function collectCounts(db: Database.Database) {
  const counts: Record<string, number> = {};
  for (const t of COUNT_TABLES) {
    try { counts[t] = (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as any).n; }
    catch { counts[t] = -1; } // 表不存在（旧版本库）
  }
  return counts;
}

function integrity(db: Database.Database): string {
  return (db.prepare('PRAGMA integrity_check').get() as any).integrity_check;
}

function redactKeys(file: string): number {
  const db = new Database(file);
  const info = db.prepare("UPDATE ai_configs SET apiKey = '' WHERE apiKey IS NOT NULL AND apiKey != ''").run();
  db.close();
  return info.changes;
}

function nonEmptyKeys(db: Database.Database): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM ai_configs WHERE apiKey IS NOT NULL AND apiKey != ''").get() as any).n;
}

function scanEnvKey(file: string): { skipped: boolean; found: boolean } {
  // 优先进程环境；否则尝试解析 backend/.env（脚本与后端同目录运行）
  let key = process.env.AI_API_KEY || '';
  if (!key) {
    try {
      const envText = readFileSync('.env', 'utf8');
      const m = envText.match(/^AI_API_KEY\s*=\s*(\S+)/m);
      if (m) key = m[1];
    } catch { /* 无 .env */ }
  }
  if (!key) return { skipped: true, found: false };
  const buf = readFileSync(file);
  return { skipped: false, found: buf.includes(Buffer.from(key, 'utf8')) };
}

function fmtStamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function doBackup() {
  const src = resolve(process.env.DB_FILE || 'data/exam.sqlite');
  if (!existsSync(src)) { console.error(`源数据库不存在: ${src}`); process.exit(1); }
  const dir = process.env.BACKUP_DIR || join(dirname(src), 'backups');
  mkdirSync(dir, { recursive: true });
  const dest = join(dir, `exam-backup-${fmtStamp()}.sqlite`);

  const db = openRo(src);
  const srcCounts = collectCounts(db);
  const srcKeys = nonEmptyKeys(db);
  db.close();

  await openRo(src).backup(dest); // SQLite 在线备份
  const redacted = redactKeys(dest);

  const vdb = openRo(dest);
  const result = integrity(vdb);
  const counts = collectCounts(vdb);
  const keysLeft = nonEmptyKeys(vdb);
  vdb.close();
  const envScan = scanEnvKey(dest);

  if (result !== 'ok') { console.error(`备份完整性检查失败: ${result}`); process.exit(1); }
  if (keysLeft !== 0 || envScan.found) { console.error(`备份仍包含明文 AI Key（表内 ${keysLeft} 个，env 扫描命中=${envScan.found}）`); process.exit(1); }

  const manifest = {
    file: dest, createdAt: new Date().toISOString(), sourceDb: src,
    integrity: result, aiKeyRedacted: true, redactedRows: redacted,
    envKeyScan: envScan.skipped ? '未设置 AI_API_KEY，跳过' : '未命中',
    counts, tool: 'backup.ts v1',
  };
  writeFileSync(dest.replace(/\.sqlite$/, '.json'), JSON.stringify(manifest, null, 2));

  console.log(`备份完成 ✅ ${dest}`);
  console.log(`  完整性: ${result} ｜ 表内 Key 脱敏: ${redacted} 行（源库含 ${srcKeys} 个）`);
  console.log(`  数据量: users=${counts.users} questions=${counts.questions} wrong=${counts.wrong_questions} review_logs=${counts.review_logs} exam_records=${counts.exam_records} kb_docs=${counts.kb_documents}`);
}

function doCheck(file: string) {
  if (!existsSync(file)) { console.error(`备份文件不存在: ${file}`); process.exit(1); }
  const db = openRo(file);
  const result = integrity(db);
  const counts = collectCounts(db);
  const keys = nonEmptyKeys(db);
  db.close();
  const envScan = scanEnvKey(file);
  const pass = result === 'ok' && keys === 0 && !envScan.found;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${file}`);
  console.log(`  完整性: ${result} ｜ 表内明文 Key: ${keys} ｜ env Key 扫描: ${envScan.skipped ? '跳过' : envScan.found ? '命中!' : '未命中'}`);
  console.log(`  数据量: ${JSON.stringify(counts)}`);
  process.exit(pass ? 0 : 1);
}

const args = process.argv.slice(2);
if (args[0] === '--check' && args[1]) doCheck(resolve(args[1]));
else doBackup().catch(e => { console.error(e); process.exit(1); });
