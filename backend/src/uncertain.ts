import { Module, Controller, Get, Post, Delete, Body, Param, Query, Injectable, UseGuards, NotFoundException, BadRequestException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, EntityManager, DataSource, In, IsNull, LessThanOrEqual, Not } from 'typeorm';
import { IsArray, IsIn, IsInt, IsOptional, IsString, MaxLength, ValidateNested, ArrayMaxSize, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { UncertainMark, Question, CaseQuestion } from './entities';
import { JwtAuthGuard, CurrentUser, toArr, nextIntervalDays, dueDate } from './common';

const SOURCES = ['practice', 'exam', 'case'] as const;

export class MarkItemDto {
  @IsOptional() @IsInt() questionId?: number;
  @IsOptional() @IsInt() caseId?: number;
  @IsOptional() @IsInt() subIndex?: number;
  @IsOptional() @IsString() @MaxLength(20000) userAnswer?: string;
  /** 服务端判分结果（由交卷流程传入，客户端传值不作为权威） */
  @IsOptional() @IsInt() isCorrect?: number;
}

export class BulkMarkDto {
  @IsIn(SOURCES as unknown as string[]) source!: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => MarkItemDto)
  items!: MarkItemDto[];
}

export class UncertainListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  /** '0' 未掌握（默认）；'1' 已掌握；缺省不限制（前端「全部」） */
  @IsOptional() @IsIn(['0', '1']) mastered?: string;
  @IsOptional() @IsIn(SOURCES as unknown as string[]) source?: string;
}

export class DueQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) count?: number;
}

/**
 * 拿不准标记落库（需求2，须在调用方事务内执行，与交卷同事务）：
 * - 同一题重复标记幂等：已有未清除标记只更新作答快照，不新建行
 * - 已掌握（masteredAt 非空）的题再次标记 → 重回队列（清空 masteredAt）
 * - 新标记按 SM-2 简化调度排期（复用 common.nextIntervalDays/dueDate，与 review.ts 同口径）：次日首次回看
 * - 判分后答对也保留标记（isCorrect 只是快照，不影响保留）
 */
export async function recordUncertainMarks(
  manager: EntityManager,
  userId: number,
  source: string,
  items: { questionId?: number; caseId?: number; subIndex?: number; userAnswer?: string; isCorrect?: number | null }[],
): Promise<number> {
  const repo = manager.getRepository(UncertainMark);
  let saved = 0;
  for (const it of items) {
    const hasQ = Number.isInteger(it.questionId) && (it.questionId as number) > 0;
    const hasC = Number.isInteger(it.caseId) && (it.caseId as number) > 0;
    if (!hasQ && !hasC) continue;
    const where: any = { userId };
    if (hasQ) where.questionId = it.questionId;
    else { where.caseId = it.caseId; where.subIndex = it.subIndex ?? 0; }
    const existing = await repo.findOne({ where });
    if (existing && existing.masteredAt == null) {
      // 幂等：重复标记仅刷新快照
      existing.userAnswer = it.userAnswer ?? existing.userAnswer;
      if (it.isCorrect != null) existing.isCorrect = it.isCorrect;
      await repo.save(existing);
      saved++;
      continue;
    }
    if (existing) {
      // 重新标记：退回复习队列
      existing.masteredAt = null;
      existing.userAnswer = it.userAnswer ?? existing.userAnswer;
      existing.isCorrect = it.isCorrect ?? existing.isCorrect;
      existing.dueAt = dueDate(1);
      await repo.save(existing);
      saved++;
      continue;
    }
    await repo.save(repo.create({
      userId,
      questionId: hasQ ? it.questionId : null,
      caseId: hasQ ? null : it.caseId,
      subIndex: hasQ ? null : (it.subIndex ?? 0),
      source,
      userAnswer: it.userAnswer ?? '',
      isCorrect: it.isCorrect ?? null,
      reviewCount: 0,
      lapses: 0,
      dueAt: dueDate(1),
    }));
    saved++;
  }
  return saved;
}

/**
 * 复习作答后推进拿不准标记的 SM-2 排期（review.ts 调用，与错题本同口径）。
 * 拿不准标记不自动判"已掌握"——已掌握由用户在待回看清单手动清除。
 */
export async function advanceUncertainSchedule(manager: EntityManager, userId: number, questionId: number, rating: number): Promise<void> {
  const repo = manager.getRepository(UncertainMark);
  const m = await repo.findOne({ where: { userId, questionId, masteredAt: IsNull() } });
  if (!m) return;
  m.reviewCount = (m.reviewCount || 0) + 1;
  m.lastReviewAt = new Date();
  if (rating >= 4) {
    m.dueAt = dueDate(nextIntervalDays(m.reviewCount, rating));
  } else if (rating === 3) {
    m.dueAt = dueDate(nextIntervalDays(m.reviewCount, rating));
  } else {
    m.lapses = (m.lapses || 0) + 1;
    m.reviewCount = Math.max(0, (m.reviewCount || 0) - 2);
    m.dueAt = dueDate(1);
  }
  await repo.save(m);
}

@Injectable()
export class UncertainService {
  constructor(
    @InjectRepository(UncertainMark) private marks: Repository<UncertainMark>,
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(CaseQuestion) private cases: Repository<CaseQuestion>,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  /** 手动标记/取消（作答中「标记拿不准」的直接持久化入口；交卷批量走 recordUncertainMarks） */
  async mark(userId: number, body: { source?: string; questionId?: number; caseId?: number; subIndex?: number; userAnswer?: string }) {
    const source = (SOURCES as readonly string[]).includes(body.source || '') ? body.source! : 'practice';
    await this.dataSource.transaction(async (manager) => {
      await recordUncertainMarks(manager, userId, source, [{
        questionId: body.questionId, caseId: body.caseId, subIndex: body.subIndex, userAnswer: body.userAnswer,
      }]);
    });
    return { ok: true };
  }

  /** 批量标记（作答页一次性提交；幂等语义同 recordUncertainMarks） */
  async bulk(userId: number, body: BulkMarkDto) {
    const saved = await this.dataSource.transaction(async (manager) =>
      recordUncertainMarks(manager, userId, body.source, body.items.map(it => ({
        questionId: it.questionId, caseId: it.caseId, subIndex: it.subIndex, userAnswer: it.userAnswer, isCorrect: it.isCorrect ?? null,
      }))));
    return { ok: true, saved };
  }

  /** 取消标记（彻底移除；「已掌握」走 mastered，保留历史） */
  async unmark(userId: number, id: number) {
    const m = await this.marks.findOneBy({ id, userId });
    if (!m) throw new NotFoundException('标记不存在');
    await this.marks.delete({ id });
    return { ok: true };
  }

  /** 已掌握：清除后退出复习队列（不再出现在待回看与到期提醒） */
  async mastered(userId: number, id: number) {
    const m = await this.marks.findOneBy({ id, userId });
    if (!m) throw new NotFoundException('标记不存在');
    m.masteredAt = new Date();
    await this.marks.save(m);
    return { ok: true, masteredAt: m.masteredAt };
  }

  /** 待回看清单：题目/案例 + 我的作答 + 正确答案 + 解析（案例为参考得分点），按 userId 隔离 */
  async list(userId: number, q: { page?: number; pageSize?: number; mastered?: string; source?: string }) {
    const page = Number(q.page || 1), pageSize = Math.min(Number(q.pageSize || 20), 100);
    const where: any = { userId };
    if (q.mastered === '0') where.masteredAt = IsNull();
    else if (q.mastered === '1') where.masteredAt = Not(IsNull());
    if (q.source && (SOURCES as readonly string[]).includes(q.source)) where.source = q.source;
    const [rows, total] = await this.marks.findAndCount({ where, order: { id: 'DESC' }, skip: (page - 1) * pageSize, take: pageSize });

    const qIds = rows.filter(r => r.questionId).map(r => r.questionId!);
    const cIds = rows.filter(r => r.caseId).map(r => r.caseId!);
    const [qs, cs] = await Promise.all([
      qIds.length ? this.questions.findBy({ id: In(qIds) }) : Promise.resolve([]),
      cIds.length ? this.cases.findBy({ id: In(cIds) }) : Promise.resolve([]),
    ]);
    const qmap = new Map(qs.map(x => [x.id, x]));
    const cmap = new Map(cs.map(x => [x.id, x]));

    return {
      total, page, pageSize,
      items: rows.map(m => {
        if (m.questionId) {
          const q = qmap.get(m.questionId);
          return {
            id: m.id, kind: 'question', source: m.source, questionId: m.questionId,
            userAnswer: m.userAnswer, isCorrect: m.isCorrect, createdAt: m.createdAt, masteredAt: m.masteredAt,
            dueAt: m.dueAt, reviewCount: m.reviewCount,
            question: q ? { id: q.id, type: q.type, content: q.content, options: toArr(q.optionsJson), answer: q.answer, analysis: q.analysis, analysisAiGenerated: q.analysisAiGenerated, tags: toArr(q.tags) } : null,
          };
        }
        const c = cmap.get(m.caseId!);
        const subs = c ? toArr(c.subQuestionsJson) : [];
        const sub = subs[m.subIndex ?? 0];
        return {
          id: m.id, kind: 'case', source: m.source, caseId: m.caseId, subIndex: m.subIndex,
          userAnswer: m.userAnswer, isCorrect: m.isCorrect, createdAt: m.createdAt, masteredAt: m.masteredAt,
          dueAt: m.dueAt, reviewCount: m.reviewCount,
          case: c ? {
            id: c.id, title: c.title,
            question: sub?.question || `问题 ${(m.subIndex ?? 0) + 1}`,
            referencePoints: sub?.referencePoints || [],
          } : null,
        };
      }),
    };
  }

  /** 复习队列并入（需求2）：到期未清除的拿不准项进入回看队列（kind=uncertain） */
  async due(userId: number, count = 20) {
    const rows = await this.marks.find({
      where: { userId, masteredAt: IsNull(), dueAt: LessThanOrEqual(new Date()) },
      order: { dueAt: 'ASC' },
      take: Math.min(count, 50),
    });
    const qIds = rows.filter(r => r.questionId).map(r => r.questionId!);
    const qs = qIds.length ? await this.questions.findBy({ id: In(qIds) }) : [];
    const qmap = new Map(qs.map(x => [x.id, x]));
    return rows.map(m => {
      const q = m.questionId ? qmap.get(m.questionId) : null;
      return {
        id: m.id, kind: 'uncertain', questionId: m.questionId, caseId: m.caseId, subIndex: m.subIndex,
        dueAt: m.dueAt, userAnswer: m.userAnswer, isCorrect: m.isCorrect,
        question: q ? { id: q.id, type: q.type, content: q.content, options: toArr(q.optionsJson), answer: q.answer, analysis: q.analysis } : null,
      };
    });
  }

  /** 到期统计（仪表盘提醒用） */
  async dueCount(userId: number): Promise<{ total: number; due: number }> {
    const now = new Date();
    const [total, due] = await Promise.all([
      this.marks.countBy({ userId, masteredAt: IsNull() }),
      this.marks.count({ where: { userId, masteredAt: IsNull(), dueAt: LessThanOrEqual(now) } }),
    ]);
    return { total, due };
  }
}

@UseGuards(JwtAuthGuard)
@Controller('uncertain')
export class UncertainController {
  constructor(private svc: UncertainService) {}
  @Post('mark') mark(@CurrentUser() u: any, @Body() b: any) { return this.svc.mark(u.id, b); }
  @Post('bulk') bulk(@CurrentUser() u: any, @Body() b: BulkMarkDto) { return this.svc.bulk(u.id, b); }
  @Get('list') list(@CurrentUser() u: any, @Query() q: UncertainListQueryDto) { return this.svc.list(u.id, q); }
  @Get('due') due(@CurrentUser() u: any, @Query() q: DueQueryDto) { return this.svc.due(u.id, q.count ?? 20); }
  @Post(':id/mastered') mastered(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.mastered(u.id, id); }
  @Delete(':id') unmark(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.unmark(u.id, id); }
}

@Module({
  imports: [TypeOrmModule.forFeature([UncertainMark, Question, CaseQuestion])],
  controllers: [UncertainController],
  providers: [UncertainService],
  exports: [UncertainService],
})
export class UncertainModule {}
