import { MigrationInterface, QueryRunner, Table, TableIndex } from 'typeorm';
import { createIndexIfMissing } from './sqlite-index';

/** 仅新增账号级备考岗位表；回滚只删除该表，不影响题库或学习历史 */
export class CreateStudyPosts20261110140000 implements MigrationInterface {
  name = 'CreateStudyPosts20261110140000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(new Table({
      name: 'study_posts',
      columns: [
        { name: 'id', type: 'integer', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'userId', type: 'integer' },
        { name: 'subject', type: 'varchar', length: '50' },
        { name: 'createdAt', type: 'datetime', default: "datetime('now')" },
      ],
    }), true);
    // 开发库可能已由 synchronize 建表并建好同名索引，存在则跳过
    await createIndexIfMissing(queryRunner, 'study_posts', new TableIndex({
      name: 'IDX_study_posts_user_subject', columnNames: ['userId', 'subject'], isUnique: true,
    }));
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('study_posts', true);
  }
}
