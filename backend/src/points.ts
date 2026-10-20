import { Module, Controller, Get, Post, Body, Param, Query, Injectable, UseGuards, BadRequestException, NotFoundException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, EntityManager, DataSource, Not } from 'typeorm';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { User, QuestionBank, Question, PointLog, BankUnlock } from './entities';
import { JwtAuthGuard, CurrentUser } from './common';

/* ---------------- 积分规则（算法版本化：AGENTS.md 算法变化须注明版本 + 固定样例测试） ---------------- */
export const POINT_RULES_V1 = {
  version: 1,
  /** 题目审核通过（verifiedAt 由空落值）给上传者 +1 分/题 */
  perQuestionVerified: 1,
  /** 兑换比例配置：兑换按题库定价（QuestionBank.exchangePoints）扣分，比例留待定；本轮仅实现题库兑换 */
  exchangeRatioNote: '兑换比例按题库定价直接扣分，数值由题库所有者设置',
} as const;

/** 权益扩展点（本轮不实现具体权益，仅占位枚举，避免后续改表） */
export const ENTITLEMENT_TYPES = ['entitlement'] as const;

export const POINT_REF = { QUESTION_VERIFY: 'question-verify', BANK_EXCHANGE: 'bank-exchange', ENTITLEMENT: 'entitlement' } as const;

/**
 * 题目核实通过积分发放（需求5）：+1 分给上传者，幂等。
 * 幂等键：point_logs 中 (userId, refType='question-verify', refId=题id) 已存在则不重复发放；
 * 取消核实不回扣积分，重新核实也不再发放（同一题终身只发一次）。
 * 须在调用方事务内执行（与 verifiedAt 落值同事务）。
 */
export async function awardQuestionVerifyPoints(manager: EntityManager, q: Question, bank: QuestionBank | null): Promise<boolean> {
  const uploaderId = q.createdBy ?? bank?.ownerId ?? null;
  if (!uploaderId) return false; // 无贡献人可发（历史数据且无题库所有者）
  const logRepo = manager.getRepository(PointLog);
  const exists = await logRepo.findOneBy({ userId: uploaderId, refType: POINT_REF.QUESTION_VERIFY, refId: q.id });
  if (exists) return false;
  await logRepo.save(logRepo.create({
    userId: uploaderId,
    delta: POINT_RULES_V1.perQuestionVerified,
    reason: `题目 #${q.id} 审核通过`,
    refType: POINT_REF.QUESTION_VERIFY,
    refId: q.id,
  }));
  await manager.getRepository(User).increment({ id: uploaderId }, 'points', POINT_RULES_V1.perQuestionVerified);
  return true;
}

export class ExchangeDto {
  @IsInt() @Min(1) bankId!: number;
}

export class PointsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

@Injectable()
export class PointsService {
  constructor(
    @InjectRepository(User) private users: Repository<User>,
    @InjectRepository(QuestionBank) private banks: Repository<QuestionBank>,
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(PointLog) private logs: Repository<PointLog>,
    @InjectRepository(BankUnlock) private unlocks: Repository<BankUnlock>,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  /** 积分余额 + 明细（本人可见） */
  async summary(userId: number, q: PointsQueryDto) {
    const page = Number(q.page || 1), pageSize = Math.min(Number(q.pageSize || 20), 100);
    const [user, [rows, total]] = await Promise.all([
      this.users.findOneBy({ id: userId }),
      this.logs.findAndCount({ where: { userId }, order: { id: 'DESC' }, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return {
      points: user?.points ?? 0,
      rulesVersion: POINT_RULES_V1.version,
      total, page, pageSize,
      logs: rows.map(l => ({ id: l.id, delta: l.delta, reason: l.reason, refType: l.refType, refId: l.refId, createdAt: l.createdAt })),
    };
  }

  /** 可兑换题库（所有者设置了定价的私有题库；不含已解锁/自己的），仅展示元信息不泄露题目 */
  async exchangeable(userId: number) {
    const rows = await this.banks.find({ where: { exchangePoints: Not(0) }, order: { id: 'DESC' } });
    const unlocked = new Set((await this.unlocks.findBy({ userId })).map(u => u.bankId));
    return rows
      .filter(b => b.ownerId !== userId && !unlocked.has(b.id) && b.exchangePoints > 0)
      .map(b => ({ id: b.id, name: b.name, subject: b.subject, description: b.description, questionCount: b.questionCount, exchangePoints: b.exchangePoints }));
  }

  /** 兑换题库：事务内扣分 + 写解锁记录 + 写明细；余额不足拒绝；重复兑换幂等 */
  async exchange(userId: number, body: ExchangeDto) {
    return this.dataSource.transaction(async (manager) => {
      const bankRepo = manager.getRepository(QuestionBank);
      const unlockRepo = manager.getRepository(BankUnlock);
      const userRepo = manager.getRepository(User);
      const bank = await bankRepo.findOneBy({ id: body.bankId });
      if (!bank) throw new NotFoundException('题库不存在');
      if (bank.ownerId === userId) throw new BadRequestException('不能兑换自己的题库');
      const price = Number(bank.exchangePoints || 0);
      if (price <= 0) throw new BadRequestException('该题库未开放积分兑换');
      const existing = await unlockRepo.findOneBy({ userId, bankId: bank.id });
      if (existing) return { ok: true, alreadyUnlocked: true, pointsSpent: existing.pointsSpent, bankId: bank.id };
      const user = await userRepo.findOneBy({ id: userId });
      if (!user) throw new NotFoundException('用户不存在');
      if ((user.points || 0) < price) throw new BadRequestException(`积分不足：需要 ${price} 分，当前 ${(user.points || 0)} 分`);
      user.points = user.points - price;
      await userRepo.save(user);
      await unlockRepo.save(unlockRepo.create({ userId, bankId: bank.id, pointsSpent: price }));
      await manager.getRepository(PointLog).save(manager.getRepository(PointLog).create({
        userId, delta: -price, reason: `兑换题库《${bank.name}》`, refType: POINT_REF.BANK_EXCHANGE, refId: bank.id,
      }));
      return { ok: true, alreadyUnlocked: false, pointsSpent: price, bankId: bank.id, points: user.points };
    });
  }

  /** 当前用户在某题库的解锁状态（前端展示用） */
  async unlockStatus(userId: number, bankId: number) {
    const u = await this.unlocks.findOneBy({ userId, bankId });
    return { unlocked: !!u, pointsSpent: u?.pointsSpent ?? 0 };
  }
}

@UseGuards(JwtAuthGuard)
@Controller('points')
export class PointsController {
  constructor(private svc: PointsService) {}
  @Get() summary(@CurrentUser() u: any, @Query() q: PointsQueryDto) { return this.svc.summary(u.id, q); }
  @Get('exchangeable') exchangeable(@CurrentUser() u: any) { return this.svc.exchangeable(u.id); }
  @Get('unlock/:bankId') unlockStatus(@CurrentUser() u: any, @Param('bankId', ParseIntPipe) bankId: number) { return this.svc.unlockStatus(u.id, bankId); }
  @Post('exchange') exchange(@CurrentUser() u: any, @Body() b: ExchangeDto) { return this.svc.exchange(u.id, b); }
}

@Module({
  imports: [TypeOrmModule.forFeature([User, QuestionBank, Question, PointLog, BankUnlock])],
  controllers: [PointsController],
  providers: [PointsService],
})
export class PointsModule {}
