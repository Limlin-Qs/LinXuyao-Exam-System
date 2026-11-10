import 'reflect-metadata';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { DataSource } from 'typeorm';
import { CreateStudyPosts20261110140000 } from './migrations/20261110140000-CreateStudyPosts';

/** 本地 SQLite 结构升级入口；生产 PostgreSQL 数据源启用后复用同一迁移类 */
async function main() {
  const database = process.env.DB_FILE || 'data/exam.sqlite';
  mkdirSync(dirname(database), { recursive: true });
  const ds = new DataSource({
    type: 'better-sqlite3', database,
    migrations: [CreateStudyPosts20261110140000],
  });
  await ds.initialize();
  try {
    const migrations = await ds.runMigrations();
    console.log(migrations.length ? `已执行结构迁移：${migrations.map(m => m.name).join('、')}` : '数据库结构已是最新');
  } finally {
    await ds.destroy();
  }
}

main().catch(error => {
  console.error('结构迁移失败', error instanceof Error ? error.message : '未知错误');
  process.exit(1);
});
