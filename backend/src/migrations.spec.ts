import { DataSource } from 'typeorm';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { StudyPlan, StudyPost, StudyTask } from './entities';
import { CreateStudyPosts20261110140000 } from './migrations/20261110140000-CreateStudyPosts';
import { AssignArchitectSpecialSubjects20261110150000 } from './migrations/20261110150000-AssignArchitectSpecialSubjects';
import { CreateStudyPlans20261127100000 } from './migrations/20261127100000-CreateStudyPlans';

/** npm run migrate:schema 登记的全部迁移，按执行顺序（与 migrate-schema.ts 保持一致） */
const ALL_MIGRATIONS = [CreateStudyPosts20261110140000, AssignArchitectSpecialSubjects20261110150000, CreateStudyPlans20261127100000];

/** 迁移与实体约定的具名索引：synchronize 与迁移必须建出同一批，不能各建一套 */
const STUDY_INDEXES: Record<string, string[]> = {
  study_posts: ['IDX_study_posts_user_subject'],
  study_plans: ['IDX_study_plans_userId'],
  study_tasks: ['IDX_study_tasks_planId', 'IDX_study_tasks_userId', 'IDX_study_tasks_weekKey'],
};

/**
 * 迁移链路用文件库而不是 :memory:：:memory: 下每个连接都是独立的库，
 * 无法模拟「synchronize 先建表、迁移后执行」这种真实开发库的时序。
 */
describe('结构迁移链路（npm run migrate:schema）', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'exam-migrations-'));
    file = join(dir, 'exam.sqlite');
  });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  async function indexNames(ds: DataSource, table: string): Promise<string[]> {
    const rows: { name: string }[] = await ds.query(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND name NOT LIKE 'sqlite_autoindex%'", [table]);
    return rows.map(r => r.name).sort();
  }

  /** 每个具名索引恰好一个；学习计划两表上除具名索引外没有多余的自动命名索引 */
  async function expectIndexesAligned(ds: DataSource) {
    for (const [table, names] of Object.entries(STUDY_INDEXES)) {
      const actual = await indexNames(ds, table);
      for (const name of names) expect(actual.filter(n => n === name)).toHaveLength(1);
    }
    expect(await indexNames(ds, 'study_plans')).toEqual(STUDY_INDEXES.study_plans);
    expect(await indexNames(ds, 'study_tasks')).toEqual([...STUDY_INDEXES.study_tasks].sort());
  }

  async function runAppSynchronize() {
    const app = new DataSource({ type: 'better-sqlite3', database: file, entities: [StudyPost, StudyPlan, StudyTask], synchronize: true });
    await app.initialize();
    try { await expectIndexesAligned(app); } finally { await app.destroy(); }
  }

  async function runMigrations() {
    const mig = new DataSource({ type: 'better-sqlite3', database: file, migrations: ALL_MIGRATIONS });
    await mig.initialize();
    try {
      const executed = await mig.runMigrations();
      expect(await mig.runMigrations()).toHaveLength(0); // 重复执行无新增
      await expectIndexesAligned(mig);
      return executed;
    } finally { await mig.destroy(); }
  }

  test('空库：三个迁移按序执行，之后启动应用（synchronize）不另建一套索引', async () => {
    expect(await runMigrations()).toHaveLength(3);
    await runAppSynchronize();
  });

  test('开发库（学习表与索引已由 synchronize 预建）：迁移不报 already exists，也不产生重复索引', async () => {
    // 开发环境一直靠 synchronize 建表，"先启动过应用、再跑迁移"是常态
    await runAppSynchronize();
    expect(await runMigrations()).toHaveLength(3);
  });

  test('存量开发库（仅有 study_posts）：迁移补建学习计划两表，索引与实体约定一致', async () => {
    const legacy = new DataSource({ type: 'better-sqlite3', database: file, entities: [StudyPost], synchronize: true });
    await legacy.initialize();
    await legacy.destroy();

    expect(await runMigrations()).toHaveLength(3);
    await runAppSynchronize();
  });
});
