import { Module, Controller, Get, Param, Injectable, UseGuards, ParseIntPipe, ForbiddenException, NotFoundException, Query } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, IsNull, LessThanOrEqual } from 'typeorm';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import { QuestionBank, Question, PracticeSession, PracticeAnswer, WrongQuestion, ExamRecord, Exam, QuestionStat, UncertainMark } from './entities';
import { JwtAuthGuard, CurrentUser, grade, toArr, toJson } from './common';
import { BankAccessService } from './access';

// TASK-007 知识域口径：domain = tags[0]（导入题库的约定首标签），无标签归入“未标注”
const UNTAGGED = '未标注';

/** 学习总览统计范围参数：bankId=单库（一套试题），subject=岗位（该岗位下用户可见的全部题库） */
export class StatsScopeQueryDto {
  @IsOptional()
  @Transform(({ value }) => (value === undefined || value === null || value === '' ? undefined : Number(value)))
  @IsInt() @Min(1)
  bankId?: number;
  @IsOptional() @IsString() @MaxLength(50)
  subject?: string;
}

@Injectable()
export class StatsService {
  constructor(
    @InjectRepository(QuestionBank) private banks: Repository<QuestionBank>,
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(PracticeSession) private sessions: Repository<PracticeSession>,
    @InjectRepository(PracticeAnswer) private answers: Repository<PracticeAnswer>,
    @InjectRepository(WrongQuestion) private wrong: Repository<WrongQuestion>,
    @InjectRepository(ExamRecord) private records: Repository<ExamRecord>,
    @InjectRepository(Exam) private exams: Repository<Exam>,
    @InjectRepository(QuestionStat) private stats: Repository<QuestionStat>,
    @InjectRepository(UncertainMark) private uncertainMarks: Repository<UncertainMark>,
    private access: BankAccessService,
  ) {}

  /**
   * 统计范围解析：bankId=单库（404 口径校验可见性）；subject=岗位（该岗位下用户可见题库，全部不可见时返回空集）。
   * 返回 null 表示全局口径；返回 id 数组（可能为空，调用方按零数据口径处理）。
   */
  private async resolveScope(userId: number, role: string, bankId?: number, subject?: string): Promise<number[] | null> {
    if (bankId) {
      const bank = await this.access.assertRead(await this.banks.findOneBy({ id: bankId }), userId, role);
      return [bank.id];
    }
    if (subject) {
      const rows = await this.banks.findBy({ subject });
      const visible: number[] = [];
      for (const b of rows) if (await this.access.canRead(b, userId, role)) visible.push(b.id);
      return visible;
    }
    return null;
  }

  // 范围限定时统计口径限定为所选题库集合；「待回看（拿不准）」是跨库个人待办，恒为全局口径
  async dashboard(userId: number, role: string, bankId?: number, subject?: string) {
    const scope = await this.resolveScope(userId, role, bankId, subject);
    const ids = scope && scope.length ? scope : [-1]; // 空集 → IN (-1) 得零口径
    const scoped = !!scope;
    const [bankCount, questions, sessionCount, wrongRows, records] = await Promise.all([
      scope ? this.banks.countBy({ id: In(scope.length ? scope : [-1]) }) : this.banks.count(),
      scoped ? this.questions.countBy({ bankId: In(ids) }) : this.questions.count(),
      this.sessions.countBy({ userId, ...(scoped ? { bankId: In(ids) } : {}) }),
      this.wrong.findBy({ userId, ...(scoped ? { bankId: In(ids) } : {}) }),
      this.records.findBy({ userId }),
    ]);
    const due = await this.wrong.createQueryBuilder('w')
      .where('w.userId = :uid', { uid: userId })
      .andWhere(scoped ? 'w.bankId IN (:...ids)' : '1=1', { ids })
      .andWhere('w.dueAt <= :now', { now: new Date() }).getCount();
    // 需求2：待回看（拿不准未清除）总数与到期数，用于仪表盘提醒（跨库全局口径）
    const now = new Date();
    const [uncertainCount, uncertainDue] = await Promise.all([
      this.uncertainMarks.countBy({ userId, masteredAt: IsNull() }),
      this.uncertainMarks.count({ where: { userId, masteredAt: IsNull(), dueAt: LessThanOrEqual(now) } }),
    ]);
    const ans = await this.sessions.createQueryBuilder('s').select('SUM(s.correctCount)', 'c').addSelect('SUM(s.totalCount)', 't')
      .where('s.userId = :uid', { uid: userId })
      .andWhere(scoped ? 's.bankId IN (:...ids)' : '1=1', { ids }).getRawOne();
    // 考试记录无 bankId 冗余，按范围过滤时经所属考试（exam.bankId）归集
    let scopedRecords = records;
    if (scoped) {
      const examIds = (await this.exams.findBy({ bankId: In(ids) })).map(e => e.id);
      scopedRecords = examIds.length ? records.filter(r => examIds.includes(r.examId)) : [];
    }
    const ex = scopedRecords.length ? scopedRecords.reduce((a, r) => a + r.score, 0) / scopedRecords.length : 0;
    const recent = await this.sessions.createQueryBuilder('s')
      .leftJoin(QuestionBank, 'b', 'b.id = s.bankId')
      .select(['s.id', 's.mode', 's.totalCount', 's.correctCount', 's.score', 's.createdAt', 'b.name AS bankName'])
      .where('s.userId = :uid', { uid: userId })
      .andWhere(scoped ? 's.bankId IN (:...ids)' : '1=1', { ids }).orderBy('s.id', 'DESC').limit(10).getRawMany();
    return {
      banks: bankCount, questions,
      practiceSessions: sessionCount,
      wrongCount: wrongRows.length,
      masteredCount: wrongRows.filter(w => w.mastered === 1).length,
      dueCount: due,
      uncertainCount,
      uncertainDue,
      correctRate: ans && ans.t ? Math.round((Number(ans.c) / Number(ans.t)) * 100) : 0,
      examCount: scopedRecords.length,
      avgExamScore: Math.round(ex * 10) / 10,
      recent: recent.map((r: any) => ({ id: r.s_id, mode: r.s_mode, totalCount: r.s_totalCount, correctCount: r.s_correctCount, score: r.s_score, createdAt: r.s_createdAt, bankName: r.bankName })),
    };
  }

  async bankDetail(bankId: number, userId: number, role: string) {
    const bank = await this.banks.findOneBy({ id: bankId });
    if (!bank) throw new NotFoundException('题库不存在');
    if (!(await this.access.canRead(bank, userId, role))) throw new ForbiddenException('无权查看此题库统计');
    const [total, stats, questions] = await Promise.all([
      this.questions.countBy({ bankId }),
      this.stats.findBy({ bankId }),
      this.questions.findBy({ bankId }),
    ]);
    const tagFreq: Record<string, { count: number; heat: number }> = {};
    questions.forEach(q => toArr(q.tags).forEach(t => { if (!tagFreq[t]) tagFreq[t] = { count: 0, heat: 0 }; tagFreq[t].count++; }));
    stats.forEach(s => {
      const q = questions.find(x => x.id === s.questionId);
      toArr(q?.tags || []).forEach(t => { if (tagFreq[t]) tagFreq[t].heat += s.heatScore; });
    });
    const hot = stats.sort((a, b) => b.heatScore - a.heatScore).slice(0, 20).map(s => {
      const q = questions.find(x => x.id === s.questionId);
      return { questionId: s.questionId, heatScore: s.heatScore, totalAttempts: s.totalAttempts, correctRate: s.totalAttempts ? Math.round((s.correctCount / s.totalAttempts) * 100) : 0, content: q?.content?.slice(0, 80), daily: toJson(s.dailyJson, {}) };
    });
    return {
      total,
      tagHeat: Object.entries(tagFreq).map(([tag, v]) => ({ tag, count: v.count, heat: v.heat })).sort((a, b) => b.heat - a.heat),
      hotQuestions: hot,
    };
  }

  // TASK-007: 按知识域聚合个人学习数据。掌握度 = 该用户判分作答的正确率（练习 + 已交考试重算）；
  // 交互热度 = question_stats.heatScore 汇总（站内全体交互），两者口径分开命名。
  // 范围限定（bankId/subject）时题目域限定该题库集合；作答/错题事件按「题目是否属于集合」过滤（考试事件经快照题号同样收敛）。
  async domains(userId: number, role: string, bankId?: number, subject?: string) {
    const scope = await this.resolveScope(userId, role, bankId, subject);
    const ids = scope && scope.length ? scope : [-1];
    const [questions, statRows, wrongRows, sessions, records] = await Promise.all([
      scope ? this.questions.findBy({ bankId: In(ids) }) : this.questions.find(),
      this.stats.find(),
      this.wrong.findBy({ userId }),
      this.sessions.findBy({ userId }),
      this.records.findBy({ userId }),
    ]);

    const domainOf = new Map<number, string>();
    questions.forEach(q => domainOf.set(q.id, toArr(q.tags)[0] || UNTAGGED));

    // 该用户全部作答事件：练习（PracticeAnswer 已判分）+ 考试（快照按交卷同口径重算，旧快照无答案时回退实时题目）
    let events: { questionId: number; ok: boolean | null; at: Date }[] = [];
    if (sessions.length) {
      const answers = await this.answers.findBy({ sessionId: In(sessions.map(s => s.id)) });
      answers.forEach(a => events.push({ questionId: a.questionId, ok: a.isCorrect == null ? null : a.isCorrect === 1, at: new Date(a.answeredAt) }));
    }
    const liveQ = new Map(questions.map(q => [q.id, q]));
    for (const rec of records) {
      if (!rec.submittedAt) continue;
      const snap = toJson(rec.snapshotJson, []) as any[];
      const amap = toJson(rec.answersJson, {}) as Record<string, string>;
      for (const s of snap) {
        const ok = grade({ ...s, answer: s.answer ?? liveQ.get(s.questionId)?.answer } as any, amap[s.questionId] ?? '');
        events.push({ questionId: s.questionId, ok, at: new Date(rec.submittedAt) });
      }
    }
    // 按范围过滤：只保留属于范围内题目的作答（domainOf 仅含范围内题），趋势与累计随之收敛
    if (scope) events = events.filter(e => domainOf.has(e.questionId));

    const heatOf = new Map<number, number>();
    statRows.forEach(s => heatOf.set(s.questionId, s.heatScore));
    const now = new Date();
    const aggs = new Map<string, { domain: string; totalQuestions: number; answeredIds: Set<number>; attempts: number; graded: number; correct: number; wrongTotal: number; wrongOpen: number; relapse: number; due: number; heat: number }>();
    const aggOf = (d: string) => {
      let a = aggs.get(d);
      if (!a) { a = { domain: d, totalQuestions: 0, answeredIds: new Set(), attempts: 0, graded: 0, correct: 0, wrongTotal: 0, wrongOpen: 0, relapse: 0, due: 0, heat: 0 }; aggs.set(d, a); }
      return a;
    };
    questions.forEach(q => { const a = aggOf(domainOf.get(q.id)!); a.totalQuestions++; a.heat += heatOf.get(q.id) || 0; });
    // 复发口径：同一题累计答错 ≥2 次（wrongCount≥2）；到期：未掌握且 dueAt≤now
    events.forEach(e => {
      const d = domainOf.get(e.questionId);
      if (!d) return; // 题目已删除：不进域统计，但仍计入趋势
      const a = aggOf(d);
      a.attempts++; a.answeredIds.add(e.questionId);
      if (e.ok != null) { a.graded++; if (e.ok) a.correct++; }
    });
    wrongRows.forEach(w => {
      const d = domainOf.get(w.questionId);
      if (!d) return;
      const a = aggOf(d);
      a.wrongTotal++;
      if (w.mastered === 0) a.wrongOpen++;
      if (w.wrongCount >= 2) a.relapse++;
      if (w.mastered === 0 && w.dueAt && new Date(w.dueAt) <= now) a.due++;
    });

    const domains = [...aggs.values()].map(a => ({
      domain: a.domain,
      totalQuestions: a.totalQuestions,
      answeredQuestions: a.answeredIds.size,
      coverage: a.totalQuestions ? Math.round((a.answeredIds.size / a.totalQuestions) * 100) : 0,
      attempts: a.attempts,
      graded: a.graded,
      correctRate: a.graded ? Math.round((a.correct / a.graded) * 100) : null,
      wrongTotal: a.wrongTotal,
      wrongOpen: a.wrongOpen,
      relapseCount: a.relapse,
      relapseRate: a.wrongTotal ? Math.round((a.relapse / a.wrongTotal) * 100) : null,
      dueCount: a.due,
      heat: a.heat,
    }));
    // 薄弱优先：有判分样本的按正确率升序（同率按样本量降序），无样本的按题目量排在后面
    domains.sort((x, y) => {
      if ((x.correctRate == null) !== (y.correctRate == null)) return x.correctRate == null ? 1 : -1;
      if (x.correctRate == null) return y.totalQuestions - x.totalQuestions;
      if (x.correctRate !== y.correctRate) return x.correctRate - y.correctRate;
      return y.attempts - x.attempts;
    });

    // 近 7 天趋势（服务器本地日期）与累计口径，样本量随行返回
    const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const trendMap = new Map<string, { answered: number; graded: number; correct: number }>();
    for (let i = 6; i >= 0; i--) { const d = new Date(now); d.setDate(d.getDate() - i); trendMap.set(dayKey(d), { answered: 0, graded: 0, correct: 0 }); }
    let totA = 0, totG = 0, totC = 0;
    events.forEach(e => {
      totA++;
      if (e.ok != null) { totG++; if (e.ok) totC++; }
      const t = trendMap.get(dayKey(e.at));
      if (t) { t.answered++; if (e.ok != null) { t.graded++; if (e.ok) t.correct++; } }
    });
    const trend = [...trendMap.entries()].map(([k, v]) => ({ date: k.slice(5).replace('-', '/'), answered: v.answered, graded: v.graded, correct: v.correct, rate: v.graded ? Math.round((v.correct / v.graded) * 100) : null }));

    return {
      domains,
      trend,
      totals: { attempts: totA, graded: totG, correct: totC, correctRate: totG ? Math.round((totC / totG) * 1000) / 10 : null },
    };
  }

  /**
   * 学习总览·题库卡片数据：用户可见题库 × { 题量, 该用户去重已练题数, 练习场次数, 最近学习时间 }。
   * 进度口径 = 去重已练题数 / 题量（练习作答计；考试作答不重复计入练习进度）。
   */
  async bankCards(userId: number, role: string) {
    const all = await this.banks.find();
    const visible: QuestionBank[] = [];
    for (const b of all) if (await this.access.canRead(b, userId, role)) visible.push(b);
    const [qRows, sessRows, ansRows] = await Promise.all([
      this.questions.createQueryBuilder('q').select('q.bankId', 'bankId').addSelect('COUNT(*)', 'n').groupBy('q.bankId').getRawMany(),
      this.sessions.createQueryBuilder('s').select('s.bankId', 'bankId').addSelect('COUNT(*)', 'n').addSelect('MAX(s.createdAt)', 'lastAt')
        .where('s.userId = :uid', { uid: userId }).groupBy('s.bankId').getRawMany(),
      this.answers.createQueryBuilder('a').innerJoin(PracticeSession, 's', 's.id = a.sessionId')
        .select('s.bankId', 'bankId').addSelect('COUNT(DISTINCT a.questionId)', 'n')
        .where('s.userId = :uid', { uid: userId }).groupBy('s.bankId').getRawMany(),
    ]);
    const qc = new Map(qRows.map((r: any) => [Number(r.bankId), Number(r.n)]));
    const sc = new Map(sessRows.map((r: any) => [Number(r.bankId), { sessions: Number(r.n), lastAt: r.lastAt }]));
    const ac = new Map(ansRows.map((r: any) => [Number(r.bankId), Number(r.n)]));
    return visible.map(b => {
      const questionCount = qc.get(b.id) || 0;
      const practiced = ac.get(b.id) || 0;
      return {
        id: b.id, name: b.name, subject: b.subject || '', ownerId: b.ownerId,
        questionCount, practiced,
        progress: questionCount ? Math.round((practiced / questionCount) * 100) : 0,
        sessionCount: sc.get(b.id)?.sessions || 0,
        lastStudiedAt: sc.get(b.id)?.lastAt || null,
      };
    }).sort((x, y) => (y.lastStudiedAt || '').localeCompare(x.lastStudiedAt || '') || x.id - y.id); // 最近学过的在前，没学过的按 id
  }
}

@UseGuards(JwtAuthGuard)
@Controller('stats')
export class StatsController {
  constructor(private svc: StatsService) {}
  @Get('dashboard') dashboard(@CurrentUser() u: any, @Query() q: StatsScopeQueryDto) { return this.svc.dashboard(u.id, u.role, q.bankId, q.subject); }
  @Get('domains') domains(@CurrentUser() u: any, @Query() q: StatsScopeQueryDto) { return this.svc.domains(u.id, u.role, q.bankId, q.subject); }
  @Get('bank-cards') bankCards(@CurrentUser() u: any) { return this.svc.bankCards(u.id, u.role); }
  @Get('bank/:bankId') bank(@CurrentUser() u: any, @Param('bankId', ParseIntPipe) bankId: number) { return this.svc.bankDetail(bankId, u.id, u.role); }
}

@Module({
  imports: [TypeOrmModule.forFeature([QuestionBank, Question, PracticeSession, PracticeAnswer, WrongQuestion, ExamRecord, Exam, QuestionStat, UncertainMark])],
  controllers: [StatsController],
  providers: [StatsService],
})
export class StatsModule {}
