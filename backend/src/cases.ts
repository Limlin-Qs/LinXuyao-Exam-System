import { Module, Controller, Get, Post, Patch, Delete, Body, Param, Query, Injectable, UseGuards, NotFoundException, BadRequestException, ForbiddenException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import { IsString, IsNumber, IsArray, IsOptional, IsInt, Min, Max, Length, ArrayMaxSize, ValidateNested, IsIn, IsBoolean } from 'class-validator';
import { Type } from 'class-transformer';
import { CaseQuestion, CaseRecord, AiConfig } from './entities';
import { JwtAuthGuard, CurrentUser, AIClient, toArr, toJson } from './common';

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
  @IsOptional() @IsIn(['manual', 'import', 'ai']) source?: string;
  @IsOptional() @IsBoolean() aiGenerated?: boolean;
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
}

class ReviewItemDto {
  @IsInt() subQuestionIndex: number;
  @IsNumber() @Min(0) score: number;
  @IsArray() @IsNumber({}, { each: true }) scoredPoints: number[];
  @IsArray() @IsString({ each: true }) missedTypes: string[];
}

export class ReviewCaseDto {
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => ReviewItemDto) review: ReviewItemDto[];
}

/* ---------- Service ---------- */
@Injectable()
export class CasesService {
  constructor(
    @InjectRepository(CaseQuestion) private cases: Repository<CaseQuestion>,
    @InjectRepository(CaseRecord) private records: Repository<CaseRecord>,
    @InjectRepository(AiConfig) private cfgs: Repository<AiConfig>,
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
      subject: '案例分析', knowledgeDomain: dto.knowledgeDomain || '', subType: dto.subType || '',
      subQuestionsJson: JSON.stringify(subQuestions),
      totalTimeMinutes: dto.totalTimeMinutes || 60,
      difficulty: dto.difficulty || 3,
      tags: JSON.stringify(dto.tags || []),
      source: dto.source || 'manual', aiGenerated: dto.aiGenerated ? 1 : 0, ownerId: userId,
    }));
    return { id: c.id, title: c.title, maxScore, subQuestionCount: subQuestions.length };
  }

  async list(page: number, pageSize: number, q?: string) {
    const qb = this.cases.createQueryBuilder('c').select([
      'c.id', 'c.title', 'c.knowledgeDomain', 'c.subType', 'c.totalTimeMinutes',
      'c.difficulty', 'c.tags', 'c.subQuestionsJson', 'c.createdAt',
    ]);
    if (q) qb.andWhere('(c.title LIKE :q OR c.knowledgeDomain LIKE :q OR c.subType LIKE :q)', { q: `%${q}%` });
    qb.orderBy('c.id', 'DESC').skip((page - 1) * pageSize).take(pageSize);
    const [items, total] = await qb.getManyAndCount();
    return {
      items: items.map(c => {
        const sqs = toArr(c.subQuestionsJson);
        return { id: c.id, title: c.title, knowledgeDomain: c.knowledgeDomain, subType: c.subType, totalTimeMinutes: c.totalTimeMinutes, difficulty: c.difficulty, tags: toArr(c.tags), subQuestionCount: sqs.length, maxScore: this.calcMaxScore(sqs), createdAt: c.createdAt };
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
    await this.records.save(rec);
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
    const totalScore = dto.review.reduce((sum, r) => sum + (Number(r.score) || 0), 0);
    rec.reviewJson = JSON.stringify(dto.review);
    rec.totalScore = totalScore;
    rec.status = 'reviewed';
    await this.records.save(rec);
    return { recordId: rec.id, totalScore, maxScore: rec.maxScore, status: rec.status };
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
      subQuestions: submitted ? (snap.subQuestions || []) : this.stripRefPoints(snap.subQuestions || []),
      answers: toArr(rec.answersJson),
      review: toArr(rec.reviewJson),
      aiAnalysis: rec.aiAnalysis ? toJson(rec.aiAnalysis, null) : null,
    };
  }

  async listRecords(userId: number, page: number, pageSize: number, caseId?: number) {
    const where: any = { userId };
    if (caseId) where.caseId = caseId;
    const [items, total] = await this.records.findAndCount({
      where, order: { id: 'DESC' }, skip: (page - 1) * pageSize, take: pageSize,
    });
    // 批量取案例标题
    const caseIds = [...new Set(items.map(r => r.caseId))];
    const caseMap = new Map((await this.cases.find({ where: { id: In(caseIds) }, select: ['id', 'title'] })).map(c => [c.id, c.title]));
    return {
      items: items.map(r => ({
        recordId: r.id, caseId: r.caseId, caseTitle: caseMap.get(r.caseId) || '',
        attemptNumber: r.attemptNumber, status: r.status,
        totalScore: r.totalScore, maxScore: r.maxScore, usedSeconds: r.usedSeconds,
        submittedAt: r.submittedAt, createdAt: r.createdAt,
      })),
      total,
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

  private async getAiClient(): Promise<AIClient> {
    // 与 ai.ts 保持一致：.env 配置的 AI_API_KEY 优先
    const envKey = process.env.AI_API_KEY || '';
    if (envKey) {
      return new AIClient({ baseUrl: process.env.AI_BASE_URL || 'https://api.deepseek.com', apiKey: envKey, model: process.env.AI_MODEL || 'deepseek-chat' });
    }
    const c = await this.cfgs.findOne({ where: { isDefault: 1, enabled: 1 } });
    if (!c || !c.apiKey) throw new BadRequestException('请先在 AI 助手页配置 API Key，或在 backend/.env 中设置 AI_API_KEY');
    return new AIClient({ baseUrl: c.baseUrl, apiKey: c.apiKey, model: c.model });
  }

  async aiAnalysis(recordId: number, userId: number) {
    const rec = await this.records.findOneBy({ id: recordId, userId });
    if (!rec) throw new NotFoundException('作答记录不存在');
    if (rec.status === 'in_progress') throw new BadRequestException('请先提交答案再请求 AI 分析');
    const snap = toJson(rec.snapshotJson, {});
    const answers = toArr(rec.answersJson);
    const answerMap = new Map(answers.map((a: any) => [a.subQuestionIndex, a.userAnswer || '']));
    const ai = await this.getAiClient();
    const cfg = await this.cfgs.findOne({ where: { isDefault: 1 } });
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
    const stored = JSON.stringify({ model: process.env.AI_MODEL || cfg?.model || '', generatedAt: new Date().toISOString(), analysis: result });
    rec.aiAnalysis = stored;
    await this.records.save(rec);
    return toJson(stored, null);
  }
}

/* ---------- Controller ---------- */
@UseGuards(JwtAuthGuard)
@Controller('cases')
export class CasesController {
  constructor(private svc: CasesService) {}

  @Post() create(@CurrentUser() u: any, @Body() dto: CreateCaseDto) { return this.svc.create(u.id, u.role, dto); }
  @Get() list(@CurrentUser() u: any, @Query('page', new ParseIntPipe({ optional: true })) page?: number, @Query('pageSize', new ParseIntPipe({ optional: true })) pageSize?: number, @Query('q') q?: string) {
    return this.svc.list(Math.max(1, page || 1), Math.min(50, Math.max(1, pageSize || 10)), q);
  }
  @Get(':id') get(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Query('full') full?: string) {
    return this.svc.get(id, u.id, u.role, full === 'true');
  }
  @Patch(':id') update(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCaseDto) { return this.svc.update(id, u.id, u.role, dto); }
  @Delete(':id') remove(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.remove(id, u.id, u.role); }
  @Post(':id/start') start(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.start(id, u.id); }

  @Post('records/:id/submit') submit(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: SubmitCaseDto) { return this.svc.submit(id, u.id, dto); }
  @Post('records/:id/review') review(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: ReviewCaseDto) { return this.svc.review(id, u.id, dto); }
  @Post('records/:id/ai-analysis') aiAnalysis(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.aiAnalysis(id, u.id); }

  @Get('records') listRecords(@CurrentUser() u: any, @Query('page', new ParseIntPipe({ optional: true })) page?: number, @Query('pageSize', new ParseIntPipe({ optional: true })) pageSize?: number, @Query('caseId', new ParseIntPipe({ optional: true })) caseId?: number) {
    return this.svc.listRecords(u.id, Math.max(1, page || 1), Math.min(50, Math.max(1, pageSize || 10)), caseId);
  }
  @Get('records/:id') recordDetail(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.recordDetail(id, u.id); }
  @Get(':id/records') caseRecords(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.caseRecords(id, u.id); }
}

/* ---------- Module ---------- */
@Module({
  imports: [TypeOrmModule.forFeature([CaseQuestion, CaseRecord, AiConfig])],
  controllers: [CasesController],
  providers: [CasesService],
})
export class CasesModule {}
