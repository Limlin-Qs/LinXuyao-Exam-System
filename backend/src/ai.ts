import { Module, Controller, Get, Put, Post, Body, Injectable, UseGuards, NotFoundException, BadRequestException, ForbiddenException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, Min, IsOptional } from 'class-validator';
import { AiConfig, Question, QuestionStat, QuestionBank, Exam, ExamPaper } from './entities';
import { JwtAuthGuard, CurrentUser, Roles, RolesGuard, AIClient, toArr, toJson, isExamPoolEligible } from './common';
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

/** AI 生成解析的文本标注（与 aiGenerated「AI 生成·待核实」同款惯例；人工改写后由 updateQuestion 清除标识） */
export const AI_ANALYSIS_MARKER = '【AI 生成·待核实】';

const DEFAULT_BASE = { deepseek: 'https://api.deepseek.com', openai: 'https://api.openai.com/v1', ollama: 'http://localhost:11434/v1' };

function defaultConfig() {
  return { provider: 'deepseek', baseUrl: DEFAULT_BASE.deepseek, apiKey: '', model: 'deepseek-chat' };
}

@Injectable()
export class AiService {
  constructor(
    @InjectRepository(AiConfig) private cfgs: Repository<AiConfig>,
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(QuestionStat) private stats: Repository<QuestionStat>,
    @InjectRepository(QuestionBank) private banks: Repository<QuestionBank>,
    @InjectRepository(Exam) private exams: Repository<Exam>,
    @InjectRepository(ExamPaper) private papers: Repository<ExamPaper>,
    private access: BankAccessService,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  async saveConfig(body: any) {
    let c = await this.cfgs.findOne({ where: { isDefault: 1 } });
    if (!c) c = this.cfgs.create({ isDefault: 1, provider: 'deepseek', baseUrl: DEFAULT_BASE.deepseek, model: 'deepseek-chat', apiKey: '' });
    if (body.provider) { c.provider = body.provider; c.baseUrl = body.baseUrl || DEFAULT_BASE[body.provider] || ''; }
    if (body.model) c.model = body.model;
    if (body.apiKey !== undefined) c.apiKey = body.apiKey;
    if (body.baseUrl) c.baseUrl = body.baseUrl;
    c.enabled = 1;
    await this.cfgs.save(c);
    return { provider: c.provider, baseUrl: c.baseUrl, model: c.model, apiKeySet: !!c.apiKey };
  }

  private async client(): Promise<AIClient> {
    // 如果 .env 配了 AI_API_KEY，全部从 .env 读取（key + baseUrl + model）
    const envKey = process.env.AI_API_KEY || '';
    if (envKey) {
      return new AIClient({
        baseUrl: process.env.AI_BASE_URL || 'https://api.deepseek.com',
        apiKey: envKey,
        model: process.env.AI_MODEL || 'deepseek-chat',
      });
    }
    // 否则从数据库读取
    const c = await this.cfgs.findOne({ where: { isDefault: 1, enabled: 1 } });
    if (!c || !c.apiKey) throw new BadRequestException('请先在 AI 助手页配置 API Key，或在 backend/.env 中设置 AI_API_KEY');
    return new AIClient({ baseUrl: c.baseUrl, apiKey: c.apiKey, model: c.model });
  }

  async getConfig() {
    const c = await this.cfgs.findOne({ where: { isDefault: 1 } });
    const envKeySet = !!process.env.AI_API_KEY;
    const dbKeySet = !!c?.apiKey;
    const keySource = envKeySet ? 'env' : (dbKeySet ? 'database' : 'none');
    // key 来自 .env 时，展示 .env 的配置值（不展示数据库旧值）
    if (keySource === 'env') {
      return {
        provider: 'custom',
        baseUrl: process.env.AI_BASE_URL || 'https://api.deepseek.com',
        model: process.env.AI_MODEL || 'deepseek-chat',
        apiKeySet: true,
        keySource: 'env',
      };
    }
    const base = c ? { provider: c.provider, baseUrl: c.baseUrl, model: c.model } : defaultConfig();
    return { ...base, apiKeySet: dbKeySet, keySource };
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
    const content = await ai.chat([{ role: 'system', content: '你是一个耐心、严谨的考试辅导老师。' }, { role: 'user', content: prompt }], { temperature: 0.4 });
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
      const text = await ai.chat([{ role: 'system', content: '你是一个耐心、严谨的考试辅导老师。' }, { role: 'user', content: prompt }], { temperature: 0.4 });
      q.analysis = `${AI_ANALYSIS_MARKER}\n${text.trim()}`;
      q.analysisAiGenerated = 1;
      generated.push({ questionId: q.id, analysis: q.analysis });
    }
    await this.questions.save(qs);
    return { ok: true, generated: generated.length, items: generated };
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
    const data = await ai.chatJSON([{ role: 'system', content: '你是严谨的出题专家，只输出 JSON。' }, { role: 'user', content: prompt }], { temperature: 0.8, maxTokens: 4096 });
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
        aiAnalysis = await ai.chat([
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
  @Put('config') saveConfig(@Body() b: any) { return this.svc.saveConfig(b); }
  @Post('explain') explain(@CurrentUser() u: any, @Body() b: any) { return this.svc.explain(u.id, u.role, b); }
  @Post('fill-analysis') fillAnalysis(@CurrentUser() u: any, @Body() b: FillAnalysisDto) { return this.svc.fillAnalysis(u.id, u.role, b); }
  @Post('generate') generate(@CurrentUser() u: any, @Body() b: any) { return this.svc.generate(u.id, u.role, b); }
  @Post('predict') predict(@CurrentUser() u: any, @Body() b: PredictDto) { return this.svc.predict(u.id, u.role, b); }
}

@Module({
  imports: [TypeOrmModule.forFeature([AiConfig, Question, QuestionStat, QuestionBank, Exam, ExamPaper])],
  controllers: [AiController],
  providers: [AiService],
})
export class AiModule {}
