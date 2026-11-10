import { Module, Controller, Get, Post, Patch, Delete, Body, Param, Query, Injectable, UseGuards, NotFoundException, BadRequestException, ForbiddenException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import { IsString, IsNumber, IsArray, IsOptional, IsInt, Min, Max, Length, ArrayMaxSize, ValidateNested, IsIn, IsBoolean } from 'class-validator';
import { Type } from 'class-transformer';
import { CaseQuestion, CaseRecord } from './entities';
import { JwtAuthGuard, CurrentUser, AIClient, aiEnvConfig, envAiClient, toArr, toJson, isCaseExamPoolEligible, REAL_EXAM_SOURCE } from './common';
import { recordUncertainMarks } from './uncertain';

/* ---------- 遗漏类型（TASK-008 定义） ---------- */
export const MissedType = {
  KNOWLEDGE_GAP: '知识不会',
  CONSTRAINT_MISSED: '约束遗漏',
  QUALITY_MISSED: '质量属性遗漏',
  NO_TRADEOFF: '方案无取舍',
  IMPRECISE: '表达不准确',
  TIME_SHORT: '时间不足',
} as const;
export const MissedTypeList = Object.values(MissedType);

/* ---------- DTO ---------- */
class SubQuestionDto {
  @IsString() @Length(1, 2000) question: string;
  @IsNumber() @Min(1) @Max(50) maxScore: number;
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) referencePoints: string[];
}

export class CreateCaseDto {
  @IsString() @Length(1, 200) title: string;
  @IsString() @Length(1, 20000) background: string;
  @IsOptional() @IsString() knowledgeDomain?: string;
  @IsOptional() @IsString() subType?: string;
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => SubQuestionDto) subQuestions: SubQuestionDto[];
  @IsOptional() @IsInt() @Min(5) @Max(180) totalTimeMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(5) difficulty?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) tags?: string[];
  // 来源标识（管理员接口；AI 起草的案例应如实标注，进入训练前由用户核对）
  @IsOptional() @IsIn(['manual', 'import', 'ai', REAL_EXAM_SOURCE]) source?: string;
  @IsOptional() @IsBoolean() aiGenerated?: boolean;
}

/** 批量核实/取消核实案例题（真题/案例准入闸门） */
export class VerifyCasesDto {
  @IsArray() @ArrayMaxSize(200) @IsInt({ each: true }) @Min(1, { each: true }) ids: number[];
  @IsOptional() @IsBoolean() verified?: boolean; // 默认 true；false = 取消核实
}

export class UpdateCaseDto {
  @IsOptional() @IsString() @Length(1, 200) title?: string;
  @IsOptional() @IsString() @Length(1, 20000) background?: string;
  @IsOptional() @IsString() knowledgeDomain?: string;
  @IsOptional() @IsString() subType?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => SubQuestionDto) subQuestions?: SubQuestionDto[];
  @IsOptional() @IsInt() @Min(5) @Max(180) totalTimeMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(5) difficulty?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) tags?: string[];
}

export class SubmitCaseDto {
  @IsArray() @ArrayMaxSize(10)
  answers: { subQuestionIndex: number; userAnswer: string }[];
  /** 需求2：作答中标记「拿不准」的子问题下标（判分后也保留，进待回看清单） */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsInt({ each: true }) @Min(0, { each: true }) uncertainSubIndexes?: number[];
}

class ReviewItemDto {
  @IsInt() subQuestionIndex: number;
  @IsNumber() @Min(0) score: number;
  @IsArray() @IsInt({ each: true }) @Min(0, { each: true }) scoredPoints: number[];
  @IsArray() @IsString({ each: true }) @IsIn(MissedTypeList, { each: true }) missedTypes: string[];
}

export class ReviewCaseDto {
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => ReviewItemDto) review: ReviewItemDto[];
}

export class ListCaseRecordsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) caseId?: number;
  @IsOptional() @IsIn(['in_progress', 'submitted', 'reviewed']) status?: string;
  @IsOptional() @IsIn(MissedTypeList) missedType?: string;
  /** 当前备考考试线（TASK-023）：按案例题 subject 过滤历史记录 */
  @IsOptional() @IsString() @Length(1, 20) subject?: string;
}

type CaseSnapshot = {
  title?: string;
  knowledgeDomain?: string;
  subQuestions?: Array<{ index: number; question: string; maxScore?: number; referencePoints?: string[] }>;
};

type StoredCaseReview = {
  subQuestionIndex: number;
  score?: number;
  scoredPoints?: number[];
  missedTypes?: string[];
};

/* ---------- Service ---------- */
@Injectable()
export class CasesService {
  constructor(
    @InjectRepository(CaseQuestion) private cases: Repository<CaseQuestion>,
    @InjectRepository(CaseRecord) private records: Repository<CaseRecord>,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  private calcMaxScore(subQuestions: any[]): number {
    return subQuestions.reduce((sum, sq) => sum + (Number(sq.maxScore) || 0), 0);
  }

  private stripRefPoints(subQuestions: any[]) {
    return subQuestions.map(({ referencePoints, ...rest }: any) => rest);
  }

  private async assertOwner(c: CaseQuestion | null, userId: number, role: string) {
    if (!c) throw new NotFoundException('案例题不存在');
    if (role !== 'admin' && c.ownerId !== userId) throw new ForbiddenException('无权修改此案例题');
    return c;
  }

  async create(userId: number, role: string, dto: CreateCaseDto) {
    if (role !== 'admin') throw new ForbiddenException('仅管理员可创建案例题');
    if (!dto.subQuestions?.length) throw new BadRequestException('至少需要一道子问题');
    const subQuestions = dto.subQuestions.map((sq, i) => ({ index: i + 1, ...sq }));
    const maxScore = this.calcMaxScore(subQuestions);
    const c = await this.cases.save(this.cases.create({
      title: dto.title, background: dto.background,
      subject: '系统架构设计师', knowledgeDomain: dto.knowledgeDomain || '', subType: dto.subType || '',
      subQuestionsJson: JSON.stringify(subQuestions),
      totalTimeMinutes: dto.totalTimeMinutes || 60,
      difficulty: dto.difficulty || 3,
      tags: JSON.stringify(dto.tags || []),
      source: dto.source || 'manual', aiGenerated: dto.aiGenerated ? 1 : 0, ownerId: userId,
    }));
    return { id: c.id, title: c.title, maxScore, subQuestionCount: subQuestions.length };
  }

  async summary(role: string) {
    if (role !== 'admin') throw new ForbiddenException('仅管理员可查看专项题库汇总');
    return { questionCount: await this.cases.countBy({ subject: '系统架构设计师' }) };
  }

  async list(userId: number, page: number, pageSize: number, q?: string, source?: string, verified?: string, subject?: string) {
    const qb = this.cases.createQueryBuilder('c').select([
      'c.id', 'c.title', 'c.knowledgeDomain', 'c.subType', 'c.totalTimeMinutes',
      'c.difficulty', 'c.tags', 'c.subQuestionsJson', 'c.createdAt',
      'c.source', 'c.aiGenerated', 'c.verifiedAt',
    ]);
    if (q) qb.andWhere('(c.title LIKE :q OR c.knowledgeDomain LIKE :q OR c.subType LIKE :q)', { q: `%${q}%` });
    if (source) qb.andWhere('c.source = :source', { source });
    if (verified === '1') qb.andWhere('c.verifiedAt IS NOT NULL');
    else if (verified === '0') qb.andWhere('c.verifiedAt IS NULL');
    // 「我的考试」按考试线过滤（TASK-023）：subject=当前备考考试名，缺省=全量
    if (subject) qb.andWhere('c.subject = :subject', { subject });
    qb.orderBy('c.id', 'DESC').skip((page - 1) * pageSize).take(pageSize);
    const [items, total] = await qb.getManyAndCount();
    const caseIds = items.map(c => c.id);
    const userRecords = caseIds.length
      ? await this.records.find({ where: { userId, caseId: In(caseIds) }, order: { id: 'DESC' } })
      : [];
    const activity = new Map<number, { count: number; latest: CaseRecord }>();
    for (const record of userRecords) {
      const current = activity.get(record.caseId);
      if (current) current.count += 1;
      else activity.set(record.caseId, { count: 1, latest: record });
    }
    return {
      items: items.map(c => {
        const sqs = toArr(c.subQuestionsJson);
        const ownActivity = activity.get(c.id);
        const latest = ownActivity?.latest;
        return {
          id: c.id, title: c.title, knowledgeDomain: c.knowledgeDomain, subType: c.subType,
          totalTimeMinutes: c.totalTimeMinutes, difficulty: c.difficulty, tags: toArr(c.tags),
          subQuestionCount: sqs.length, maxScore: this.calcMaxScore(sqs), createdAt: c.createdAt,
          source: c.source, verified: !!c.verifiedAt,
          // 案例/论文准入闸门：未核实的真题不进正式训练池（标注供前端展示）
          poolEligible: isCaseExamPoolEligible(c),
          attemptCount: ownActivity?.count || 0,
          latestRecord: latest ? {
            recordId: latest.id, attemptNumber: latest.attemptNumber, status: latest.status,
            totalScore: latest.totalScore, maxScore: latest.maxScore, usedSeconds: latest.usedSeconds,
            submittedAt: latest.submittedAt, createdAt: latest.createdAt,
          } : null,
        };
      }),
      total,
    };
  }

  async get(id: number, userId: number, role: string, full?: boolean) {
    const c = await this.cases.findOneBy({ id });
    if (!c) throw new NotFoundException('案例题不存在');
    const subQuestions = toArr(c.subQuestionsJson);
    const showFull = full && (role === 'admin' || c.ownerId === userId);
    return {
      id: c.id, title: c.title, background: c.background,
      knowledgeDomain: c.knowledgeDomain, subType: c.subType,
      subQuestions: showFull ? subQuestions : this.stripRefPoints(subQuestions),
      totalTimeMinutes: c.totalTimeMinutes, difficulty: c.difficulty,
      tags: toArr(c.tags), maxScore: this.calcMaxScore(subQuestions),
      subQuestionCount: subQuestions.length, createdAt: c.createdAt,
    };
  }

  async update(id: number, userId: number, role: string, dto: UpdateCaseDto) {
    const c = await this.assertOwner(await this.cases.findOneBy({ id }), userId, role);
    if (dto.subQuestions) {
      if (!dto.subQuestions.length) throw new BadRequestException('至少需要一道子问题');
      c.subQuestionsJson = JSON.stringify(dto.subQuestions.map((sq, i) => ({ index: i + 1, ...sq })));
    }
    if (dto.title !== undefined) c.title = dto.title;
    if (dto.background !== undefined) c.background = dto.background;
    if (dto.knowledgeDomain !== undefined) c.knowledgeDomain = dto.knowledgeDomain;
    if (dto.subType !== undefined) c.subType = dto.subType;
    if (dto.totalTimeMinutes !== undefined) c.totalTimeMinutes = dto.totalTimeMinutes;
    if (dto.difficulty !== undefined) c.difficulty = dto.difficulty;
    if (dto.tags !== undefined) c.tags = JSON.stringify(dto.tags);
    await this.cases.save(c);
    return { id: c.id };
  }

  async remove(id: number, userId: number, role: string) {
    const c = await this.assertOwner(await this.cases.findOneBy({ id }), userId, role);
    await this.cases.remove(c);
    return { ok: true };
  }

  /**
   * 批量核实/取消核实案例题（真题/案例准入闸门，与 banks.verifyQuestions 同口径）。
   * 仅管理员；作用对象为真题（source=real-exam）与 AI 生成题；非 AI 非真题不受影响。
   * 注意：本方法不改变 aiGenerated/source，来源标识永远保留。
   */
  async verifyCases(userId: number, role: string, dto: VerifyCasesDto) {
    if (role !== 'admin') throw new ForbiddenException('仅管理员可核实案例题');
    const ids = [...new Set((Array.isArray(dto.ids) ? dto.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw new BadRequestException('未指定案例题');
    if (ids.length > 200) throw new BadRequestException('单次最多核实 200 道案例题');
    const verified = dto.verified !== false; // 默认核实
    const verifiedAt = verified ? new Date() : null;
    const realRes = await this.cases.update({ source: REAL_EXAM_SOURCE, id: In(ids) }, { verifiedAt: verifiedAt as any });
    const aiRes = await this.cases.update({ aiGenerated: 1, id: In(ids) }, { verifiedAt: verifiedAt as any });
    return { ok: true, verified, changed: (realRes.affected || 0) + (aiRes.affected || 0) };
  }

  async start(caseId: number, userId: number) {
    const c = await this.cases.findOneBy({ id: caseId });
    if (!c) throw new NotFoundException('案例题不存在');
    // 幂等：复用未提交的记录
    let rec = await this.records.findOneBy({ caseId, userId, status: 'in_progress' });
    if (!rec) {
      const attemptNumber = (await this.records.countBy({ caseId, userId })) + 1;
      const snapshot = {
        title: c.title, background: c.background,
        knowledgeDomain: c.knowledgeDomain, subType: c.subType,
        subQuestions: toArr(c.subQuestionsJson),
        totalTimeMinutes: c.totalTimeMinutes, difficulty: c.difficulty,
      };
      rec = await this.records.save(this.records.create({
        caseId, userId, snapshotJson: JSON.stringify(snapshot),
        maxScore: this.calcMaxScore(snapshot.subQuestions),
        startedAt: new Date(), status: 'in_progress', attemptNumber,
      }));
    }
    const snap = toJson(rec.snapshotJson, {});
    return {
      recordId: rec.id, attemptNumber: rec.attemptNumber,
      title: snap.title, background: snap.background,
      knowledgeDomain: snap.knowledgeDomain, subType: snap.subType,
      subQuestions: this.stripRefPoints(snap.subQuestions || []),
      totalTimeMinutes: snap.totalTimeMinutes, startedAt: rec.startedAt,
    };
  }

  async submit(recordId: number, userId: number, dto: SubmitCaseDto) {
    const rec = await this.records.findOneBy({ id: recordId, userId });
    if (!rec) throw new NotFoundException('作答记录不存在');
    if (rec.status !== 'in_progress') throw new BadRequestException('该记录已提交，不可重复提交');
    const usedSeconds = rec.startedAt ? Math.round((Date.now() - new Date(rec.startedAt).getTime()) / 1000) : 0;
    rec.answersJson = JSON.stringify(dto.answers);
    rec.usedSeconds = usedSeconds;
    rec.submittedAt = new Date();
    rec.status = 'submitted';
    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(CaseRecord).save(rec);
      // 需求2：案例子问题「拿不准」标记随交卷落库（案例不自动判分，正确答案口径为参考得分点）
      const subs = [...new Set(dto.uncertainSubIndexes || [])];
      if (subs.length) {
        const answerMap = new Map(dto.answers.map(a => [a.subQuestionIndex, a.userAnswer || '']));
        await recordUncertainMarks(manager, userId, 'case', subs.map(subIndex => ({
          caseId: rec.caseId, subIndex, userAnswer: answerMap.get(subIndex) ?? '', isCorrect: null,
        })));
      }
    });
    // 提交后返回完整快照（含得分点）供复盘
    const snap = toJson(rec.snapshotJson, {});
    return {
      recordId: rec.id, status: rec.status, usedSeconds, attemptNumber: rec.attemptNumber,
      maxScore: rec.maxScore, submittedAt: rec.submittedAt,
      title: snap.title, background: snap.background,
      subQuestions: snap.subQuestions || [],
      answers: dto.answers,
    };
  }

  async review(recordId: number, userId: number, dto: ReviewCaseDto) {
    const rec = await this.records.findOneBy({ id: recordId, userId });
    if (!rec) throw new NotFoundException('作答记录不存在');
    if (rec.status === 'in_progress') throw new BadRequestException('请先提交答案再复盘');
    if (rec.status === 'reviewed') throw new BadRequestException('复盘已保存，历史记录不可重复覆盖');
    const snap = toJson(rec.snapshotJson, {});
    const subQuestions = Array.isArray(snap.subQuestions) ? snap.subQuestions : [];
    const reviewMap = new Map(dto.review.map(item => [item.subQuestionIndex, item]));
    if (reviewMap.size !== dto.review.length || reviewMap.size !== subQuestions.length) {
      throw new BadRequestException('每道子问题必须且只能提交一条复盘');
    }
    const normalizedReview = subQuestions.map((sq: any) => {
      const item = reviewMap.get(sq.index);
      if (!item) throw new BadRequestException(`缺少问题 ${sq.index} 的复盘`);
      if (item.score > Number(sq.maxScore || 0)) throw new BadRequestException(`问题 ${sq.index} 的得分不能超过满分`);
      const pointCount = Array.isArray(sq.referencePoints) ? sq.referencePoints.length : 0;
      if (item.scoredPoints.some(point => point >= pointCount)) throw new BadRequestException(`问题 ${sq.index} 包含无效得分点`);
      return item;
    });
    const totalScore = normalizedReview.reduce((sum, r) => sum + (Number(r.score) || 0), 0);
    const updated = await this.records.createQueryBuilder()
      .update(CaseRecord)
      .set({ reviewJson: JSON.stringify(normalizedReview), totalScore, status: 'reviewed' })
      .where('id = :recordId AND userId = :userId AND status = :status', { recordId, userId, status: 'submitted' })
      .execute();
    if (!updated.affected) throw new BadRequestException('复盘状态已变化，请刷新后查看');
    return { recordId: rec.id, totalScore, maxScore: rec.maxScore, status: 'reviewed' };
  }

  async recordDetail(recordId: number, userId: number) {
    const rec = await this.records.findOneBy({ id: recordId, userId });
    if (!rec) throw new NotFoundException('作答记录不存在');
    const snap = toJson(rec.snapshotJson, {});
    const submitted = rec.status !== 'in_progress';
    return {
      recordId: rec.id, caseId: rec.caseId, status: rec.status,
      attemptNumber: rec.attemptNumber, usedSeconds: rec.usedSeconds,
      totalScore: rec.totalScore, maxScore: rec.maxScore,
      startedAt: rec.startedAt, submittedAt: rec.submittedAt,
      title: snap.title, background: snap.background,
      knowledgeDomain: snap.knowledgeDomain || '', subType: snap.subType || '',
      totalTimeMinutes: snap.totalTimeMinutes, difficulty: snap.difficulty,
      subQuestions: submitted ? (snap.subQuestions || []) : this.stripRefPoints(snap.subQuestions || []),
      answers: toArr(rec.answersJson),
      review: toArr(rec.reviewJson),
      aiAnalysis: rec.aiAnalysis ? toJson(rec.aiAnalysis, null) : null,
      createdAt: rec.createdAt,
    };
  }

  async listRecords(userId: number, page: number, pageSize: number, caseId?: number, status?: string, missedType?: string, subject?: string) {
    const qb = this.records.createQueryBuilder('r').where('r.userId = :userId', { userId });
    if (caseId) qb.andWhere('r.caseId = :caseId', { caseId });
    if (status) qb.andWhere('r.status = :status', { status });
    if (missedType) qb.andWhere('r.reviewJson LIKE :missedType', { missedType: `%"${missedType}"%` });
    // 按考试线过滤历史记录：记录表无 subject，子查询回联案例题（案例已被删除的历史记录在该线下不显示）
    if (subject) qb.andWhere('r.caseId IN (SELECT id FROM case_questions WHERE subject = :subject)', { subject });
    qb.orderBy('r.id', 'DESC').skip((page - 1) * pageSize).take(pageSize);
    const [items, total] = await qb.getManyAndCount();
    // 批量取案例标题
    const caseIds = [...new Set(items.map(r => r.caseId))];
    const caseMap = new Map((caseIds.length
      ? await this.cases.find({ where: { id: In(caseIds) }, select: ['id', 'title'] })
      : []).map(c => [c.id, c.title]));
    return {
      items: items.map(r => {
        const snap = toJson(r.snapshotJson, {});
        return {
          recordId: r.id, caseId: r.caseId, caseTitle: caseMap.get(r.caseId) || snap.title || '历史案例',
          attemptNumber: r.attemptNumber, status: r.status,
          totalScore: r.totalScore, maxScore: r.maxScore, usedSeconds: r.usedSeconds,
          submittedAt: r.submittedAt, createdAt: r.createdAt,
        };
      }),
      total,
    };
  }

  async mistakeSummary(userId: number) {
    const allRecords = await this.records.find({ where: { userId }, order: { id: 'DESC' } });
    const records = allRecords.filter(record => record.status === 'reviewed');
    const currentCaseIds = [...new Set(records.map(record => record.caseId))];
    const availableCaseIds = new Set((currentCaseIds.length
      ? await this.cases.find({ where: { id: In(currentCaseIds) }, select: ['id'] })
      : []).map(item => item.id));
    const typeCounts = new Map<string, number>();
    const domainCounts = new Map<string, number>();
    const caseCounts = new Map<number, { caseId: number; caseTitle: string; count: number; available: boolean }>();
    const recordIdsWithMisses = new Set<number>();
    const validMissedTypes = new Set<string>(MissedTypeList);
    const details: Array<{
      recordId: number; caseId: number; caseTitle: string; knowledgeDomain: string;
      subQuestionIndex: number; question: string; missedTypes: string[]; submittedAt: Date | null;
      available: boolean;
    }> = [];

    for (const record of records) {
      const snapshot = toJson(record.snapshotJson, {}) as CaseSnapshot;
      const reviews = toArr(record.reviewJson) as StoredCaseReview[];
      const questions = new Map((snapshot.subQuestions || []).map(item => [item.index, item]));
      const caseTitle = snapshot.title || '历史案例';
      const knowledgeDomain = snapshot.knowledgeDomain || '未标注';
      for (const review of reviews) {
        const missedTypes = (review.missedTypes || []).filter(type => validMissedTypes.has(type));
        if (!missedTypes.length) continue;
        recordIdsWithMisses.add(record.id);
        missedTypes.forEach(type => typeCounts.set(type, (typeCounts.get(type) || 0) + 1));
        domainCounts.set(knowledgeDomain, (domainCounts.get(knowledgeDomain) || 0) + missedTypes.length);
        const current = caseCounts.get(record.caseId);
        if (current) current.count += missedTypes.length;
        else caseCounts.set(record.caseId, {
          caseId: record.caseId, caseTitle, count: missedTypes.length, available: availableCaseIds.has(record.caseId),
        });
        details.push({
          recordId: record.id, caseId: record.caseId, caseTitle, knowledgeDomain,
          subQuestionIndex: review.subQuestionIndex,
          question: questions.get(review.subQuestionIndex)?.question || `问题 ${review.subQuestionIndex}`,
          missedTypes, submittedAt: record.submittedAt, available: availableCaseIds.has(record.caseId),
        });
      }
    }

    const sortedCounts = (source: Map<string, number>) => [...source.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return {
      pendingReview: allRecords.filter(record => record.status === 'submitted').length,
      totalReviewedRecords: records.length,
      recordsWithMisses: recordIdsWithMisses.size,
      totalMissMarks: [...typeCounts.values()].reduce((sum, count) => sum + count, 0),
      byType: sortedCounts(typeCounts),
      byDomain: sortedCounts(domainCounts),
      byCase: [...caseCounts.values()].sort((a, b) => b.count - a.count || a.caseId - b.caseId),
      details,
    };
  }

  async caseRecords(caseId: number, userId: number) {
    const items = await this.records.find({ where: { caseId, userId }, order: { attemptNumber: 'ASC' } });
    return {
      items: items.map(r => ({
        recordId: r.id, attemptNumber: r.attemptNumber, status: r.status,
        totalScore: r.totalScore, maxScore: r.maxScore, usedSeconds: r.usedSeconds,
        submittedAt: r.submittedAt,
        missedTypes: toArr(r.reviewJson).flatMap((rv: any) => rv.missedTypes || []),
      })),
    };
  }

  private getAiClient(): AIClient {
    // #12 配置收敛：唯一来源 backend/.env（共享 envAiClient，不再读 DB 配置）
    return envAiClient();
  }

  async aiAnalysis(recordId: number, userId: number) {
    const rec = await this.records.findOneBy({ id: recordId, userId });
    if (!rec) throw new NotFoundException('作答记录不存在');
    if (rec.status === 'in_progress') throw new BadRequestException('请先提交答案再请求 AI 分析');
    if (rec.aiAnalysis) throw new BadRequestException('AI 点评已存在，不会覆盖历史结果');
    const snap = toJson(rec.snapshotJson, {});
    const answers = toArr(rec.answersJson);
    const answerMap = new Map(answers.map((a: any) => [a.subQuestionIndex, a.userAnswer || '']));
    const ai = this.getAiClient();
    const subQText = (snap.subQuestions || []).map((sq: any) =>
      `问题${sq.index}（${sq.maxScore}分）：${sq.question}\n参考得分点：${(sq.referencePoints || []).map((p: string, i: number) => `${i + 1}. ${p}`).join('；')}\n考生作答：${answerMap.get(sq.index) || '（未作答）'}`
    ).join('\n\n');
    const prompt = [
      `你是系统架构设计师考试的案例阅卷专家。请根据以下案例作答情况，对每个子问题给出分析。`,
      `【案例背景】${snap.background}`,
      `\n${subQText}`,
      `\n请返回严格 JSON：{"summary":"整体评价（100字内）","subQuestions":[{"index":1,"suggestedScore":3,"hitPoints":["命中的得分点"],"missedPoints":["遗漏的得分点"],"suggestion":"改进建议"}]}`,
    ].join('\n');
    const result = await ai.chatJSON(
      [{ role: 'system', content: '你是严谨的考试阅卷专家，只输出 JSON。AI 反馈仅供参考，不作为最终成绩。' },
       { role: 'user', content: prompt }],
      { temperature: 0.4, maxTokens: 2048 },
    );
    const stored = JSON.stringify({ model: aiEnvConfig().model, generatedAt: new Date().toISOString(), analysis: result });
    const updated = await this.records.createQueryBuilder()
      .update(CaseRecord)
      .set({ aiAnalysis: stored })
      .where('id = :recordId AND userId = :userId AND aiAnalysis IS NULL', { recordId, userId })
      .execute();
    if (!updated.affected) throw new BadRequestException('AI 点评已存在，不会覆盖历史结果');
    return toJson(stored, null);
  }
}

/* ---------- Controller ---------- */
@UseGuards(JwtAuthGuard)
@Controller('cases')
export class CasesController {
  constructor(private svc: CasesService) {}

  @Post() create(@CurrentUser() u: any, @Body() dto: CreateCaseDto) { return this.svc.create(u.id, u.role, dto); }
  @Get('summary') summary(@CurrentUser() u: any) { return this.svc.summary(u.role); }
  @Get() list(@CurrentUser() u: any, @Query('page') page?: string, @Query('pageSize') pageSize?: string, @Query('q') q?: string, @Query('source') source?: string, @Query('verified') verified?: string, @Query('subject') subject?: string) {
    // 手动收敛分页：避免 ParseIntPipe(optional) 在“仅传 pageSize”时报 400，并统一上限
    const p = Math.max(1, Number(page) || 1);
    const ps = Math.min(50, Math.max(1, Number(pageSize) || 10));
    return this.svc.list(u.id, p, ps, q, source, verified, subject);
  }

  // 批量核实（案例准入闸门）；静态路由须在动态 :id 之前
  @Post('verify') verify(@CurrentUser() u: any, @Body() dto: VerifyCasesDto) { return this.svc.verifyCases(u.id, u.role, dto); }

  // 静态 records 路由必须声明在动态 :id 之前，避免 records 被 ParseIntPipe 当成案例 id。
  @Get('records') listRecords(@CurrentUser() u: any, @Query() query: ListCaseRecordsQueryDto) {
    return this.svc.listRecords(u.id, query.page || 1, query.pageSize || 10, query.caseId, query.status, query.missedType, query.subject);
  }
  @Get('records/:id') recordDetail(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.recordDetail(id, u.id); }
  @Get('mistakes/summary') mistakeSummary(@CurrentUser() u: any) { return this.svc.mistakeSummary(u.id); }

  @Get(':id') get(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Query('full') full?: string) {
    return this.svc.get(id, u.id, u.role, full === 'true');
  }
  @Patch(':id') update(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCaseDto) { return this.svc.update(id, u.id, u.role, dto); }
  @Delete(':id') remove(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.remove(id, u.id, u.role); }
  @Post(':id/start') start(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.start(id, u.id); }

  @Post('records/:id/submit') submit(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: SubmitCaseDto) { return this.svc.submit(id, u.id, dto); }
  @Post('records/:id/review') review(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: ReviewCaseDto) { return this.svc.review(id, u.id, dto); }
  @Post('records/:id/ai-analysis') aiAnalysis(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.aiAnalysis(id, u.id); }

  @Get(':id/records') caseRecords(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.caseRecords(id, u.id); }
}

/* ---------- Module ---------- */
@Module({
  imports: [TypeOrmModule.forFeature([CaseQuestion, CaseRecord])],
  controllers: [CasesController],
  providers: [CasesService],
})
export class CasesModule {}
