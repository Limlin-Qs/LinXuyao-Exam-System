import { Module, Controller, Get, Post, Body, Param, Query, Injectable, UseGuards, NotFoundException, BadRequestException, ForbiddenException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, In, DataSource } from 'typeorm';
import { IsArray, IsIn, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { PracticeSession, PracticeAnswer, Question, QuestionBank, WrongQuestion, QuestionStat } from './entities';
import { JwtAuthGuard, CurrentUser, grade, recordOutcome, toArr, toJson } from './common';
import { BankAccessService } from './access';
import { recordUncertainMarks } from './uncertain';

const PRACTICE_MODES = ['random', 'sequential', 'recite', 'wrong'];
const QUESTION_TYPES = ['single', 'multiple', 'judge', 'fill', 'essay'];

// TASK-007: start 接口收敛为 DTO + class-validator（全局 ValidationPipe 已启用）
export class StartPracticeDto {
  @IsInt() bankId!: number;
  @IsOptional() @IsIn(PRACTICE_MODES) mode?: string;
  @IsOptional() @IsInt() @Min(1) @Max(100) count?: number;
  @IsOptional() @IsArray() @IsIn(QUESTION_TYPES, { each: true }) types?: string[];
  // 知识域 = tags[0]；排除引号/反斜杠/百分号，避免与 LIKE 转义歧义
  @IsOptional() @IsString() @Matches(/^[^"'\\%]{1,50}$/) domain?: string;
}

/** 需求2：交卷时携带「拿不准」标记题号（作答中标记、可取消，判分后答对也保留） */
export class SubmitPracticeDto {
  @IsInt() sessionId!: number;
  @IsArray() answers!: { questionId: number; userAnswer: string }[];
  @IsOptional() @IsArray() @IsInt({ each: true }) uncertain?: number[];
}

@Injectable()
export class PracticeService {
  constructor(
    @InjectRepository(PracticeSession) private sessions: Repository<PracticeSession>,
    @InjectRepository(PracticeAnswer) private answers: Repository<PracticeAnswer>,
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(QuestionBank) private banks: Repository<QuestionBank>,
    @InjectRepository(WrongQuestion) private wrong: Repository<WrongQuestion>,
    @InjectRepository(QuestionStat) private stats: Repository<QuestionStat>,
    private access: BankAccessService,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  async start(userId: number, role: string, body: { bankId: number; mode?: string; count?: number; types?: string[]; domain?: string }) {
    const bank = await this.banks.findOneBy({ id: body.bankId });
    if (!bank) throw new NotFoundException('题库不存在');
    if (!(await this.access.canRead(bank, userId, role))) throw new ForbiddenException('无权使用此题库');
    const mode = body.mode || 'random';
    const types = Array.isArray(body.types) && body.types.length ? body.types : null;
    const domain = body.domain && body.domain.trim() ? body.domain.trim() : null;
    let rows: Question[];
    if (mode === 'wrong') {
      const wrongs = await this.wrong.find({ where: { userId, bankId: body.bankId, mastered: 0 } });
      const ids = wrongs.map(w => w.questionId);
      rows = ids.length ? await this.questions.findBy({ id: In(ids) }) : [];
    } else {
      const qb = this.questions.createQueryBuilder('q').where('q.bankId = :id', { id: body.bankId });
      if (types) qb.andWhere('q.type IN (:...types)', { types });
      rows = await qb.getMany();
    }
    // TASK-007: 知识域筛选（tags[0] 精确匹配，口径与 /stats/domains 一致）
    if (domain) rows = rows.filter(q => (toArr(q.tags)[0] || '未标注') === domain);
    // #11 审核门（严格口径，与组卷/押题统一）：待审核/已打回题不进练习题池（含错题重练模式）
    const beforeGate = rows.length;
    rows = rows.filter(q => !!q.verifiedAt);
    if (!rows.length) {
      if (beforeGate) throw new BadRequestException(`该题库 ${beforeGate} 道题目均未过审（待审核/已打回），请先在题目审核或题目管理中完成审核`);
      throw new BadRequestException(domain ? `该题库知识域「${domain}」暂无可用题目` : '该题库暂无可用题目');
    }
    if (mode === 'random') rows = rows.sort(() => Math.random() - 0.5);
    else rows.sort((a, b) => a.id - b.id);
    const count = Math.min(Number(body.count || 20), rows.length);
    const picked = rows.slice(0, count);
    // TASK-003: 存题目快照（含答案），确保提交时校验范围且评分不受后续修改影响
    const snapshot = picked.map(q => ({ id: q.id, type: q.type, content: q.content, answer: q.answer, analysis: q.analysis, bankId: q.bankId, options: toArr(q.optionsJson) }));
    const session = await this.sessions.save(this.sessions.create({ userId, bankId: body.bankId, mode, startedAt: new Date(), totalCount: picked.length, settings: JSON.stringify({ types: types || [], domain, questions: snapshot }) }));
    const questions = picked.map(q => ({ id: q.id, type: q.type, content: q.content, options: toArr(q.optionsJson), difficulty: q.difficulty, tags: toArr(q.tags), ...(mode === 'recite' ? { answer: q.answer, analysis: q.analysis } : {}) }));
    return { session: { id: session.id, mode, bankId: body.bankId, bankName: bank.name, totalCount: picked.length }, questions };
  }

  async submit(userId: number, body: { sessionId: number; answers: { questionId: number; userAnswer: string }[]; uncertain?: number[] }) {
    // TASK-005: 会话读取和已交卷检查移入事务，防止并发重复提交
    return this.dataSource.transaction(async (manager) => {
      const sessionRepo = manager.getRepository(PracticeSession);
      const session = await sessionRepo.findOneBy({ id: body.sessionId, userId });
      if (!session) throw new NotFoundException('练习会话不存在');
      if (session.endedAt) throw new BadRequestException('该练习已交卷');

      // TASK-003: 从快照读取题目集，不接受会话外题目
      const settings = toJson(session.settings, {});
      const snapshotQs: any[] = settings.questions || [];

      // 去重：同一题在一次提交中只取首次答案
      const seen = new Set<number>();
      const answerMap = new Map<number, string>();
      for (const a of body.answers) {
        if (seen.has(a.questionId)) continue;
        seen.add(a.questionId);
        if (snapshotQs.length && !snapshotQs.some(q => q.id === a.questionId))
          throw new BadRequestException(`题目 ${a.questionId} 不属于本练习会话`);
        answerMap.set(a.questionId, a.userAnswer ?? '');
      }

      // 兼容旧会话（无快照）：从实时题目表读取已提交题
      let gradeTargets = snapshotQs;
      if (!gradeTargets.length && answerMap.size) {
        const liveQs = await manager.getRepository(Question).findBy({ id: In([...answerMap.keys()]) });
        gradeTargets = liveQs.map(q => ({ id: q.id, type: q.type, content: q.content, answer: q.answer, analysis: q.analysis, bankId: q.bankId, options: toArr(q.optionsJson) }));
      }

      // TASK-003: 对所有会话题目评分（缺失答案按未答处理，不静默缩小总题数）
      const answerRepo = manager.getRepository(PracticeAnswer);
      const result: any[] = [];
      let correct = 0;
      for (const q of gradeTargets) {
        const ua = answerMap.get(q.id) ?? '';
        const ok = grade(q as any, ua);
        if (ok === true) correct++;
        await answerRepo.save(answerRepo.create({ sessionId: session.id, questionId: q.id, userAnswer: ua, isCorrect: ok == null ? null : ok ? 1 : 0, answeredAt: new Date() }));
        await recordOutcome(manager, userId, q.bankId, q as any, ok);
        // #9 判分反馈回显：带上题干/题型/选项文本，前端逐题显示「我的作答/正确答案」选项内容而非字母
        result.push({ questionId: q.id, isCorrect: ok, content: q.content, type: q.type, options: q.options ?? [], correctAnswer: q.answer, analysis: q.analysis, userAnswer: ua });
      }

      session.correctCount = correct;
      session.score = session.totalCount ? Math.round((correct / session.totalCount) * 100) : 0;
      session.endedAt = new Date();
      await sessionRepo.save(session);

      // 需求2：拿不准标记随交卷落库（判分后答对也保留；标记须属于本会话）
      const uncertainIds = [...new Set((body.uncertain || []).map(Number))].filter(n => Number.isInteger(n) && n > 0);
      for (const qid of uncertainIds) {
        if (snapshotQs.length && !snapshotQs.some(q => q.id === qid)) throw new BadRequestException(`题目 ${qid} 不属于本练习会话`);
      }
      if (uncertainIds.length) {
        await recordUncertainMarks(manager, userId, 'practice', uncertainIds.map(qid => {
          const r = result.find(x => x.questionId === qid);
          return { questionId: qid, userAnswer: r?.userAnswer ?? '', isCorrect: r?.isCorrect == null ? null : (r.isCorrect ? 1 : 0) };
        }));
      }

      return { sessionId: session.id, totalCount: session.totalCount, correctCount: correct, score: session.score, result };
    });
  }

  async history(userId: number) {
    const rows = await this.sessions.createQueryBuilder('s')
      .leftJoin(QuestionBank, 'b', 'b.id = s.bankId')
      .select(['s.id', 's.mode', 's.totalCount', 's.correctCount', 's.score', 's.startedAt', 's.endedAt', 's.createdAt', 'b.name AS bankName'])
      .where('s.userId = :uid', { uid: userId })
      .orderBy('s.id', 'DESC').limit(50).getRawMany();
    return rows.map((r: any) => ({
      id: r.s_id, mode: r.s_mode, totalCount: r.s_totalCount, correctCount: r.s_correctCount, score: r.s_score,
      startedAt: r.s_startedAt, bankName: r.bankName,
      // 用时：交卷时间 - 开始时间（需求3 练习记录列表展示）
      usedSeconds: r.s_startedAt && r.s_endedAt ? Math.max(0, Math.round((new Date(r.s_endedAt).getTime() - new Date(r.s_startedAt).getTime()) / 1000)) : 0,
    }));
  }

  async sessionDetail(userId: number, id: number) {
    const s = await this.sessions.findOneBy({ id, userId });
    if (!s) throw new NotFoundException('会话不存在');
    const bank = s.bankId ? await this.banks.findOneBy({ id: s.bankId }) : null;
    const ans = await this.answers.findBy({ sessionId: id });
    const qs = await this.questions.findBy({ id: In(ans.map(a => a.questionId)) });
    const qmap = new Map(qs.map(q => [q.id, q]));
    return {
      session: { ...s, bankName: bank?.name ?? '' },
      result: ans.map(a => ({ ...a, question: qmap.get(a.questionId) ? { ...qmap.get(a.questionId), options: toArr(qmap.get(a.questionId).optionsJson) } : null })),
    };
  }
}

@UseGuards(JwtAuthGuard)
@Controller('practice')
export class PracticeController {
  constructor(private svc: PracticeService) {}
  @Post('start') start(@CurrentUser() u: any, @Body() b: StartPracticeDto) { return this.svc.start(u.id, u.role, b); }
  @Post('submit') submit(@CurrentUser() u: any, @Body() b: SubmitPracticeDto) { return this.svc.submit(u.id, b); }
  @Get('history') history(@CurrentUser() u: any) { return this.svc.history(u.id); }
  @Get('sessions/:id') detail(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.sessionDetail(u.id, id); }
}

@Module({
  imports: [TypeOrmModule.forFeature([PracticeSession, PracticeAnswer, Question, QuestionBank, WrongQuestion, QuestionStat])],
  controllers: [PracticeController],
  providers: [PracticeService],
})
export class PracticeModule {}
