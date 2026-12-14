import 'reflect-metadata';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { DataSource } from 'typeorm';
import { CreateStudyPosts20261110140000 } from './migrations/20261110140000-CreateStudyPosts';
import { AssignArchitectSpecialSubjects20261110150000 } from './migrations/20261110150000-AssignArchitectSpecialSubjects';
import { CreateStudyPlans20261127100000 } from './migrations/20261127100000-CreateStudyPlans';

/** 本地 SQLite 结构与归属升级入口 */
async function main() {
  const database = process.env.DB_FILE || 'data/exam.sqlite';
  mkdirSync(dirname(database), { recursive: true });
  const ds = new DataSource({
    type: 'better-sqlite3', database,
    migrations: [CreateStudyPosts20261110140000, AssignArchitectSpecialSubjects20261110150000, CreateStudyPlans20261127100000],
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
