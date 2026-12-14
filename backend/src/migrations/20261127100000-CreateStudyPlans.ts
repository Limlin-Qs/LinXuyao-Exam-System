import { MigrationInterface, QueryRunner, Table, TableIndex } from 'typeorm';
import { createIndexIfMissing } from './sqlite-index';

/** 仅新增学习计划两张表；回滚先删任务表再删计划表，不触碰其他学习资产 */
export class CreateStudyPlans20261127100000 implements MigrationInterface {
  name = 'CreateStudyPlans20261127100000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(new Table({
      name: 'study_plans',
      columns: [
        { name: 'id', type: 'integer', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'userId', type: 'integer' },
        { name: 'title', type: 'varchar', length: '100' },
        { name: 'subject', type: 'varchar', length: '50', default: "''" },
        { name: 'examDate', type: 'date', isNullable: true },
        { name: 'status', type: 'varchar', length: '16', default: "'active'" },
        { name: 'createdAt', type: 'datetime', default: "datetime('now')" },
        { name: 'updatedAt', type: 'datetime', default: "datetime('now')" },
      ],
    }), true);
    // 开发库可能已由 synchronize 建表并建好同名索引，存在则跳过
    await createIndexIfMissing(queryRunner, 'study_plans', new TableIndex({ name: 'IDX_study_plans_userId', columnNames: ['userId'] }));

    await queryRunner.createTable(new Table({
      name: 'study_tasks',
      columns: [
        { name: 'id', type: 'integer', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'planId', type: 'integer' },
        { name: 'userId', type: 'integer' },
        { name: 'title', type: 'varchar', length: '200' },
        { name: 'phase', type: 'varchar', length: '20', default: "''" },
        { name: 'weekKey', type: 'varchar', length: '10', default: "''" },
        { name: 'subjectArea', type: 'varchar', length: '10', default: "''" },
        { name: 'targetType', type: 'varchar', length: '16', default: "'none'" },
        { name: 'targetId', type: 'integer', isNullable: true },
        { name: 'status', type: 'varchar', length: '10', default: "'todo'" },
        { name: 'doneAt', type: 'datetime', isNullable: true },
        { name: 'notes', type: 'text', default: "''" },
        { name: 'createdAt', type: 'datetime', default: "datetime('now')" },
        { name: 'updatedAt', type: 'datetime', default: "datetime('now')" },
      ],
    }), true);
    await createIndexIfMissing(queryRunner, 'study_tasks', new TableIndex({ name: 'IDX_study_tasks_planId', columnNames: ['planId'] }));
    await createIndexIfMissing(queryRunner, 'study_tasks', new TableIndex({ name: 'IDX_study_tasks_userId', columnNames: ['userId'] }));
    await createIndexIfMissing(queryRunner, 'study_tasks', new TableIndex({ name: 'IDX_study_tasks_weekKey', columnNames: ['weekKey'] }));
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('study_tasks', true);
    await queryRunner.dropTable('study_plans', true);
  }
}
