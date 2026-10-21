import { Module, Controller, Get, Post, Body, Query, Injectable, UseGuards, NotFoundException, ForbiddenException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, In, LessThanOrEqual, DataSource } from 'typeorm';
import { WrongQuestion, ReviewLog, Question, QuestionStat, QuestionBank } from './entities';
import { JwtAuthGuard, CurrentUser, toArr, nextIntervalDays, dueDate, recordOutcome, grade } from './common';
import { BankAccessService } from './access';
import { advanceUncertainSchedule, UncertainService, UncertainModule } from './uncertain';

@Injectable()
export class ReviewService {
  constructor(
    @InjectRepository(WrongQuestion) private wrong: Repository<WrongQuestion>,
    @InjectRepository(ReviewLog) private logs: Repository<ReviewLog>,
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(QuestionStat) private stats: Repository<QuestionStat>,
    @InjectRepository(QuestionBank) private banks: Repository<QuestionBank>,
    private access: BankAccessService,
    private uncertain: UncertainService,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  async wrongList(userId: number, q: { bankId?: number; mastered?: string; page?: number; pageSize?: number }) {
    const page = Number(q.page || 1), pageSize = Math.min(Number(q.pageSize || 20), 100);
    const where: any = { userId };
    if (q.bankId) where.bankId = q.bankId;
    if (q.mastered === '0' || q.mastered === '1') where.mastered = Number(q.mastered);
    const [rows, total] = await this.wrong.findAndCount({ where, order: { dueAt: 'ASC' }, skip: (page - 1) * pageSize, take: pageSize });
    const qs = await this.questions.findBy({ id: In(rows.map(r => r.questionId)) });
    const qmap = new Map(qs.map(q => [q.id, q]));
    return {
      total, page, pageSize,
      items: rows.map(w => { const q = qmap.get(w.questionId); return { ...w, question: q ? { id: q.id, type: q.type, content: q.content, options: toArr(q.optionsJson), answer: q.answer, analysis: q.analysis, tags: toArr(q.tags) } : null }; }),
    };
  }

  async due(userId: number, count = 20) {
    const now = new Date();
    const rows = await this.wrong.find({ where: { userId, dueAt: LessThanOrEqual(now) }, order: { dueAt: 'ASC' }, take: Math.min(count, 50) });
    const qs = await this.questions.findBy({ id: In(rows.map(r => r.questionId)) });
    const qmap = new Map(qs.map(q => [q.id, q]));
    // #11 审核门：待审/打回题暂不进入复习作答队列（与练习题池口径一致；过审或存量回填后自动恢复）
    const wrongDue = rows
      .filter(w => qmap.get(w.questionId)?.verifiedAt)
      .map(w => { const q = qmap.get(w.questionId)!; return { ...w, kind: 'wrong' as const, question: { id: q.id, type: q.type, content: q.content, options: toArr(q.optionsJson), answer: q.answer, analysis: q.analysis } }; });
    // 需求2：未清除的拿不准标记并入复习队列（仅题目类可作答回看；kind=uncertain）
    const uncertainDue = (await this.uncertain.due(userId, Math.min(count, 50)))
      .filter(u => u.questionId && u.question)
      .map(u => ({ id: u.id, kind: 'uncertain' as const, questionId: u.questionId!, bankId: 0, wrongCount: 0, mastered: 0, reviewCount: 0, dueAt: u.dueAt, question: u.question, uncertainMark: true }));
    return [...wrongDue, ...uncertainDue].sort((a, b) => new Date(a.dueAt || 0).getTime() - new Date(b.dueAt || 0).getTime()).slice(0, Math.min(count, 50));
  }

  async answer(userId: number, role: string, body: { questionId: number; userAnswer: string; rating?: number }) {
    const q = await this.questions.findOneBy({ id: body.questionId });
    if (!q) throw new NotFoundException('题目不存在');
    const bank = await this.banks.findOneBy({ id: q.bankId });
    if (!bank || !(await this.access.canRead(bank, userId, role))) throw new ForbiddenException('无权操作此题目');

    // TASK-004: 服务端判分，客户端不能直接指定正确结果
    const isCorrect = grade(q, body.userAnswer || '');

    // 简答题保持待评，不自动视为正确或错误
    if (isCorrect === null) {
      await this.dataSource.transaction(async (manager) => {
        await manager.getRepository(ReviewLog).save({ userId, questionId: q.id, rating: Number(body.rating || 3), reviewedAt: new Date() } as any);
        await advanceUncertainSchedule(manager, userId, q.id, Number(body.rating || 3));
      });
      return { ok: true, isCorrect: null, message: '简答题暂不自动判分，保持待评' };
    }

    const w = await this.wrong.findOneBy({ userId, questionId: body.questionId });
    // SM-2 评分默认值由服务端判分结果决定
    const rating = Number(body.rating ?? (isCorrect ? 4 : 1));
    await this.dataSource.transaction(async (manager) => {
      const logRepo = manager.getRepository(ReviewLog);
      const wrongRepo = manager.getRepository(WrongQuestion);
      // 记录到复习日志（远期 AI 个性化调度数据源）
      await logRepo.save(logRepo.create({ userId, questionId: q.id, rating, reviewedAt: new Date() }));
      // 更新间隔重复状态（SM-2 自有调度，不经过 recordOutcome 的错题本逻辑）
      if (w) {
        w.reviewCount = (w.reviewCount || 0) + 1;
        w.lastReviewAt = new Date();
        if (rating >= 4) {
          if (w.reviewCount >= 2) w.mastered = 1;
          w.dueAt = dueDate(nextIntervalDays(w.reviewCount, rating));
        } else if (rating === 3) {
          w.mastered = 0;
          w.dueAt = dueDate(nextIntervalDays(w.reviewCount, rating));
        } else {
          w.mastered = 0;
          w.lapses = (w.lapses || 0) + 1;
          w.reviewCount = Math.max(0, (w.reviewCount || 0) - 2);
          w.dueAt = dueDate(1);
        }
        await wrongRepo.save(w);
      }
      // 需求2：拿不准标记与错题本同口径推进 SM-2 排期（已掌握由用户手动清除）
      await advanceUncertainSchedule(manager, userId, q.id, rating);
      // TASK-004: 使用服务端判分结果，不信任客户端
      await recordOutcome(manager, userId, q.bankId, q, isCorrect, false);
    });
    return { ok: true, isCorrect, mastered: w?.mastered ?? 0, dueAt: w?.dueAt ?? null, reviewCount: w?.reviewCount ?? 0 };
  }
}

@UseGuards(JwtAuthGuard)
@Controller('review')
export class ReviewController {
  constructor(private svc: ReviewService) {}
  @Get('wrong') wrong(@CurrentUser() u: any, @Query() q: any) { return this.svc.wrongList(u.id, q); }
  @Get('due') due(@CurrentUser() u: any, @Query('count') count?: string) { return this.svc.due(u.id, Number(count || 20)); }
  @Post('answer') answer(@CurrentUser() u: any, @Body() b: any) { return this.svc.answer(u.id, u.role, b); }
}

@Module({
  imports: [TypeOrmModule.forFeature([WrongQuestion, ReviewLog, Question, QuestionStat, QuestionBank]), UncertainModule],
  controllers: [ReviewController],
  providers: [ReviewService],
})
export class ReviewModule {}
