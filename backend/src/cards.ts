/**
 * TASK-009：架构决策训练卡
 *
 * 学习闭环：场景/问题（含约束、质量属性、候选方案）→ 用户先作答（选择+理由）
 * → 服务端保存后才揭示 参考决策/理由权衡/参考来源/重新评估条件 → 复盘遗漏类型 → 历史对比。
 * 训练卡为用户私域数据（ownerId 隔离，无共享）；verifiedAt 为人工确认闸门：
 * 草稿仅 owner 可见全文（供确认核对），已确认卡在本人首次作答前不返回答案字段。
 */
import { Module, Controller, Get, Post, Patch, Delete, Body, Param, Query, Injectable, UseGuards, NotFoundException, BadRequestException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import { IsString, IsArray, IsOptional, IsInt, Min, Max, Length, ArrayMinSize, ArrayMaxSize, ValidateNested, IsIn } from 'class-validator';
import { Type } from 'class-transformer';
import { DecisionCard, DecisionCardAttempt } from './entities';
import { JwtAuthGuard, CurrentUser, toArr } from './common';

/* ---------- 遗漏类型（决策训练口径，TASK-009；与案例复盘的 MissedType 语义部分重叠但独立定义） ---------- */
export const CardMissedType = {
  KNOWLEDGE_GAP: '知识不会',
  CONSTRAINT_MISSED: '约束遗漏',
  QUALITY_MISSED: '质量属性遗漏',
  CANDIDATES_NARROW: '候选方案考虑不全',
  TRADEOFF_WEAK: '取舍理由不足',
  REEVALUATION_MISSED: '重新评估条件未想到',
} as const;
export const CardMissedTypeList = Object.values(CardMissedType);

/* ---------- DTO ---------- */
class CandidateDto {
  @IsString() @Length(1, 50) name: string;
  @IsOptional() @IsString() @Length(0, 500) description?: string;
}

export class CreateCardDto {
  @IsString() @Length(1, 100) title: string;
  @IsString() @Length(1, 2000) scenario: string;
  @IsOptional() @IsString() @Length(0, 1000) constraints?: string;
  @IsOptional() @IsString() @Length(0, 1000) qualityAttributes?: string;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => CandidateDto)
  candidates: CandidateDto[];
  @IsInt() @Min(0) @Max(5) decisionIndex: number;
  @IsString() @Length(1, 2000) tradeoffs: string;
  @IsOptional() @IsString() @Length(0, 200) reference?: string;
  @IsString() @Length(1, 2000) reevaluation: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @IsString({ each: true }) @Length(1, 30, { each: true })
  tags: string[]; // tags[0] = 一级知识域（与练习/统计口径一致）
  @IsOptional() @IsInt() @Min(1) relatedCaseId?: number;
  @IsOptional() @IsString() @Length(0, 200) relatedMaterial?: string;
}

export class UpdateCardDto {
  @IsOptional() @IsString() @Length(1, 100) title?: string;
  @IsOptional() @IsString() @Length(1, 2000) scenario?: string;
  @IsOptional() @IsString() @Length(0, 1000) constraints?: string;
  @IsOptional() @IsString() @Length(0, 1000) qualityAttributes?: string;
  @IsOptional() @IsArray() @ArrayMinSize(2) @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => CandidateDto) candidates?: CandidateDto[];
  @IsOptional() @IsInt() @Min(0) @Max(5) decisionIndex?: number;
  @IsOptional() @IsString() @Length(1, 2000) tradeoffs?: string;
  @IsOptional() @IsString() @Length(0, 200) reference?: string;
  @IsOptional() @IsString() @Length(1, 2000) reevaluation?: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @IsString({ each: true }) @Length(1, 30, { each: true }) tags?: string[];
  @IsOptional() @IsInt() @Min(1) relatedCaseId?: number;
  @IsOptional() @IsString() @Length(0, 200) relatedMaterial?: string;
}

export class AttemptCardDto {
  @IsInt() @Min(0) chosenIndex: number;
  @IsString() @Length(1, 2000) reasoning: string;
}

export class ReviewAttemptDto {
  @IsArray() @ArrayMaxSize(6) @IsIn(CardMissedTypeList, { each: true }) missedTypes: string[];
  @IsOptional() @IsString() @Length(0, 500) missedNotes?: string;
}

export class VerifyCardsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsInt({ each: true }) ids: number[];
}

/* ---------- Service ---------- */
@Injectable()
export class CardsService {
  constructor(
    @InjectRepository(DecisionCard) private cards: Repository<DecisionCard>,
    @InjectRepository(DecisionCardAttempt) private attempts: Repository<DecisionCardAttempt>,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  /** 私有资源：不存在与他人卡片同响应 404，不泄露存在性 */
  private async assertOwner(id: number, userId: number): Promise<DecisionCard> {
    const card = await this.cards.findOneBy({ id });
    if (!card || card.ownerId !== userId) throw new NotFoundException('训练卡不存在');
    return card;
  }

  private checkDecisionIndex(candidates: any[], decisionIndex: number) {
    if (!Number.isInteger(decisionIndex) || decisionIndex < 0 || decisionIndex >= candidates.length) {
      throw new BadRequestException('decisionIndex 必须指向候选方案之一');
    }
  }

  async create(userId: number, dto: CreateCardDto) {
    this.checkDecisionIndex(dto.candidates, dto.decisionIndex);
    const card = await this.cards.save(this.cards.create({
      title: dto.title.trim(), scenario: dto.scenario, constraints: dto.constraints || '',
      qualityAttributes: dto.qualityAttributes || '', candidatesJson: JSON.stringify(dto.candidates),
      decisionIndex: dto.decisionIndex, tradeoffs: dto.tradeoffs, reference: dto.reference || '',
      reevaluation: dto.reevaluation, tags: JSON.stringify(dto.tags || []),
      relatedCaseId: dto.relatedCaseId ?? null, relatedMaterial: dto.relatedMaterial || null,
      source: 'manual', ownerId: userId, // 来源标识由服务端控制；adr 来源仅由导入脚本写入
    }));
    return { id: card.id };
  }

  async list(userId: number, q: { status?: string; domain?: string }) {
    if (q.status && !['draft', 'verified'].includes(q.status)) throw new BadRequestException('status 仅支持 draft/verified');
    if (q.domain && !/^[^"'\\%_]{1,50}$/.test(q.domain)) throw new BadRequestException('domain 参数不合法');
    const qb = this.cards.createQueryBuilder('c').where('c.ownerId = :uid', { uid: userId });
    if (q.status === 'draft') qb.andWhere('c.verifiedAt IS NULL');
    if (q.status === 'verified') qb.andWhere('c.verifiedAt IS NOT NULL');
    const rows = await qb.orderBy('c.updatedAt', 'DESC').getMany();
    const filtered = q.domain ? rows.filter(c => (toArr(c.tags)[0] || '') === q.domain) : rows;
    const ids = filtered.map(c => c.id);
    const attemptRows = ids.length ? await this.attempts.find({ where: { cardId: In(ids), userId } }) : [];
    const byCard = new Map<number, { count: number; last: Date | null }>();
    for (const a of attemptRows) {
      const cur = byCard.get(a.cardId) || { count: 0, last: null };
      cur.count += 1;
      if (!cur.last || new Date(a.createdAt) > cur.last) cur.last = new Date(a.createdAt);
      byCard.set(a.cardId, cur);
    }
    return filtered.map(c => ({
      id: c.id, title: c.title, tags: toArr(c.tags), source: c.source, reference: c.reference,
      verifiedAt: c.verifiedAt, isDraft: c.verifiedAt === null,
      relatedCaseId: c.relatedCaseId, relatedMaterial: c.relatedMaterial,
      candidateCount: toArr(c.candidatesJson).length,
      attemptCount: byCard.get(c.id)?.count || 0,
      lastAttemptAt: byCard.get(c.id)?.last || null,
    }));
  }

  /** 详情：草稿(owner 核对用)与已练过的卡返回全文；已确认未练的卡不返回答案字段 */
  async get(id: number, userId: number) {
    const card = await this.assertOwner(id, userId);
    const attempts = await this.attempts.find({ where: { cardId: id, userId }, order: { attemptNumber: 'DESC' } });
    const revealed = card.verifiedAt === null || attempts.length > 0;
    const candidates = toArr(card.candidatesJson);
    return {
      id: card.id, title: card.title, scenario: card.scenario, constraints: card.constraints,
      qualityAttributes: card.qualityAttributes, candidates,
      decisionIndex: revealed ? card.decisionIndex : undefined,
      decisionName: revealed ? String(candidates[card.decisionIndex]?.name || '') : undefined,
      tradeoffs: revealed ? card.tradeoffs : undefined,
      reference: revealed ? card.reference : undefined,
      reevaluation: revealed ? card.reevaluation : undefined,
      tags: toArr(card.tags), relatedCaseId: card.relatedCaseId, relatedMaterial: card.relatedMaterial,
      source: card.source, verifiedAt: card.verifiedAt, isDraft: card.verifiedAt === null, revealed,
      attempts: attempts.map(a => ({
        id: a.id, attemptNumber: a.attemptNumber, chosenIndex: a.chosenIndex, chosenName: a.chosenName,
        reasoning: a.reasoning, missedTypes: toArr(a.missedTypesJson), missedNotes: a.missedNotes,
        reviewedAt: a.reviewedAt, createdAt: a.createdAt,
      })),
    };
  }

  async update(id: number, userId: number, dto: UpdateCardDto) {
    const card = await this.assertOwner(id, userId);
    if (dto.candidates) card.candidatesJson = JSON.stringify(dto.candidates);
    if (dto.decisionIndex !== undefined) card.decisionIndex = dto.decisionIndex;
    // 候选数量变更后，原 decisionIndex 可能越界，合并后统一校验
    this.checkDecisionIndex(toArr(card.candidatesJson), card.decisionIndex);
    if (dto.title !== undefined) card.title = dto.title;
    if (dto.scenario !== undefined) card.scenario = dto.scenario;
    if (dto.constraints !== undefined) card.constraints = dto.constraints;
    if (dto.qualityAttributes !== undefined) card.qualityAttributes = dto.qualityAttributes;
    if (dto.tradeoffs !== undefined) card.tradeoffs = dto.tradeoffs;
    if (dto.reference !== undefined) card.reference = dto.reference;
    if (dto.reevaluation !== undefined) card.reevaluation = dto.reevaluation;
    if (dto.tags !== undefined) card.tags = JSON.stringify(dto.tags);
    if (dto.relatedCaseId !== undefined) card.relatedCaseId = dto.relatedCaseId;
    if (dto.relatedMaterial !== undefined) card.relatedMaterial = dto.relatedMaterial;
    await this.cards.save(card);
    return { id: card.id };
  }

  async remove(id: number, userId: number) {
    await this.assertOwner(id, userId);
    await this.dataSource.transaction(async m => {
      await m.getRepository(DecisionCardAttempt).delete({ cardId: id });
      await m.getRepository(DecisionCard).delete({ id });
    });
    return { ok: true };
  }

  /** 批量人工确认/取消（仅本人的卡）；已练历史不受影响 */
  async verify(userId: number, dto: VerifyCardsDto, confirm: boolean) {
    const ids = [...new Set(dto.ids.map(Number).filter(n => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw new BadRequestException('未指定训练卡');
    const res = await this.cards.update({ ownerId: userId, id: In(ids) }, confirm ? { verifiedAt: new Date() } : { verifiedAt: null });
    return { ok: true, affected: res.affected || 0 };
  }

  /** 先作答：仅已确认卡；事务内递增 attemptNumber；保存后才返回参考结论 */
  async attempt(cardId: number, userId: number, dto: AttemptCardDto) {
    const card = await this.assertOwner(cardId, userId);
    if (!card.verifiedAt) throw new BadRequestException('训练卡尚未人工确认，暂不能作答');
    const candidates = toArr(card.candidatesJson);
    if (!Number.isInteger(dto.chosenIndex) || dto.chosenIndex < 0 || dto.chosenIndex >= candidates.length) {
      throw new BadRequestException('chosenIndex 必须指向候选方案之一');
    }
    const chosenName = String(candidates[dto.chosenIndex]?.name || '');
    const created = await this.dataSource.transaction(async m => {
      const repo = m.getRepository(DecisionCardAttempt);
      const attemptNumber = (await repo.countBy({ cardId, userId })) + 1;
      return repo.save(repo.create({ cardId, userId, attemptNumber, chosenIndex: dto.chosenIndex, chosenName, reasoning: dto.reasoning }));
    });
    return {
      attemptId: created.id, attemptNumber: created.attemptNumber, chosenIndex: dto.chosenIndex, chosenName,
      decisionIndex: card.decisionIndex,
      decisionName: String(candidates[card.decisionIndex]?.name || ''),
      tradeoffs: card.tradeoffs, reference: card.reference, reevaluation: card.reevaluation,
      isConsistent: dto.chosenIndex === card.decisionIndex,
    };
  }

  /** 复盘：一次作答只允许一次复盘提交 */
  async reviewAttempt(cardId: number, attemptId: number, userId: number, dto: ReviewAttemptDto) {
    await this.assertOwner(cardId, userId);
    const attempt = await this.attempts.findOneBy({ id: attemptId, cardId, userId });
    if (!attempt) throw new NotFoundException('作答记录不存在');
    if (attempt.reviewedAt) throw new BadRequestException('该作答已复盘，不可重复提交');
    attempt.missedTypesJson = JSON.stringify(dto.missedTypes || []);
    attempt.missedNotes = dto.missedNotes || null;
    attempt.reviewedAt = new Date();
    await this.attempts.save(attempt);
    return { attemptId: attempt.id, reviewedAt: attempt.reviewedAt };
  }
}

/* ---------- Controller ---------- */
@UseGuards(JwtAuthGuard)
@Controller('cards')
export class CardsController {
  constructor(private svc: CardsService) {}

  @Post() create(@CurrentUser() u: any, @Body() dto: CreateCardDto) { return this.svc.create(u.id, dto); }
  @Get() list(@CurrentUser() u: any, @Query() q: { status?: string; domain?: string }) { return this.svc.list(u.id, q || {}); }
  @Post('verify') verify(@CurrentUser() u: any, @Body() dto: VerifyCardsDto) { return this.svc.verify(u.id, dto, true); }
  @Post('unverify') unverify(@CurrentUser() u: any, @Body() dto: VerifyCardsDto) { return this.svc.verify(u.id, dto, false); }
  @Get(':id') get(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.get(id, u.id); }
  @Patch(':id') update(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCardDto) { return this.svc.update(id, u.id, dto); }
  @Delete(':id') remove(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.remove(id, u.id); }
  @Post(':id/attempts') attempt(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: AttemptCardDto) { return this.svc.attempt(id, u.id, dto); }
  @Post(':id/attempts/:attemptId/review') review(
    @CurrentUser() u: any,
    @Param('id', ParseIntPipe) id: number,
    @Param('attemptId', ParseIntPipe) attemptId: number,
    @Body() dto: ReviewAttemptDto,
  ) { return this.svc.reviewAttempt(id, attemptId, u.id, dto); }
}

/* ---------- Module ---------- */
@Module({
  imports: [TypeOrmModule.forFeature([DecisionCard, DecisionCardAttempt])],
  controllers: [CardsController],
  providers: [CardsService],
})
export class CardsModule {}
