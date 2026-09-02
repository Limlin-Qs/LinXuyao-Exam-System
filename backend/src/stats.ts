import { Module, Controller, Get, Param, Injectable, UseGuards, ParseIntPipe, ForbiddenException, NotFoundException } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { QuestionBank, Question, PracticeSession, WrongQuestion, ExamRecord, QuestionStat } from './entities';
import { JwtAuthGuard, CurrentUser, toArr, toJson } from './common';

@Injectable()
export class StatsService {
  constructor(
    @InjectRepository(QuestionBank) private banks: Repository<QuestionBank>,
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(PracticeSession) private sessions: Repository<PracticeSession>,
    @InjectRepository(WrongQuestion) private wrong: Repository<WrongQuestion>,
    @InjectRepository(ExamRecord) private records: Repository<ExamRecord>,
    @InjectRepository(QuestionStat) private stats: Repository<QuestionStat>,
  ) {}

  async dashboard(userId: number) {
    const [banks, questions, sessionCount, wrongRows, records] = await Promise.all([
      this.banks.count(),
      this.questions.count(),
      this.sessions.countBy({ userId }),
      this.wrong.findBy({ userId }),
      this.records.findBy({ userId }),
    ]);
    const due = await this.wrong.createQueryBuilder('w').where('w.userId = :uid AND w.dueAt <= :now', { uid: userId, now: new Date() }).getCount();
    const ans = await this.sessions.createQueryBuilder('s').select('SUM(s.correctCount)', 'c').addSelect('SUM(s.totalCount)', 't').where('s.userId = :uid', { uid: userId }).getRawOne();
    const ex = records.length ? records.reduce((a, r) => a + r.score, 0) / records.length : 0;
    const recent = await this.sessions.createQueryBuilder('s')
      .leftJoin(QuestionBank, 'b', 'b.id = s.bankId')
      .select(['s.id', 's.mode', 's.totalCount', 's.correctCount', 's.score', 's.createdAt', 'b.name AS bankName'])
      .where('s.userId = :uid', { uid: userId }).orderBy('s.id', 'DESC').limit(10).getRawMany();
    return {
      banks, questions,
      practiceSessions: sessionCount,
      wrongCount: wrongRows.length,
      masteredCount: wrongRows.filter(w => w.mastered === 1).length,
      dueCount: due,
      correctRate: ans && ans.t ? Math.round((Number(ans.c) / Number(ans.t)) * 100) : 0,
      examCount: records.length,
      avgExamScore: Math.round(ex * 10) / 10,
      recent: recent.map((r: any) => ({ id: r.s_id, mode: r.s_mode, totalCount: r.s_totalCount, correctCount: r.s_correctCount, score: r.s_score, createdAt: r.s_createdAt, bankName: r.b_name })),
    };
  }

  async bankDetail(bankId: number, userId: number, role: string) {
    const bank = await this.banks.findOneBy({ id: bankId });
    if (!bank) throw new NotFoundException('题库不存在');
    if (role !== 'admin' && bank.visibility !== 'shared' && bank.ownerId !== userId) throw new ForbiddenException('无权查看此题库统计');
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
}

@UseGuards(JwtAuthGuard)
@Controller('stats')
export class StatsController {
  constructor(private svc: StatsService) {}
  @Get('dashboard') dashboard(@CurrentUser() u: any) { return this.svc.dashboard(u.id); }
  @Get('bank/:bankId') bank(@CurrentUser() u: any, @Param('bankId', ParseIntPipe) bankId: number) { return this.svc.bankDetail(bankId, u.id, u.role); }
}

@Module({
  imports: [TypeOrmModule.forFeature([QuestionBank, Question, PracticeSession, WrongQuestion, ExamRecord, QuestionStat])],
  controllers: [StatsController],
  providers: [StatsService],
})
export class StatsModule {}
