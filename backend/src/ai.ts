import { Module, Controller, Get, Post, Body, Injectable, UseGuards, NotFoundException, BadRequestException, ForbiddenException, BadGatewayException } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, Min, IsOptional } from 'class-validator';
import { Question, QuestionStat, QuestionBank, Exam, ExamPaper } from './entities';
import { JwtAuthGuard, CurrentUser, Roles, RolesGuard, AIClient, aiEnvConfig, envAiClient, toArr, toJson, isExamPoolEligible } from './common';
import { BankAccessService } from './access';

export class PredictDto {
  @IsInt() @Min(1) bankId: number;
  @IsOptional() @IsBoolean() withAi?: boolean;
  @IsOptional() @IsBoolean() withExam?: boolean;
}

/** 需求4：AI 补解析（单题或批量，按需触发） */
export class FillAnalysisDto {
  @IsArray() @ArrayMaxSize(20) @IsInt({ each: true }) questionIds!: number[];
}

/** #11 审核门：AI 预审（管理员手动批量触发，单次 ≤20 题） */
export class PreReviewDto {
  @IsArray() @ArrayMaxSize(20) @IsInt({ each: true }) questionIds!: number[];
}

/** AI 生成解析的文本标注（与 aiGenerated「AI 生成·待核实」同款惯例；人工改写后由 updateQuestion 清除标识） */
export const AI_ANALYSIS_MARKER = '【AI 生成·待核实】';

@Injectable()
export class AiService {
  /** 最近一次 AI 调用错误（内存态，重启清空；只存脱敏后的异常消息，不存上游正文） */
  private lastAiError: { at: string; message: string } | null = null;

  constructor(
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(QuestionStat) private stats: Repository<QuestionStat>,
    @InjectRepository(QuestionBank) private banks: Repository<QuestionBank>,
    @InjectRepository(Exam) private exams: Repository<Exam>,
    @InjectRepository(ExamPaper) private papers: Repository<ExamPaper>,
    private access: BankAccessService,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  /** #12 配置收敛：唯一来源 backend/.env，DB/前端不再有覆盖路径（调用方可用同名方法打桩） */
  private client(): AIClient { return envAiClient(); }

  /** 统一出口：记录最近一次 AI 调用错误供状态页展示 */
  private async callAi(ai: AIClient, messages: Parameters<AIClient['chat']>[0], opts: Parameters<AIClient['chat']>[1] = {}): Promise<string> {
    try {
      return await ai.chat(messages, opts);
    } catch (e: any) {
      this.lastAiError = { at: new Date().toISOString(), message: e?.message || 'AI 调用失败' };
      throw e;
    }
  }

  async callAiJson(ai: AIClient, messages: Parameters<AIClient['chat']>[0], opts: Parameters<AIClient['chat']>[1] = {}): Promise<any> {
    const text = await this.callAi(ai, messages, { ...opts, json: true });
    try {
      return JSON.parse(text);
    } catch {
      this.lastAiError = { at: new Date().toISOString(), message: 'AI 未返回合法 JSON' };
      throw new BadGatewayException('AI 未返回合法 JSON，请稍后重试');
    }
  }

  /** 只读 AI 状态：模型 / 服务地址 / key 掩码尾号 / 最近错误。密钥本体永不返回 */
  async getConfig() {
    const c = aiEnvConfig();
    return {
      baseUrl: c.baseUrl,
      model: c.model,
      apiKeySet: !!c.apiKey,
      apiKeyTail: c.apiKeyTail,
      keySource: c.apiKey ? 'env' : 'none',
      lastError: this.lastAiError,
    };
  }

  /** 连通性测试：发一条最小对话，结构化返回成功/失败与延迟，不抛 502（状态页按钮用） */
  async testConnectivity() {
    const ai = this.client();
    const started = Date.now();
    try {
      await this.callAi(ai, [
        { role: 'system', content: '你是连通性测试助手。' },
        { role: 'user', content: '请只回复：ok' },
      ], { temperature: 0, maxTokens: 8 });
      return { ok: true, latencyMs: Date.now() - started, model: aiEnvConfig().model, baseUrl: aiEnvConfig().baseUrl, apiKeyTail: aiEnvConfig().apiKeyTail };
    } catch (e: any) {
      return { ok: false, latencyMs: Date.now() - started, model: aiEnvConfig().model, baseUrl: aiEnvConfig().baseUrl, apiKeyTail: aiEnvConfig().apiKeyTail, error: e?.message || 'AI 调用失败' };
    }
  }

  private typeName(t: string) { return ({ single: '单选题', multiple: '多选题', judge: '判断题', fill: '填空题', essay: '简答题' } as any)[t] || t; }

  async explain(userId: number, role: string, body: { questionId: number; userAnswer?: string }) {
    const q = await this.questions.findOneBy({ id: body.questionId });
    if (!q) throw new NotFoundException('题目不存在');
    const bank = await this.banks.findOneBy({ id: q.bankId });
    if (!bank || !(await this.access.canRead(bank, userId, role))) throw new ForbiddenException('无权查看此题目');
    const ai = await this.client();
    const prompt = [
      `你是资深考试辅导老师，请针对下面这道题给出详细的讲解，包括：考查知识点、正确答案推导过程、易错点，语言简明。`,
      `【题型】${this.typeName(q.type)}`,
      `【题目】${q.content}`,
      q.optionsJson ? `【选项】${toArr(q.optionsJson).map(o => `${o.key}. ${o.text}`).join('\n')}` : '',
      `【标准答案】${q.answer}`,
      body.userAnswer ? `【我的作答】${body.userAnswer}` : '',
      q.analysis ? `【题库解析】${q.analysis}` : '',
    ].filter(Boolean).join('\n');
    const content = await this.callAi(ai, [{ role: 'system', content: '你是一个耐心、严谨的考试辅导老师。' }, { role: 'user', content: prompt }], { temperature: 0.4 });
    return { explanation: content };
  }

  /**
   * 需求4：AI 补解析（按需、贡献人触发、不自动全库生成）。
   * - 权限：题目贡献人（createdBy，历史数据回退题库所有者）或管理员；AI 补解析免费，不扣积分
   * - 防覆盖：任一目标题已有解析（人工或已生成）→ 400 拒绝，原解析保持不变
   * - 生成结果写 analysis 并标「AI 生成·待核实」（analysisAiGenerated=1，人工改写后清除）
   */
  async fillAnalysis(userId: number, role: string, body: FillAnalysisDto) {
    const ids = [...new Set((body.questionIds || []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw new BadRequestException('未指定题目');
    if (ids.length > 20) throw new BadRequestException('单次最多补 20 道题的解析');
    const qs = await this.questions.findBy({ id: In(ids) });
    if (qs.length !== ids.length) throw new NotFoundException('部分题目不存在');

    const bankMap = new Map<number, QuestionBank | null>();
    for (const q of qs) {
      if (!bankMap.has(q.bankId)) bankMap.set(q.bankId, await this.banks.findOneBy({ id: q.bankId }));
      const bank = bankMap.get(q.bankId);
      const uploader = q.createdBy ?? bank?.ownerId ?? null;
      if (role !== 'admin' && uploader !== userId) throw new ForbiddenException('只有题目贡献人可以触发 AI 补解析');
    }

    const conflict = qs.filter(q => String(q.analysis || '').trim());
    if (conflict.length) throw new BadRequestException(`题目 ${conflict.map(q => q.id).join('、')} 已有解析，不会被覆盖`);

    const ai = await this.client();
    const generated: { questionId: number; analysis: string }[] = [];
    for (const q of qs) {
      const prompt = [
        `你是资深考试辅导老师，请为下面这道题生成解析，包含三部分：考查知识点、正确答案推导过程、易错点。语言简明，直接输出解析正文，不要重复题干，不要输出 JSON。`,
        `【题型】${this.typeName(q.type)}`,
        `【题目】${q.content}`,
        q.optionsJson ? `【选项】${toArr(q.optionsJson).map(o => `${o.key}. ${o.text}`).join('\n')}` : '',
        `【标准答案】${q.answer}`,
      ].filter(Boolean).join('\n');
      const text = await this.callAi(ai, [{ role: 'system', content: '你是一个耐心、严谨的考试辅导老师。' }, { role: 'user', content: prompt }], { temperature: 0.4 });
      q.analysis = `${AI_ANALYSIS_MARKER}\n${text.trim()}`;
      q.analysisAiGenerated = 1;
      generated.push({ questionId: q.id, analysis: q.analysis });
    }
    await this.questions.save(qs);
    return { ok: true, generated: generated.length, items: generated };
  }

  /**
   * #11 审核门：AI 预审 —— 对未过审题目做两级风险标记，供管理员审核时参考。
   * - 两级标记：confirmed_error（明确错误）/ suspected_error（疑似问题）；无问题清空标记
   * - 仅写 aiReviewFlag/aiReviewReason/aiReviewAt，不改 verifiedAt/rejectedAt，不作最终结论
   * - 无 AI 配置或调用失败时逐题跳过（不中断批量）；由扫描入库自动触发时失败完全静默
   */
  async preReviewQuestions(questionIds: number[]): Promise<{ reviewed: number; flagged: number; skipped: number; error?: string }> {
    const ids = [...new Set((questionIds || []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
    if (!ids.length) return { reviewed: 0, flagged: 0, skipped: 0 };
    const qs = (await this.questions.findBy({ id: In(ids) })).filter(q => !q.verifiedAt); // 只预审未过审题
    if (!qs.length) return { reviewed: 0, flagged: 0, skipped: ids.length };
    let ai: AIClient;
    try {
      ai = this.client();
    } catch (e: any) {
      return { reviewed: 0, flagged: 0, skipped: qs.length, error: e?.message || 'AI 未配置' };
    }
    let reviewed = 0, flagged = 0, skipped = 0, lastError: string | undefined;
    for (const q of qs) {
      const prompt = [
        `你是资深命题审核专家。请审查下面这道题是否存在质量问题（答案错误/选项矛盾/题干歧义/答案与解析不一致等）。`,
        `必须返回严格 JSON：{"flag":"confirmed_error|suspected_error|ok","reason":"问题说明（中文，100字内；flag 为 ok 时可为空）"}`,
        `flag 标准：confirmed_error=有明确错误（如单选答案不在选项中、解析推导出不同答案）；suspected_error=疑似问题需人工重点核对；ok=未发现问题。`,
        `【题型】${this.typeName(q.type)}`,
        `【题目】${q.content}`,
        q.optionsJson ? `【选项】${toArr(q.optionsJson).map(o => `${o.key}. ${o.text}`).join('\n')}` : '',
        `【参考答案】${q.answer}`,
        q.analysis ? `【解析】${q.analysis}` : '',
      ].filter(Boolean).join('\n');
      try {
        const data = await this.callAiJson(ai, [{ role: 'system', content: '你是严谨的命题审核专家，只输出 JSON。' }, { role: 'user', content: prompt }], { temperature: 0 });
        const flag = String(data?.flag || '').trim();
        if (flag === 'confirmed_error' || flag === 'suspected_error') {
          q.aiReviewFlag = flag;
          q.aiReviewReason = String(data?.reason || '').slice(0, 500) || '（AI 未给出说明）';
          flagged++;
        } else {
          q.aiReviewFlag = null; q.aiReviewReason = null; // ok / 无法识别 → 清空标记
        }
        q.aiReviewAt = new Date();
        await this.questions.save(q);
        reviewed++;
      } catch {
        skipped++; lastError = this.lastAiError?.message; // 单题失败跳过，不中断批量
      }
    }
    return { reviewed, flagged, skipped, error: reviewed === 0 && skipped > 0 ? (lastError || 'AI 调用失败') : undefined };
  }

  async generate(userId: number, role: string, body: { bankId: number; topic: string; count?: number; types?: string[] }) {
    const bank = await this.banks.findOneBy({ id: body.bankId });
    if (!bank) throw new NotFoundException('题库不存在');
    if (role !== 'admin' && bank.ownerId !== userId) throw new ForbiddenException('无权在此题库生成题目');
    const ai = await this.client();
    const types: string[] = (Array.isArray(body.types) && body.types.length ? body.types : ['single', 'multiple', 'judge']).map(String);
    const count = Math.min(Number(body.count || 5), 10);
    const prompt = [
      `请为考试科目《${bank.subject || bank.name}》围绕主题"${body.topic}"生成 ${count} 道题目，类型分布：${types.map(t => this.typeName(t)).join('、')}。`,
      `必须返回严格 JSON：{"questions":[{"type":"single|multiple|judge|fill|essay","content":"题干","options":[{"key":"A","text":"选项"}]或null,"answer":"答案（多选用英文逗号分隔；判断为 正确/错误；填空多空用 | 分隔）","analysis":"解析","difficulty":1-5,"tags":["知识点标签"]}]}`,
      `要求：题干严谨无歧义，答案唯一，解析详细，标签用 2-4 个短词概括考查知识点。`,
    ].join('\n');
    const data = await this.callAiJson(ai, [{ role: 'system', content: '你是严谨的出题专家，只输出 JSON。' }, { role: 'user', content: prompt }], { temperature: 0.8, maxTokens: 4096 });
    const items = Array.isArray(data.questions) ? data.questions : [];
    if (!items.length) throw new BadRequestException('AI 未返回有效题目');
    const created: any[] = [];
    await this.dataSource.transaction(async (manager) => {
      const qRepo = manager.getRepository(Question);
      for (const it of items) {
        const q = await qRepo.save(qRepo.create({ bankId: body.bankId, type: it.type || 'single', content: String(it.content || ''), optionsJson: Array.isArray(it.options) && it.options.length ? JSON.stringify(it.options) : null, answer: String(it.answer ?? ''), analysis: it.analysis || '', difficulty: Number(it.difficulty || 3), tags: JSON.stringify(Array.isArray(it.tags) ? it.tags : []), source: 'ai', aiGenerated: 1, createdBy: userId }));
        created.push(q);
      }
      // 同步题库计数，避免 questionCount 与实际题数漂移
      bank.questionCount = await qRepo.countBy({ bankId: body.bankId });
      await manager.getRepository(QuestionBank).save(bank);
    });
    return { ok: true, created: created.length, items: created };
  }

  /** 预测押题：基于热度统计排序 + 标签频次，可选 AI 解读与生成押题卷
   * 题池口径 v2（2026-09-03）：与组卷统一——非 AI 题 + 已确认 AI 题（verifiedAt 非空）；未确认 AI 题不进热度榜/知识点热度/押题卷 */
  async predict(userId: number, role: string, body: PredictDto) {
    const bank = await this.banks.findOneBy({ id: body.bankId });
    if (!bank) throw new NotFoundException('题库不存在');
    if (!(await this.access.canRead(bank, userId, role))) throw new ForbiddenException('无权查看此题库统计');
    const stats = await this.stats.findBy({ bankId: body.bankId });
    const allQuestions = await this.questions.findBy({ bankId: body.bankId });
    const pool = allQuestions.filter(isExamPoolEligible);
    const poolIds = new Set(pool.map(q => q.id));
    const qmap = new Map(pool.map(q => [q.id, q]));
    const hot = stats.filter(s => s.totalAttempts > 0 && poolIds.has(s.questionId)).sort((a, b) => b.heatScore - a.heatScore).slice(0, 20);
    const hotQuestions = hot.map(s => ({ questionId: s.questionId, heatScore: s.heatScore, totalAttempts: s.totalAttempts, correctRate: Math.round((s.correctCount / s.totalAttempts) * 100), content: qmap.get(s.questionId)?.content?.slice(0, 100) }));
    const tagFreq: Record<string, { count: number; heat: number }> = {};
    pool.forEach(q => toArr(q.tags).forEach(t => { if (!tagFreq[t]) tagFreq[t] = { count: 0, heat: 0 }; tagFreq[t].count++; }));
    stats.forEach(s => { const q = qmap.get(s.questionId); toArr(q?.tags || []).forEach(t => { if (tagFreq[t]) tagFreq[t].heat += s.heatScore; }); });
    const tagHeat = Object.entries(tagFreq).map(([tag, v]) => ({ tag, count: v.count, heat: v.heat })).sort((a, b) => b.heat - a.heat).slice(0, 15);
    let aiAnalysis = null;
    if (body.withAi) {
      try {
        const ai = await this.client();
        const top = hotQuestions.slice(0, 10).map(h => `${h.content}（热度${h.heatScore}，正确率${h.correctRate}%）`).join('\n');
        aiAnalysis = await this.callAi(ai, [
          { role: 'system', content: '你是考试押题分析专家。' },
          { role: 'user', content: `基于以下题目热度与知识点统计，分析薄弱点并给出押题建议（重点知识点、易考题型、复习建议），200字内。\n【热门题目】\n${top || '暂无作答数据'}\n【知识点热度】\n${tagHeat.map(t => `${t.tag}: ${t.heat}`).join('，') || '暂无'}` },
        ], { temperature: 0.5 });
      } catch { aiAnalysis = '（AI 未配置或调用失败，以上为纯统计结果）'; }
    }
    let exam: any = null;
    if (body.withExam && hot.length >= 5) {
      if (role !== 'admin' && bank.ownerId !== userId) throw new ForbiddenException('无权在此题库创建押题卷');
      // 试卷与分值保持一致：实际入库 picked.length 道题、每题 10 分，totalScore 同步（不再使用与试卷脱节的 5+3 配置）
      const picked = hot.slice(0, 8).map(s => s.questionId);
      const config = { single: { count: picked.length, score: 10 } };
      const totalScore = picked.length * 10;
      await this.dataSource.transaction(async (manager) => {
        const examRepo = manager.getRepository(Exam);
        const paperRepo = manager.getRepository(ExamPaper);
        exam = await examRepo.save(examRepo.create({ name: `AI 预测押题卷（${bank.name}）`, bankId: body.bankId, creatorId: userId, totalScore, passScore: 60, durationMinutes: 30, configJson: JSON.stringify(config), predicted: 1 }));
        let sort = 0;
        for (const qid of picked) {
          await paperRepo.save(paperRepo.create({ examId: exam.id, questionId: qid, score: 10, sortOrder: sort++ }));
        }
      });
    }
    return { bankId: body.bankId, poolVersion: 2, excludedUnverified: allQuestions.length - pool.length, generatedAt: new Date(), hotQuestions, tagHeat, aiAnalysis, exam: exam ? { id: exam.id, name: exam.name, predicted: true } : null };
  }
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('ai')
export class AiController {
  constructor(private svc: AiService) {}
  @Roles('admin')
  @Get('config') getConfig() { return this.svc.getConfig(); }
  @Roles('admin')
  @Post('test') test() { return this.svc.testConnectivity(); }
  @Post('explain') explain(@CurrentUser() u: any, @Body() b: any) { return this.svc.explain(u.id, u.role, b); }
  @Post('fill-analysis') fillAnalysis(@CurrentUser() u: any, @Body() b: FillAnalysisDto) { return this.svc.fillAnalysis(u.id, u.role, b); }
  @Roles('admin')
  @Post('review-questions') preReview(@CurrentUser() u: any, @Body() b: PreReviewDto) { return this.svc.preReviewQuestions(b.questionIds); }
  @Post('generate') generate(@CurrentUser() u: any, @Body() b: any) { return this.svc.generate(u.id, u.role, b); }
  @Post('predict') predict(@CurrentUser() u: any, @Body() b: PredictDto) { return this.svc.predict(u.id, u.role, b); }
}

@Module({
  imports: [TypeOrmModule.forFeature([Question, QuestionStat, QuestionBank, Exam, ExamPaper])],
  controllers: [AiController],
  providers: [AiService],
  exports: [AiService], // #11：scan.ts 扫描入库后自动 AI 预审
})
export class AiModule {}
