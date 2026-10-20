import { Global, Injectable, Module, ForbiddenException, NotFoundException } from '@nestjs/common';
import { TypeOrmModule, InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { QuestionBank, BankUnlock } from './entities';

/**
 * 题库读权统一口径（调优批次1/需求5，AGENTS.md：跨域规则放共享服务）：
 *   admin / 题库所有者 / 共享题库（visibility=shared）/ 已积分兑换解锁（bank_unlocks）。
 * 写操作仍要求所有者或 admin（兑换只解锁访问，不授予管理权）。
 */
@Injectable()
export class BankAccessService {
  constructor(@InjectRepository(BankUnlock) private unlocks: Repository<BankUnlock>) {}

  async isUnlocked(userId: number, bankId: number): Promise<boolean> {
    return !!(await this.unlocks.findOneBy({ userId, bankId }));
  }

  /** 读权判定：admin/所有者/shared/已解锁 */
  async canRead(bank: QuestionBank, userId: number, role: string): Promise<boolean> {
    if (role === 'admin' || bank.ownerId === userId || bank.visibility === 'shared') return true;
    return this.isUnlocked(userId, bank.id);
  }

  /** 读权断言：无权时按现有口径返回 404（不暴露私有库存在性） */
  async assertRead(bank: QuestionBank | null, userId: number, role: string, message = '题库不存在'): Promise<QuestionBank> {
    if (!bank) throw new NotFoundException(message);
    if (await this.canRead(bank, userId, role)) return bank;
    throw new NotFoundException(message);
  }

  /** 写权断言：仅所有者或 admin */
  assertOwner(bank: QuestionBank | null, userId: number, role: string, message = '无权操作此题库'): QuestionBank {
    if (!bank) throw new NotFoundException('题库不存在');
    if (role === 'admin' || bank.ownerId === userId) return bank;
    throw new ForbiddenException(message);
  }

  /** 供列表查询：当前用户可见的题库 id 集（自有 + 共享 + 已解锁；admin 全量） */
  async readableIds(userId: number, role: string, ownedIds: number[]): Promise<number[]> {
    const unlocked = await this.unlocks.findBy({ userId });
    return [...new Set([...ownedIds, ...unlocked.map(u => u.bankId)])];
  }

  /** 当前用户已兑换解锁的题库 id */
  async unlockedBankIds(userId: number): Promise<number[]> {
    return (await this.unlocks.findBy({ userId })).map(u => u.bankId);
  }
}

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([BankUnlock])],
  providers: [BankAccessService],
  exports: [BankAccessService],
})
export class AccessModule {}
