import { Module, Controller, Get, Post, Body, Param, Injectable, UseGuards, NotFoundException, BadRequestException, ForbiddenException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, In, DataSource, IsNull } from 'typeorm';
import { Exam, ExamPaper, ExamRecord, Question, QuestionBank, WrongQuestion, QuestionStat } from './entities';
import { JwtAuthGuard, CurrentUser, Roles, RolesGuard, grade, recordOutcome, toJson, toArr, isExamPoolEligible } from './common';
import { BankAccessService } from './access';
import { recordUncertainMarks } from './uncertain';

@Injectable()
export class ExamsService {
  constructor(
    @InjectRepository(Exam) private exams: Repository<Exam>,
    @InjectRepository(ExamPaper) private papers: Repository<ExamPaper>,
    @InjectRepository(ExamRecord) private records: Repository<ExamRecord>,
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(QuestionBank) private banks: Repository<QuestionBank>,
    @InjectRepository(WrongQuestion) private wrong: Repository<WrongQuestion>,
    @InjectRepository(QuestionStat) private stats: Repository<QuestionStat>,
    private access: BankAccessService,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  async list(userId: number, role: string) {
    const rows = await this.exams.createQueryBuilder('e')
      .leftJoin(QuestionBank, 'b', 'b.id = e.bankId')
      .select(['e.id', 'e.name', 'e.bankId', 'e.totalScore', 'e.passScore', 'e.durationMinutes', 'e.status', 'e.predicted', 'e.createdAt', 'b.name AS bankName'])
      .where(role === 'admin' ? '1=1' : 'e.status != :st', { st: 'draft' })
      .orderBy('e.id', 'DESC').getRawMany();
    const records = await this.records.findBy({ userId });
    const recMap = new Map<number, ExamRecord>();
    records.forEach(r => recMap.set(r.examId, r));
    return Promise.all(rows.map(async (r: any) => {
      const cnt = await this.papers.countBy({ examId: r.e_id });
      return { id: r.e_id, name: r.e_name, bankId: r.e_bankId, bankName: r.bankName, totalScore: r.e_totalScore, passScore: r.e_passScore, durationMinutes: r.e_durationMinutes, status: r.e_status, predicted: r.e_predicted, createdAt: r.e_createdAt, questionCount: cnt, record: recMap.get(r.e_id) ? { score: recMap.get(r.e_id)!.score, submittedAt: recMap.get(r.e_id)!.submittedAt } : null };
    }));
  }

  async get(id: number, userId: number, role: string) {
    const e = await this.exams.findOneBy({ id });
    if (!e) throw new NotFoundException('考试不存在');
    if (e.status === 'draft' && role !== 'admin' && e.creatorId !== userId) throw new NotFoundException('考试不存在');
    const cnt = await this.papers.countBy({ examId: id });
    return { ...e, config: toJson(e.configJson, {}), questionCount: cnt };
  }

  async create(creatorId: number, role: string, body: any) {
    const bank = await this.banks.findOneBy({ id: body.bankId });
    if (!bank) throw new BadRequestException('题库不存在');
    if (!(await this.access.canRead(bank, creatorId, role))) throw new ForbiddenException('无权使用此题库');
    const config = body.config || { single: { count: 10, score: 5 }, multiple: { count: 5, score: 4 }, judge: { count: 10, score: 3 } };
    const totalScore = Object.values(config).reduce((s: number, sec: any) => s + (Number(sec.count) || 0) * (Number(sec.score) || 0), 0);
    if (!totalScore) throw new BadRequestException('试卷分值配置无效');
    // 组卷：按题型随机抽题。可组卷题口径统一在 common.isExamPoolEligible（#11 审核门）：
    // 所有来源题目须人工过审（verifiedAt 非空）才进组卷题池；待审/打回题一律排除
    const eligible = (await this.questions.findBy({ bankId: body.bankId })).filter(isExamPoolEligible);
    const picked: { question: Question; score: number }[] = [];
    for (const [type, sec] of Object.entries(config)) {
      const sc = sec as any;
      const count = Number(sc.count || 0), score = Number(sc.score || 0);
      if (count <= 0) continue;
      const pool = eligible.filter(q => q.type === type);
      if (pool.length < count) throw new BadRequestException(`题型 ${type} 可组卷题目数量不足（需要 ${count}，仅有 ${pool.length}）。题目须经审核通过后才可进入组卷题池（待审/打回题不含在内）。`);
      pool.sort(() => Math.random() - 0.5);
      for (const q of pool.slice(0, count)) picked.push({ question: q, score });
    }
    // 先完成全部题池校验再落库，考试与试卷在同一事务中写入，避免留下半成品考试
    const exam = await this.dataSource.transaction(async (manager) => {
      const exam = (await manager.getRepository(Exam).save({ name: body.name, bankId: body.bankId, creatorId, totalScore, passScore: body.passScore || 60, durationMinutes: body.durationMinutes || 60, configJson: JSON.stringify(config), predicted: body.predicted ? 1 : 0 } as any)) as Exam;
      const paperRepo = manager.getRepository(ExamPaper);
      let sort = 0;
      for (const p of picked) {
        await paperRepo.save(paperRepo.create({ examId: exam.id, questionId: p.question.id, score: p.score, sortOrder: sort++ }));
      }
      return exam;
    });
    return exam;
  }

  async publish(id: number, userId: number, role: string) {
    const e = await this.exams.findOneBy({ id });
    if (!e) throw new NotFoundException('考试不存在');
    if (role !== 'admin' && e.creatorId !== userId) throw new ForbiddenException('无权发布此考试');
    e.status = 'published';
    await this.exams.save(e);
    return { ok: true };
  }

  async start(userId: number, id: number) {
    const e = await this.exams.findOneBy({ id });
    if (!e || e.status !== 'published') throw new BadRequestException('考试未发布或不存在');
    const now = new Date();
    if (e.startAt && new Date(e.startAt) > now) throw new BadRequestException('考试尚未开始');
    if (e.endAt && new Date(e.endAt) < now) throw new BadRequestException('考试已结束');
    // 已有未交卷记录时返回现有记录，避免重复创建
    const existing = await this.records.findOneBy({ examId: id, userId, submittedAt: IsNull() });
    if (existing) {
      const snap = toJson(existing.snapshotJson, []) as any[];
      const clientQs = snap.map(({ answer, analysis, bankId, ...rest }: any) => rest);
      return { recordId: existing.id, examName: e.name, durationMinutes: e.durationMinutes, passScore: e.passScore, totalScore: e.totalScore, questions: clientQs };
    }
    const paper = await this.papers.find({ where: { examId: id }, order: { sortOrder: 'ASC' } });
    if (!paper.length) throw new BadRequestException('试卷为空');
    const qs = await this.questions.findBy({ id: In(paper.map(p => p.questionId)) });
    const qmap = new Map(qs.map(q => [q.id, q]));
    const fullSnapshot = paper.map(p => { const q = qmap.get(p.questionId)!; return { questionId: q.id, type: q.type, content: q.content, options: toArr(q.optionsJson), answer: q.answer, analysis: q.analysis, bankId: q.bankId, score: p.score, sortOrder: p.sortOrder }; });
    const rec = await this.records.save(this.records.create({ examId: id, userId, startedAt: new Date(), snapshotJson: JSON.stringify(fullSnapshot), totalCount: fullSnapshot.length, predicted: e.predicted }));
    const clientQs = fullSnapshot.map(({ answer, analysis, bankId, ...rest }: any) => rest);
    return { recordId: rec.id, examName: e.name, durationMinutes: e.durationMinutes, passScore: e.passScore, totalScore: e.totalScore, questions: clientQs };
  }

  async submit(userId: number, body: { recordId: number; answers: { questionId: number; userAnswer: string }[]; usedSeconds: number; uncertain?: number[] }) {
    // TASK-005: 记录读取和已交卷检查移入事务，防止并发重复提交
    const tx = await this.dataSource.transaction(async (manager) => {
      const recRepo = manager.getRepository(ExamRecord);
      const rec = await recRepo.findOneBy({ id: body.recordId, userId });
      if (!rec) throw new NotFoundException('考试记录不存在');
      if (rec.submittedAt) throw new BadRequestException('该记录已交卷');
      const snapshot = toJson(rec.snapshotJson, []) as any[];
      const amap = new Map(body.answers.map(a => [a.questionId, a.userAnswer]));
      // 兼容旧快照（不含答案）：从实时题目表补充评分所需字段
      const needsLookup = snapshot.some(s => s.answer == null);
      let qmap = new Map<number, any>();
      if (needsLookup) {
        const qs = await manager.getRepository(Question).findBy({ id: In(snapshot.map(s => s.questionId)) });
        qmap = new Map(qs.map(q => [q.id, q]));
      }
      const usedSeconds = rec.startedAt ? Math.round((Date.now() - new Date(rec.startedAt).getTime()) / 1000) : (body.usedSeconds || 0);
      let score = 0, correct = 0;
      const result: any[] = [];
      for (const s of snapshot) {
        const q = qmap.get(s.questionId);
        const gradeTarget = q ? { ...s, id: s.questionId, answer: q.answer } : { ...s, id: s.questionId };
        const ua = amap.get(s.questionId) ?? '';
        const ok = grade(gradeTarget as any, ua);
        if (ok === true) { correct++; score += Number(s.score) || 0; }
        await recordOutcome(manager, userId, s.bankId ?? q?.bankId, gradeTarget as any, ok);
        result.push({ questionId: s.questionId, type: s.type, content: s.content, options: s.options, score: s.score, userAnswer: ua, isCorrect: ok, correctAnswer: s.answer ?? q?.answer, analysis: s.analysis ?? q?.analysis });
      }
      rec.score = score; rec.correctCount = correct; rec.usedSeconds = usedSeconds; rec.submittedAt = new Date();
      rec.answersJson = JSON.stringify(Object.fromEntries(body.answers.map(a => [a.questionId, a.userAnswer])));
      await recRepo.save(rec);

      // 需求2：考试作答中的「拿不准」标记随交卷落库（判分后答对也保留）
      const snapIds = new Set(snapshot.map(s => s.questionId));
      const uncertainIds = [...new Set((body.uncertain || []).map(Number))].filter(n => Number.isInteger(n) && n > 0);
      for (const qid of uncertainIds) {
        if (!snapIds.has(qid)) throw new BadRequestException(`题目 ${qid} 不属于本考试记录`);
      }
      if (uncertainIds.length) {
        await recordUncertainMarks(manager, userId, 'exam', uncertainIds.map(qid => {
          const r = result.find(x => x.questionId === qid);
          return { questionId: qid, userAnswer: r?.userAnswer ?? '', isCorrect: r?.isCorrect == null ? null : (r.isCorrect ? 1 : 0) };
        }));
      }
      return { rec, score, correct, result };
    });
    const exam = await this.exams.findOneBy({ id: tx.rec.examId });
    return { recordId: tx.rec.id, score: tx.score, totalScore: tx.rec.totalCount ? exam?.totalScore : 0, correctCount: tx.correct, totalCount: tx.rec.totalCount, passScore: exam?.passScore, passed: tx.score >= (exam?.passScore || 0), result: tx.result };
  }

  async listRecords(userId: number) {
    const rows = await this.records.createQueryBuilder('r')
      .leftJoin(Exam, 'e', 'e.id = r.examId')
      .select(['r.id', 'r.examId', 'r.score', 'r.correctCount', 'r.totalCount', 'r.usedSeconds', 'r.submittedAt', 'r.predicted', 'e.name AS examName', 'e.passScore AS passScore'])
      .where('r.userId = :uid', { uid: userId })
      .orderBy('r.id', 'DESC').limit(50).getRawMany();
    return rows.map((r: any) => ({ id: r.r_id, examId: r.r_examId, examName: r.examName, score: r.r_score, correctCount: r.r_correctCount, totalCount: r.r_totalCount, usedSeconds: r.r_usedSeconds, submittedAt: r.r_submittedAt, predicted: r.r_predicted, passScore: r.passScore }));
  }

  async recordDetail(userId: number, id: number) {
    const rec = await this.records.findOneBy({ id, userId });
    if (!rec) throw new NotFoundException('记录不存在');
    const snapshot = toJson(rec.snapshotJson, []) as any[];
    const amap = toJson(rec.answersJson, {});
    // 兼容旧快照：无答案时从题目表补充
    const needsLookup = snapshot.some(s => s.answer == null);
    let qmap = new Map<number, any>();
    if (needsLookup) {
      const qs = await this.questions.findBy({ id: In(snapshot.map(s => s.questionId)) });
      qmap = new Map(qs.map(q => [q.id, q]));
    }
    const items = snapshot.map(s => {
      const q = qmap.get(s.questionId);
      return { ...s, answer: s.answer ?? q?.answer, analysis: s.analysis ?? q?.analysis, userAnswer: amap[s.questionId] ?? '' };
    });
    return { ...rec, items };
  }
}

@UseGuards(JwtAuthGuard)
@Controller('exams')
export class ExamsController {
  constructor(private svc: ExamsService) {}
  @Get() list(@CurrentUser() u: any) { return this.svc.list(u.id, u.role); }
  @Post() create(@CurrentUser() u: any, @Body() b: any) { return this.svc.create(u.id, u.role, b); }
  @Get(':id') get(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.get(id, u.id, u.role); }
  @Post(':id/publish') publish(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.publish(id, u.id, u.role); }
  @Post(':id/start') start(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.start(u.id, id); }
  @Post('submit') submit(@CurrentUser() u: any, @Body() b: any) { return this.svc.submit(u.id, b); }
  @Get('records/list') records(@CurrentUser() u: any) { return this.svc.listRecords(u.id); }
  @Get('records/:id') recordDetail(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.recordDetail(u.id, id); }
}

@Module({
  imports: [TypeOrmModule.forFeature([Exam, ExamPaper, ExamRecord, Question, QuestionBank, WrongQuestion, QuestionStat])],
  controllers: [ExamsController],
  providers: [ExamsService],
})
export class ExamsModule {}
