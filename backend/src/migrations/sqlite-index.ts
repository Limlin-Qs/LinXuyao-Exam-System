import { QueryRunner, TableIndex } from 'typeorm';

/** SQLite 下的索引存在性判断（当前 TypeORM 版本的 SQLite QueryRunner 未提供 hasIndex） */
export async function hasSqliteIndex(queryRunner: QueryRunner, indexName: string): Promise<boolean> {
  const rows: { name: string }[] = await queryRunner.query(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?", [indexName],
  );
  return Array.isArray(rows) && rows.length > 0;
}

/**
 * 索引不存在才创建。开发库一直靠 synchronize 自动建表，表和同名索引可能已存在，
 * 直接 createIndex 会报 "index ... already exists"，使 npm run migrate:schema 整体失败。
 * 实体侧的索引名必须与此处一致，否则 synchronize 与迁移会各建一套重复索引。
 */
export async function createIndexIfMissing(queryRunner: QueryRunner, tableName: string, index: TableIndex): Promise<void> {
  if (index.name && (await hasSqliteIndex(queryRunner, index.name))) return;
  await queryRunner.createIndex(tableName, index);
}
