/**
 * TASK-013：论文训练与反馈
 *
 * 设计要点（对齐 docs/TASKS.md TASK-013 验收条件）：
 *  - 支持论文题目、提纲、正文、用时和版本记录（每次提交生成一条不可变记录，构成版本历史）。
 *  - 反馈覆盖切题、结构、架构术语、项目真实性、方案取舍、效果和字数/时间（AI 反馈含生成标识）。
 *  - AI 修改建议不会覆盖原稿：草稿（draft）与提交正文（content）分离，AI 反馈单独存 aiFeedback。
 *  - 限时训练：服务端从 startedAt 计算 usedSeconds（对齐 TASK-014 论文 120 分钟）。
 *  - 准入闸门：真题（source=real-exam）未人工核实（verifiedAt 为空）不进正式训练池，
 *    与 common.isCaseExamPoolEligible 同口径。
 */
import { Module, Controller, Get, Post, Patch, Delete, Body, Param, Query, Injectable, UseGuards, NotFoundException, BadRequestException, ForbiddenException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import { IsString, IsNumber, IsArray, IsOptional, IsInt, Min, Max, Length, ArrayMaxSize, ValidateNested, IsIn, IsBoolean } from 'class-validator';
import { Type } from 'class-transformer';
import { EssayQuestion, EssayRecord } from './entities';
import { JwtAuthGuard, CurrentUser, AIClient, aiEnvConfig, envAiClient, toArr, toJson, isCaseExamPoolEligible, REAL_EXAM_SOURCE } from './common';

/* ---------- DTO ---------- */
class OutlineItemDto {
  @IsString() @Length(0, 200) label: string;
  @IsString() @Length(0, 4000) content: string;
}

export class CreateEssayDto {
  @IsString() @Length(1, 200) title: string;
  @IsOptional() @IsString() @Length(0, 20) subject?: string;
  @IsOptional() @IsString() @Length(0, 40) setKey?: string;
  @IsOptional() @IsString() @Length(0, 10) year?: string;
  @IsOptional() @IsString() @Length(0, 10) session?: string;
  @IsOptional() @IsInt() @Min(0) @Max(50) orderIndex?: number;
  @IsOptional() @IsString() @Length(0, 8000) background?: string;
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @Length(0, 3000, { each: true }) requirements: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => OutlineItemDto) outline?: OutlineItemDto[];
  @IsOptional() @IsInt() @Min(1) @Max(200) maxScore?: number;
  @IsOptional() @IsInt() @Min(10) @Max(240) totalTimeMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(5) difficulty?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsIn(['manual', 'import', 'ai', REAL_EXAM_SOURCE]) source?: string;
  @IsOptional() @IsBoolean() aiGenerated?: boolean;
}

export class UpdateEssayDto {
  @IsOptional() @IsString() @Length(1, 200) title?: string;
  @IsOptional() @IsString() @Length(0, 20) subject?: string;
  @IsOptional() @IsString() @Length(0, 40) setKey?: string;
  @IsOptional() @IsString() @Length(0, 10) year?: string;
  @IsOptional() @IsString() @Length(0, 10) session?: string;
  @IsOptional() @IsInt() @Min(0) @Max(50) orderIndex?: number;
  @IsOptional() @IsString() @Length(0, 8000) background?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @Length(0, 3000, { each: true }) requirements?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => OutlineItemDto) outline?: OutlineItemDto[];
  @IsOptional() @IsInt() @Min(1) @Max(200) maxScore?: number;
  @IsOptional() @IsInt() @Min(10) @Max(240) totalTimeMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(5) difficulty?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) tags?: string[];
}

export class SaveDraftDto {
  @IsString() @Length(0, 20000) draft: string;
}

export class SubmitEssayDto {
  @IsString() @Length(0, 20000) content: string;
}

class SelfCheckItemDto {
  @IsInt() @Min(1) @Max(10) index: number;
  @IsBoolean() covered: boolean;
  @IsOptional() @IsString() @Length(0, 1000) note?: string;
}

export class SelfReviewDto {
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => SelfCheckItemDto) selfCheck: SelfCheckItemDto[];
  @IsOptional() @IsNumber() @Min(0) @Max(200) selfScore?: number;
}

export class ListEssayRecordsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) questionId?: number;
  @IsOptional() @IsIn(['in_progress', 'submitted', 'reviewed']) status?: string;
}

export class VerifyEssaysDto {
  @IsArray() @ArrayMaxSize(200) @IsInt({ each: true }) @Min(1, { each: true }) ids: number[];
  @IsOptional() @IsBoolean() verified?: boolean;
}

type EssaySnapshot = {
  title?: string;
  background?: string;
  requirements?: string[];
  outline?: OutlineItemDto[];
  maxScore?: number;
  totalTimeMinutes?: number;
  setKey?: string;
  year?: string;
  session?: string;
};

/* ---------- Service ---------- */
@Injectable()
export class EssaysService {
  constructor(
    @InjectRepository(EssayQuestion) private essays: Repository<EssayQuestion>,
    @InjectRepository(EssayRecord) private records: Repository<EssayRecord>,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  private countWords(text: string): number {
    return (text || '').replace(/\s+/g, '').length;
  }

  private stripOutline(snap: EssaySnapshot) {
    const { outline, ...rest } = snap;
    return rest;
  }

  private setLabel(e: Pick<EssayQuestion, 'year' | 'session' | 'setKey'>): string {
    const term = e.session === 'h1' ? '上半年' : e.session === 'h2' ? '下半年' : (e.session || '');
    if (e.year) return `${e.year}${term}`;
    return e.setKey || '未分套';
  }

  private async assertOwner(e: EssayQuestion | null, userId: number, role: string) {
    if (!e) throw new NotFoundException('论文题不存在');
    if (role !== 'admin' && e.ownerId !== userId) throw new ForbiddenException('无权修改此论文题');
    return e;
  }

  async create(userId: number, role: string, dto: CreateEssayDto) {
    if (role !== 'admin') throw new ForbiddenException('仅管理员可创建论文题');
    if (!dto.requirements?.length) throw new BadRequestException('至少需要一条写作要求');
    const e = await this.essays.save(this.essays.create({
      title: dto.title,
      subject: dto.subject || '系统架构设计师',
      setKey: dto.setKey || '',
      year: dto.year || '',
      session: dto.session || '',
      orderIndex: dto.orderIndex || 0,
      background: dto.background || '',
      requirementsJson: JSON.stringify(dto.requirements),
      outlineJson: JSON.stringify(dto.outline || []),
      maxScore: dto.maxScore || 75,
      totalTimeMinutes: dto.totalTimeMinutes || 120,
      difficulty: dto.difficulty || 3,
      tags: JSON.stringify(dto.tags || []),
      source: dto.source || 'manual',
      aiGenerated: dto.aiGenerated ? 1 : 0,
      ownerId: userId,
    }));
    return { id: e.id, title: e.title, requirementCount: dto.requirements.length };
  }

  async summary(role: string) {
    if (role !== 'admin') throw new ForbiddenException('仅管理员可查看专项题库汇总');
    return { questionCount: await this.essays.countBy({ subject: '系统架构设计师' }) };
  }

  /** 套题列表：按 setKey 分组（同一年场次多个论题共享一套） */
  async listSets(userId: number, page: number, pageSize: number, q?: string, subject?: string) {
    const qb = this.essays.createQueryBuilder('e').select([
      'e.id', 'e.title', 'e.setKey', 'e.year', 'e.session', 'e.orderIndex',
      'e.maxScore', 'e.totalTimeMinutes', 'e.difficulty', 'e.tags',
      'e.source', 'e.aiGenerated', 'e.verifiedAt', 'e.createdAt',
    ]);
    if (q) qb.andWhere('(e.title LIKE :q OR e.setKey LIKE :q OR e.year LIKE :q)', { q: `%${q}%` });
    // 「我的考试」按考试线过滤（TASK-023）：与 GET /cases 同口径，防将来其他线接入论文题
    if (subject) qb.andWhere('e.subject = :subject', { subject });
    qb.orderBy('e.setKey', 'DESC').addOrderBy('e.orderIndex', 'ASC');
    const all = await qb.getMany();

    const groups = new Map<string, EssayQuestion[]>();
    for (const e of all) {
      const key = e.setKey || `single-${e.id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(e);
    }
    const setList = [...groups.entries()].map(([setKey, arr]) => ({
      setKey,
      year: arr[0].year,
      session: arr[0].session,
      label: this.setLabel(arr[0]),
      topics: arr,
    }));
    const total = setList.length;
    const pageSets = setList.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize);

    const qids = pageSets.flatMap(s => s.topics.map(t => t.id));
    const userRecords = qids.length
      ? await this.records.find({ where: { userId, questionId: In(qids) }, order: { id: 'DESC' } })
      : [];
    const activity = new Map<number, { count: number; latest: EssayRecord }>();
    for (const r of userRecords) {
      const cur = activity.get(r.questionId);
      if (cur) cur.count += 1;
      else activity.set(r.questionId, { count: 1, latest: r });
    }

    return {
      items: pageSets.map(s => ({
        setKey: s.setKey,
        label: s.label,
        year: s.year,
        session: s.session,
        topicCount: s.topics.length,
        topics: s.topics.map(t => {
          const act = activity.get(t.id);
          return {
            id: t.id, title: t.title, orderIndex: t.orderIndex,
            maxScore: t.maxScore, totalTimeMinutes: t.totalTimeMinutes, difficulty: t.difficulty,
            tags: toArr(t.tags), source: t.source, verified: !!t.verifiedAt,
            poolEligible: isCaseExamPoolEligible(t),
            attemptCount: act?.count || 0,
            latestRecord: act ? {
              recordId: act.latest.id, attemptNumber: act.latest.attemptNumber,
              status: act.latest.status, wordCount: act.latest.wordCount,
              usedSeconds: act.latest.usedSeconds, submittedAt: act.latest.submittedAt,
            } : null,
          };
        }),
      })),
      total,
    };
  }

  async get(id: number, userId: number, role: string, full?: boolean) {
    const e = await this.essays.findOneBy({ id });
    if (!e) throw new NotFoundException('论文题不存在');
    const showFull = full && (role === 'admin' || e.ownerId === userId);
    return {
      id: e.id, title: e.title, subject: e.subject,
      setKey: e.setKey, year: e.year, session: e.session, orderIndex: e.orderIndex,
      background: e.background,
      requirements: toArr(e.requirementsJson),
      // 参考提纲：默认隐藏（对齐案例题“得分点提交后可见”的克制口径），full=true 时展示
      outline: showFull ? toArr(e.outlineJson) : undefined,
      maxScore: e.maxScore, totalTimeMinutes: e.totalTimeMinutes, difficulty: e.difficulty,
      tags: toArr(e.tags), source: e.source, verified: !!e.verifiedAt,
      poolEligible: isCaseExamPoolEligible(e), createdAt: e.createdAt,
    };
  }

  async update(id: number, userId: number, role: string, dto: UpdateEssayDto) {
    const e = await this.assertOwner(await this.essays.findOneBy({ id }), userId, role);
    if (dto.requirements) {
      if (!dto.requirements.length) throw new BadRequestException('至少需要一条写作要求');
      e.requirementsJson = JSON.stringify(dto.requirements);
    }
    if (dto.outline !== undefined) e.outlineJson = JSON.stringify(dto.outline);
    if (dto.title !== undefined) e.title = dto.title;
    if (dto.subject !== undefined) e.subject = dto.subject;
    if (dto.setKey !== undefined) e.setKey = dto.setKey;
    if (dto.year !== undefined) e.year = dto.year;
    if (dto.session !== undefined) e.session = dto.session;
    if (dto.orderIndex !== undefined) e.orderIndex = dto.orderIndex;
    if (dto.background !== undefined) e.background = dto.background;
    if (dto.maxScore !== undefined) e.maxScore = dto.maxScore;
    if (dto.totalTimeMinutes !== undefined) e.totalTimeMinutes = dto.totalTimeMinutes;
    if (dto.difficulty !== undefined) e.difficulty = dto.difficulty;
    if (dto.tags !== undefined) e.tags = JSON.stringify(dto.tags);
    await this.essays.save(e);
    return { id: e.id };
  }

  async remove(id: number, userId: number, role: string) {
    const e = await this.assertOwner(await this.essays.findOneBy({ id }), userId, role);
    await this.essays.remove(e);
    return { ok: true };
  }

  /**
   * 批量核实/取消核实论文题（准入闸门，与 banks.verifyQuestions 同口径）。
   * 仅管理员；作用对象为真题与 AI 生成题；来源标识保持。
   */
  async verifyEssays(userId: number, role: string, dto: VerifyEssaysDto) {
    if (role !== 'admin') throw new ForbiddenException('仅管理员可核实论文题');
    const ids = [...new Set((Array.isArray(dto.ids) ? dto.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw new BadRequestException('未指定论文题');
    if (ids.length > 200) throw new BadRequestException('单次最多核实 200 道论文题');
    const verified = dto.verified !== false;
    const verifiedAt = verified ? new Date() : null;
    const realRes = await this.essays.update({ source: REAL_EXAM_SOURCE, id: In(ids) }, { verifiedAt: verifiedAt as any });
    const aiRes = await this.essays.update({ aiGenerated: 1, id: In(ids) }, { verifiedAt: verifiedAt as any });
    return { ok: true, verified, changed: (realRes.affected || 0) + (aiRes.affected || 0) };
  }

  /** 开始（或续接）一次论文作答；快照不可变，幂等复用未提交记录 */
  async start(questionId: number, userId: number) {
    const e = await this.essays.findOneBy({ id: questionId });
    if (!e) throw new NotFoundException('论文题不存在');
    let rec = await this.records.findOneBy({ questionId, userId, status: 'in_progress' });
    if (!rec) {
      const attemptNumber = (await this.records.countBy({ questionId, userId })) + 1;
      const snapshot: EssaySnapshot = {
        title: e.title, background: e.background,
        requirements: toArr(e.requirementsJson), outline: toArr(e.outlineJson),
        maxScore: e.maxScore, totalTimeMinutes: e.totalTimeMinutes,
        setKey: e.setKey, year: e.year, session: e.session,
      };
      rec = await this.records.save(this.records.create({
        questionId, userId, snapshotJson: JSON.stringify(snapshot),
        attemptNumber, version: attemptNumber, startedAt: new Date(), status: 'in_progress', draft: '',
      }));
    }
    const snap = toJson(rec.snapshotJson, {}) as EssaySnapshot;
    return {
      recordId: rec.id, attemptNumber: rec.attemptNumber,
      title: snap.title, background: snap.background,
      requirements: snap.requirements || [], maxScore: snap.maxScore,
      totalTimeMinutes: snap.totalTimeMinutes, startedAt: rec.startedAt,
      draft: rec.draft || '', // 续写：返回已保存草稿，避免丢失
    };
  }

  async saveDraft(recordId: number, userId: number, dto: SaveDraftDto) {
    const rec = await this.records.findOneBy({ id: recordId, userId });
    if (!rec) throw new NotFoundException('作答记录不存在');
    if (rec.status !== 'in_progress') throw new BadRequestException('已提交记录不可再改草稿');
    rec.draft = dto.draft;
    rec.wordCount = this.countWords(dto.draft);
    await this.records.save(rec);
    return { recordId: rec.id, wordCount: rec.wordCount, savedAt: new Date() };
  }

  async submit(recordId: number, userId: number, dto: SubmitEssayDto) {
    const rec = await this.records.findOneBy({ id: recordId, userId });
    if (!rec) throw new NotFoundException('作答记录不存在');
    if (rec.status !== 'in_progress') throw new BadRequestException('该记录已提交，不可重复提交');
    const content = dto.content ?? '';
    if (!content.trim()) throw new BadRequestException('正文不能为空');
    const usedSeconds = rec.startedAt ? Math.round((Date.now() - new Date(rec.startedAt).getTime()) / 1000) : 0;
    rec.content = content; // 提交即冻结
    rec.wordCount = this.countWords(content);
    rec.usedSeconds = usedSeconds;
    rec.submittedAt = new Date();
    rec.status = 'submitted';
    rec.version = rec.attemptNumber;
    await this.records.save(rec);
    const snap = toJson(rec.snapshotJson, {}) as EssaySnapshot;
    return {
      recordId: rec.id, status: rec.status, version: rec.version,
      attemptNumber: rec.attemptNumber, wordCount: rec.wordCount, usedSeconds,
      submittedAt: rec.submittedAt, maxScore: snap.maxScore,
      title: snap.title, requirements: snap.requirements || [],
    };
  }

  /** 逐条写作要求自评；保存后不可重复覆盖（历史记录不可漂移） */
  async selfReview(recordId: number, userId: number, dto: SelfReviewDto) {
    const rec = await this.records.findOneBy({ id: recordId, userId });
    if (!rec) throw new NotFoundException('作答记录不存在');
    if (rec.status === 'in_progress') throw new BadRequestException('请先提交正文再自评');
    if (rec.status === 'reviewed') throw new BadRequestException('自评已保存，历史记录不可重复覆盖');
    const snap = toJson(rec.snapshotJson, {}) as EssaySnapshot;
    const reqCount = (snap.requirements || []).length;
    const seen = new Set<number>();
    for (const item of dto.selfCheck) {
      if (item.index < 1 || item.index > reqCount) throw new BadRequestException(`写作要求 ${item.index} 不存在`);
      if (seen.has(item.index)) throw new BadRequestException(`写作要求 ${item.index} 重复自评`);
      seen.add(item.index);
    }
    const maxScore = Number(snap.maxScore || 0);
    if (dto.selfScore != null && dto.selfScore > maxScore) throw new BadRequestException('自评得分不能超过满分');
    const updated = await this.records.createQueryBuilder()
      .update(EssayRecord)
      .set({
        selfCheckJson: JSON.stringify(dto.selfCheck),
        selfScore: (dto.selfScore ?? 0) as any,
        reviewedAt: new Date(),
        status: 'reviewed',
      })
      .where('id = :recordId AND userId = :userId AND status = :status', { recordId, userId, status: 'submitted' })
      .execute();
    if (!updated.affected) throw new BadRequestException('记录状态已变化，请刷新后查看');
    return { recordId: rec.id, status: 'reviewed', selfScore: dto.selfScore ?? 0, maxScore };
  }

  async recordDetail(recordId: number, userId: number) {
    const rec = await this.records.findOneBy({ id: recordId, userId });
    if (!rec) throw new NotFoundException('作答记录不存在');
    const snap = toJson(rec.snapshotJson, {}) as EssaySnapshot;
    const submitted = rec.status !== 'in_progress';
    return {
      recordId: rec.id, questionId: rec.questionId, status: rec.status,
      attemptNumber: rec.attemptNumber, version: rec.version,
      wordCount: rec.wordCount, usedSeconds: rec.usedSeconds,
      startedAt: rec.startedAt, submittedAt: rec.submittedAt, reviewedAt: rec.reviewedAt,
      selfScore: rec.selfScore, maxScore: snap.maxScore,
      title: snap.title, background: snap.background,
      requirements: snap.requirements || [],
      // 参考提纲：提交后可见（对齐案例题）
      outline: submitted ? (snap.outline || []) : undefined,
      draft: rec.draft || '',
      content: submitted ? rec.content : '',
      selfCheck: toArr(rec.selfCheckJson),
      aiFeedback: rec.aiFeedback ? toJson(rec.aiFeedback, null) : null,
      createdAt: rec.createdAt,
    };
  }

  async listRecords(userId: number, page: number, pageSize: number, questionId?: number, status?: string) {
    const qb = this.records.createQueryBuilder('r').where('r.userId = :userId', { userId });
    if (questionId) qb.andWhere('r.questionId = :questionId', { questionId });
    if (status) qb.andWhere('r.status = :status', { status });
    qb.orderBy('r.id', 'DESC').skip((page - 1) * pageSize).take(pageSize);
    const [items, total] = await qb.getManyAndCount();
    const qids = [...new Set(items.map(r => r.questionId))];
    const qMap = new Map((qids.length
      ? await this.essays.find({ where: { id: In(qids) }, select: ['id', 'title'] })
      : []).map(e => [e.id, e.title]));
    return {
      items: items.map(r => {
        const snap = toJson(r.snapshotJson, {}) as EssaySnapshot;
        return {
          recordId: r.id, questionId: r.questionId,
          title: qMap.get(r.questionId) || snap.title || '历史论文',
          attemptNumber: r.attemptNumber, version: r.version, status: r.status,
          wordCount: r.wordCount, usedSeconds: r.usedSeconds,
          selfScore: r.selfScore, maxScore: snap.maxScore,
          submittedAt: r.submittedAt, createdAt: r.createdAt,
        };
      }),
      total,
    };
  }

  async questionRecords(questionId: number, userId: number) {
    const items = await this.records.find({ where: { questionId, userId }, order: { attemptNumber: 'ASC' } });
    return {
      items: items.map(r => ({
        recordId: r.id, attemptNumber: r.attemptNumber, version: r.version, status: r.status,
        wordCount: r.wordCount, usedSeconds: r.usedSeconds, selfScore: r.selfScore,
        submittedAt: r.submittedAt,
      })),
    };
  }

  private getAiClient(): AIClient {
    // #12 配置收敛：唯一来源 backend/.env（共享 envAiClient，不再读 DB 配置）
    return envAiClient();
  }

  /**
   * AI 点评：不覆盖原稿（正文单独存 content），反馈存 aiFeedback，含 model/generatedAt 生成标识。
   * 覆盖切题、结构、架构术语、项目真实性、方案取舍、效果、字数/时间（TASK-013 验收）。
   */
  async aiFeedback(recordId: number, userId: number) {
    const rec = await this.records.findOneBy({ id: recordId, userId });
    if (!rec) throw new NotFoundException('作答记录不存在');
    if (rec.status === 'in_progress') throw new BadRequestException('请先提交正文再请求 AI 点评');
    if (rec.aiFeedback) throw new BadRequestException('AI 点评已存在，不会覆盖历史结果');
    const snap = toJson(rec.snapshotJson, {}) as EssaySnapshot;
    const ai = this.getAiClient();
    const requirements = (snap.requirements || []).map((r, i) => `${i + 1}. ${r}`).join('\n');
    const prompt = [
      `你是系统架构设计师考试的论文阅卷专家。请评审以下论文，只做点评与建议，不得替考生改写或代写正文。`,
      `【论题】${snap.title}`,
      `【写作要求】\n${requirements}`,
      `【正文字数】${rec.wordCount}；【用时】${Math.round(rec.usedSeconds / 60)} 分钟（限时 ${snap.totalTimeMinutes} 分钟）`,
      `【考生正文】\n${rec.content}`,
      `\n请返回严格 JSON：{"summary":"整体评价（150字内）","scores":{"relevance":0-100,"structure":0-100,"terminology":0-100,"projectTruth":0-100,"tradeoff":0-100,"effect":0-100},"requirements":[{"index":1,"covered":true,"comment":"是否切题、是否说清"}],"issues":["主要问题"],"suggestions":["改进建议"],"wordTimeAdvice":"字数与用时建议"}`,
      `其中 relevance=切题、structure=结构、terminology=架构术语、projectTruth=项目真实性、tradeoff=方案取舍、effect=效果量化。`,
    ].join('\n');
    const result = await ai.chatJSON(
      [{ role: 'system', content: '你是严谨的考试论文阅卷专家，只输出 JSON。AI 反馈仅供参考，不作为最终成绩。' },
       { role: 'user', content: prompt }],
      { temperature: 0.4, maxTokens: 3072 },
    );
    const stored = JSON.stringify({ model: aiEnvConfig().model, generatedAt: new Date().toISOString(), analysis: result });
    const updated = await this.records.createQueryBuilder()
      .update(EssayRecord)
      .set({ aiFeedback: stored })
      .where('id = :recordId AND userId = :userId AND aiFeedback IS NULL', { recordId, userId })
      .execute();
    if (!updated.affected) throw new BadRequestException('AI 点评已存在，不会覆盖历史结果');
    return toJson(stored, null);
  }
}

/* ---------- Controller ---------- */
@UseGuards(JwtAuthGuard)
@Controller('essays')
export class EssaysController {
  constructor(private svc: EssaysService) {}

  @Post() create(@CurrentUser() u: any, @Body() dto: CreateEssayDto) { return this.svc.create(u.id, u.role, dto); }

  // 静态路由必须声明在动态 :id 之前
  @Get('summary') summary(@CurrentUser() u: any) { return this.svc.summary(u.role); }
  @Get('sets') listSets(@CurrentUser() u: any, @Query('page', new ParseIntPipe({ optional: true })) page?: number, @Query('pageSize', new ParseIntPipe({ optional: true })) pageSize?: number, @Query('q') q?: string, @Query('subject') subject?: string) {
    return this.svc.listSets(u.id, Math.max(1, page || 1), Math.min(50, Math.max(1, pageSize || 10)), q, subject);
  }
  @Get('records') listRecords(@CurrentUser() u: any, @Query() query: ListEssayRecordsQueryDto) {
    return this.svc.listRecords(u.id, query.page || 1, query.pageSize || 10, query.questionId, query.status);
  }
  @Get('records/:id') recordDetail(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.recordDetail(id, u.id); }
  @Post('records/:id/draft') saveDraft(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: SaveDraftDto) { return this.svc.saveDraft(id, u.id, dto); }
  @Post('records/:id/submit') submit(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: SubmitEssayDto) { return this.svc.submit(id, u.id, dto); }
  @Post('records/:id/self-review') selfReview(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: SelfReviewDto) { return this.svc.selfReview(id, u.id, dto); }
  @Post('records/:id/ai-feedback') aiFeedback(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.aiFeedback(id, u.id); }
  @Post('verify') verify(@CurrentUser() u: any, @Body() dto: VerifyEssaysDto) { return this.svc.verifyEssays(u.id, u.role, dto); }

  @Get(':id') get(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Query('full') full?: string) {
    return this.svc.get(id, u.id, u.role, full === 'true');
  }
  @Patch(':id') update(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateEssayDto) { return this.svc.update(id, u.id, u.role, dto); }
  @Delete(':id') remove(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.remove(id, u.id, u.role); }
  @Post(':id/start') start(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.start(id, u.id); }
  @Get(':id/records') questionRecords(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.questionRecords(id, u.id); }
}

/* ---------- Module ---------- */
@Module({
  imports: [TypeOrmModule.forFeature([EssayQuestion, EssayRecord])],
  controllers: [EssaysController],
  providers: [EssaysService],
})
export class EssaysModule {}
