import { MigrationInterface, QueryRunner } from 'typeorm';

/** 将旧的“题型名”岗位值归入系统架构设计师；不动其他岗位、不修改任何作答记录 */
export class AssignArchitectSpecialSubjects20261110150000 implements MigrationInterface {
  name = 'AssignArchitectSpecialSubjects20261110150000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // 空库可能尚未由开发环境 synchronize 建表；存在存量表时才更新归属
    if (await queryRunner.hasTable('case_questions')) {
      await queryRunner.query('UPDATE case_questions SET subject = ? WHERE subject = ?', ['系统架构设计师', '案例分析']);
    }
    if (await queryRunner.hasTable('essay_questions')) {
      await queryRunner.query('UPDATE essay_questions SET subject = ? WHERE subject = ?', ['系统架构设计师', '论文']);
    }
  }

  /** 数据迁移无法区分原本就属于架构师的记录，因此回滚不反向改写，避免误伤 */
  async down(): Promise<void> {}
}
