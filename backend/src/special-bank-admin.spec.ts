import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, AiConfig, CaseQuestion, CaseRecord, EssayQuestion, EssayRecord } from './entities';
import { CasesService } from './cases';
import { EssaysService } from './essays';
import { AssignArchitectSpecialSubjects20261110150000 } from './migrations/20261110150000-AssignArchitectSpecialSubjects';

describe('系统架构设计师专项题库管理', () => {
  let ds: DataSource;
  let cases: CasesService;
  let essays: EssaysService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        TypeOrmModule.forFeature([CaseQuestion, CaseRecord, EssayQuestion, EssayRecord, AiConfig]),
      ],
      providers: [CasesService, EssaysService],
    }).compile();
    ds = moduleRef.get(DataSource);
    cases = moduleRef.get(CasesService);
    essays = moduleRef.get(EssaysService);
  });

  afterAll(async () => { await ds.destroy(); });

  test('专项汇总仅管理员可查', async () => {
    await expect(cases.summary('user')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(essays.summary('user')).rejects.toBeInstanceOf(ForbiddenException);
  });

  test('新建案例和论文默认归入系统架构设计师，汇总数量一致', async () => {
    const createdCase = await cases.create(1, 'admin', {
      title: '专项案例', background: '案例背景',
      subQuestions: [{ question: '如何设计？', maxScore: 10, referencePoints: ['边界清晰'] }],
    });
    const createdEssay = await essays.create(1, 'admin', {
      title: '专项论文', requirements: ['结合项目论述架构设计。'],
      outline: [{ label: '提纲', content: '原参考提纲' }],
    });
    expect((await ds.getRepository(CaseQuestion).findOneBy({ id: createdCase.id }))!.subject).toBe('系统架构设计师');
    expect((await ds.getRepository(EssayQuestion).findOneBy({ id: createdEssay.id }))!.subject).toBe('系统架构设计师');
    expect(await cases.summary('admin')).toEqual({ questionCount: 1 });
    expect(await essays.summary('admin')).toEqual({ questionCount: 1 });

    await essays.update(createdEssay.id, 1, 'admin', { year: '2026', session: 'h1', orderIndex: 2, outline: [] });
    const detail = await essays.get(createdEssay.id, 1, 'admin', true);
    expect(detail).toMatchObject({ year: '2026', session: 'h1', orderIndex: 2, outline: [] });
  });
});

describe('专项题库存量归属迁移', () => {
  let ds: DataSource;

  beforeAll(async () => {
    ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true });
    await ds.initialize();
  });

  afterAll(async () => { await ds.destroy(); });

  test('只迁移旧案例和论文岗位值，不改其他岗位及作答记录', async () => {
    const caseRows = await ds.getRepository(CaseQuestion).save([
      { title: '旧案例', background: '背景', subject: '案例分析' },
      { title: '原架构案例', background: '背景', subject: '系统架构设计师' },
      { title: 'FDE案例', background: '背景', subject: '前线部署工程师（FDE）' },
    ]);
    const essayRows = await ds.getRepository(EssayQuestion).save([
      { title: '旧论文', subject: '论文' },
      { title: '原架构论文', subject: '系统架构设计师' },
      { title: 'FDE论文', subject: '前线部署工程师（FDE）' },
    ]);
    const caseRecord = await ds.getRepository(CaseRecord).save({
      caseId: caseRows[0].id, userId: 1, snapshotJson: JSON.stringify({ title: '不可变案例快照' }), status: 'reviewed',
    });
    const essayRecord = await ds.getRepository(EssayRecord).save({
      questionId: essayRows[0].id, userId: 1, snapshotJson: JSON.stringify({ title: '不可变论文快照' }), status: 'reviewed', content: '历史正文',
    });

    const runner = ds.createQueryRunner();
    try { await new AssignArchitectSpecialSubjects20261110150000().up(runner); }
    finally { await runner.release(); }

    const migratedCases = await ds.getRepository(CaseQuestion).find({ order: { id: 'ASC' } });
    const migratedEssays = await ds.getRepository(EssayQuestion).find({ order: { id: 'ASC' } });
    expect(migratedCases.map(row => row.subject)).toEqual(['系统架构设计师', '系统架构设计师', '前线部署工程师（FDE）']);
    expect(migratedEssays.map(row => row.subject)).toEqual(['系统架构设计师', '系统架构设计师', '前线部署工程师（FDE）']);
    expect((await ds.getRepository(CaseRecord).findOneBy({ id: caseRecord.id }))!.snapshotJson).toBe('{"title":"不可变案例快照"}');
    expect((await ds.getRepository(EssayRecord).findOneBy({ id: essayRecord.id }))!.content).toBe('历史正文');
  });
});
