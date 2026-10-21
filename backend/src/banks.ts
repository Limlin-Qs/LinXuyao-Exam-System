import { Module, Controller, Get, Post, Patch, Delete, Body, Param, Query, Injectable, UseGuards, BadRequestException, NotFoundException, ForbiddenException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, In, DataSource } from 'typeorm';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { QuestionBank, Question, QuestionStat, QuestionType } from './entities';
import { JwtAuthGuard, CurrentUser, toArr, toJson, REAL_EXAM_SOURCE } from './common';
import { BankAccessService } from './access';
import { awardQuestionVerifyPoints } from './points';

/* ---------------- 导入/导出边界 ---------------- */
// AGENTS.md：对分页、数量、枚举、文本长度设置上限
const IMPORT_MAX_CONTENT = 2_000_000; // 单次导入内容上限（字符，约 2MB）
const IMPORT_MAX_QUESTIONS = 1000;    // 单次导入题目数上限
const EXPORT_MAX_QUESTIONS = 5000;    // 单次导出题目数上限（超限提示拆库）

/** 题目来源白名单：普通导入（import）或真题（real-exam）。真题默认未核实，受真题闸门约束（见 common.ts isExamPoolEligible） */
export const IMPORT_SOURCES = ['import', REAL_EXAM_SOURCE] as const;

export class ImportQuestionsDto {
  @IsOptional() @IsIn(['txt', 'json']) format?: string;
  @IsOptional() @IsIn(IMPORT_SOURCES as unknown as string[], { message: 'source 仅支持 import 或 real-exam' }) source?: string;
  @IsString() @IsNotEmpty() @MaxLength(IMPORT_MAX_CONTENT) content!: string;
}

/** #11 审核门：打回必须填写理由（提交者修改题目时可见，用于定向修正） */
export class RejectQuestionDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

/* ---------------- 导入解析 ---------------- */
function parseTxtQuestions(text: string): any[] {
  const lines = text.split(/\r?\n/);
  const questions: any[] = [];
  let cur: any = null;
  let options: { key: string; text: string }[] = [];
  const flush = () => {
    if (!cur || !cur.content) return;
    if (options.length) {
      cur.options = options;
      if (!cur.type || cur.type === QuestionType.SINGLE) {
        // 有多个答案 => 多选
        if (String(cur.answer || '').includes(',') || String(cur.answer || '').includes('，')) cur.type = QuestionType.MULTIPLE;
      }
    } else {
      // 无选项题：按答案文本推断判断题，其余归为简答（原 else if (!cur.type) 因 type 恒初始化为 single 而永不触发）
      cur.type = /^(正确|错误|对|错|√|×|T|F|true|false)$/i.test(String(cur.answer || '').trim()) ? QuestionType.JUDGE : QuestionType.ESSAY;
    }
    questions.push(cur);
    cur = null; options = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { if (cur && cur.content && options.length) flush(); continue; }
    const qm = line.match(/^\s*(?:\d+|\d+[-．.\u4e00-\u9fa5]{1,4})?\s*[.、．\)]?\s*(.+)$/);
    const isNewQ = /^\s*\d+\s*[.、．\)]/.test(line);
    const opt = line.match(/^([A-Ha-h])[.、．\)]\s*(.*)$/);
    const ans = line.match(/^(?:答案|ANSWER)\s*[:：]\s*(.+)$/i);
    const ana = line.match(/^(?:解析|分析|ANALYSIS)\s*[:：]\s*(.+)$/i);
    if (isNewQ && cur) flush();
    if (opt) {
      options.push({ key: opt[1].toUpperCase(), text: opt[2] });
      continue;
    }
    if (ans) { if (!cur) { flush(); cur = { type: QuestionType.SINGLE, content: line, options: [] }; } cur.answer = ans[1].trim(); continue; }
    if (ana) { if (cur) cur.analysis = ana[1].trim(); continue; }
    if (!cur) { cur = { type: QuestionType.SINGLE, content: line.replace(/^\d+\s*[.、．\)]\s*/, ''), options: [] }; }
    else { cur.content = (cur.content + '\n' + line).trim(); }
  }
  flush();
  return questions;
}

/** 来源白名单化：非白名单一律回退 import，避免绕过 DTO 校验伪造来源而绕过真题闸门 */
const normalizeImportSource = (s: any): string => (s === REAL_EXAM_SOURCE ? REAL_EXAM_SOURCE : 'import');

/**
 * 解析导入内容。defaultSource 为题目内未显式声明来源时的默认值（DTO 已用 @IsIn 限制为 import/real-exam）。
 * JSON 内显式声明的 source 优先，保证真题库导出→回灌后仍保持 real-exam 而不被"去闸门"。
 * 导入一律不写 verifiedAt：真题默认未核实，须经人工核实后才可进正式卷/押题（练习不受限）。
 */
function parseImport(format: string, content: string, defaultSource: string = 'import'): any[] {
  const def = normalizeImportSource(defaultSource);
  if (format === 'json') {
    const data = toJson(content, null);
    if (!data) throw new BadRequestException('JSON 解析失败');
    const arr = Array.isArray(data) ? data : data.questions;
    if (!Array.isArray(arr)) throw new BadRequestException('JSON 需要是数组或 {questions:[...]}');
    return arr.map((q: any) => ({
      type: (Object.values(QuestionType).includes(q.type) ? q.type : QuestionType.SINGLE) as string,
      content: String(q.content || '').trim(),
      options: Array.isArray(q.options) ? q.options.map((o: any) => ({ key: String(o.key || 'A'), text: String(o.text ?? o.content ?? '') })) : null,
      answer: String(q.answer ?? ''),
      analysis: q.analysis ? String(q.analysis) : '',
      difficulty: Number(q.difficulty || 3),
      tags: Array.isArray(q.tags) ? q.tags : [],
      source: q.source != null ? normalizeImportSource(q.source) : def,
    })).filter((q: any) => q.content);
  }
  return parseTxtQuestions(content).map((q: any) => ({ ...q, source: def, difficulty: 3, tags: [] }));
}

/** TXT 导出：与 parseTxtQuestions 的解析规则互逆（序号+题干、A. 选项、答案：、解析：） */
function exportTxtQuestions(questions: any[]): string {
  const blocks = questions.map((q, i) => {
    const lines = [`${i + 1}. ${String(q.content || '').replace(/\r?\n/g, ' ')}`];
    for (const o of q.options || []) lines.push(`${o.key}. ${o.text}`);
    lines.push(`答案：${q.answer ?? ''}`);
    if (q.analysis) lines.push(`解析：${String(q.analysis).replace(/\r?\n/g, ' ')}`);
    return lines.join('\n');
  });
  return blocks.join('\n\n') + '\n';
}

/* ---------------- Service ---------------- */
@Injectable()
export class BanksService {
  constructor(
    @InjectRepository(QuestionBank) private banks: Repository<QuestionBank>,
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(QuestionStat) private stats: Repository<QuestionStat>,
    private access: BankAccessService,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  /** 校验题库对当前用户可见（共享/自有/管理员/已积分兑换解锁）——读操作 */
  private async assertBankVisible(id: number, userId: number, role: string): Promise<QuestionBank> {
    return this.access.assertRead(await this.banks.findOneBy({ id }), userId, role);
  }

  /** 校验题库所有权（自有或管理员）——写操作 */
  private async assertBankOwner(id: number, userId: number, role: string): Promise<QuestionBank> {
    return this.access.assertOwner(await this.banks.findOneBy({ id }), userId, role);
  }

  async list(userId: number, role: string, q?: string) {
    const qb = this.banks.createQueryBuilder('b');
    if (role === 'admin') qb.where('1=1');
    else {
      // 可见 = 共享 + 自有 + 已积分兑换解锁（调优批次1/需求5）
      const unlockedIds = await this.access.unlockedBankIds(userId);
      qb.where('(b.visibility = :shared OR b.ownerId = :uid OR b.id IN (:...uids))', { shared: 'shared', uid: userId, uids: unlockedIds.length ? unlockedIds : [-1] });
    }
    if (q) qb.andWhere('b.name LIKE :q OR b.subject LIKE :q', { q: `%${q}%` });
    const list = await qb.orderBy('b.updatedAt', 'DESC').getMany();
    return Promise.all(list.map(async (b) => ({
      ...b,
      tags: toArr(b.tags),
      stats: { heatSum: await this.stats.createQueryBuilder('s').select('SUM(s.heatScore)', 'h').where('s.bankId = :id', { id: b.id }).getRawOne<{ h: number | null }>().then(r => Math.round(r?.h || 0)) },
    })));
  }

  async get(id: number, userId: number, role: string) {
    const bank = await this.assertBankVisible(id, userId, role);
    const cnt = await this.questions.countBy({ bankId: id });
    const byType = await this.questions.createQueryBuilder('q').select('q.type', 'type').addSelect('COUNT(*)', 'cnt').where('q.bankId = :id', { id }).groupBy('q.type').getRawMany();
    return { ...bank, tags: toArr(bank.tags), questionCount: cnt, byType: byType.map((r: any) => ({ type: r.type, cnt: Number(r.cnt) })) };
  }

  async create(userId: number, body: any) {
    const bank = await this.banks.save(this.banks.create({
      name: body.name, subject: body.subject || '', description: body.description || '',
      visibility: body.visibility || 'private', ownerId: userId, tags: JSON.stringify(body.tags || []),
      exchangePoints: Math.max(0, Math.min(100000, Number(body.exchangePoints || 0))),
    }));
    return bank;
  }
  async update(id: number, userId: number, role: string, body: any) {
    const bank = await this.assertBankOwner(id, userId, role);
    if (body.name != null) bank.name = body.name;
    if (body.subject != null) bank.subject = body.subject;
    if (body.description != null) bank.description = body.description;
    if (body.visibility != null) bank.visibility = body.visibility;
    if (body.tags != null) bank.tags = JSON.stringify(body.tags);
    if (body.exchangePoints != null) bank.exchangePoints = Math.max(0, Math.min(100000, Number(body.exchangePoints) || 0));
    return this.banks.save(bank);
  }
  async remove(id: number, userId: number, role: string) {
    await this.assertBankOwner(id, userId, role);
    await this.questions.delete({ bankId: id });
    await this.banks.delete({ id });
    return { ok: true };
  }

  /* ---- 题目 ---- */
  async listQuestions(bankId: number, userId: number, role: string, q: { type?: string; tag?: string; aiGenerated?: string; verified?: string; reviewStatus?: string; source?: string; missingAnalysis?: string; page?: number; pageSize?: number }) {
    await this.assertBankVisible(bankId, userId, role);
    const page = Number(q.page || 1), pageSize = Math.min(Number(q.pageSize || 20), 100);
    const qb = this.questions.createQueryBuilder('q').where('q.bankId = :id', { id: bankId });
    if (q.type) qb.andWhere('q.type = :t', { t: q.type });
    if (q.tag) qb.andWhere('q.tags LIKE :tag', { tag: `%"${q.tag}"%` });
    if (q.source) qb.andWhere('q.source = :src', { src: q.source });
    if (q.aiGenerated === '0' || q.aiGenerated === '1') qb.andWhere('q.aiGenerated = :aig', { aig: Number(q.aiGenerated) });
    if (q.verified === '0' || q.verified === '1') qb.andWhere(q.verified === '1' ? 'q.verifiedAt IS NOT NULL' : 'q.verifiedAt IS NULL');
    // #11 审核门状态筛选：pending=待审核 rejected=已打回 approved=已过审
    if (q.reviewStatus === 'pending') qb.andWhere('q.verifiedAt IS NULL AND q.rejectedAt IS NULL');
    else if (q.reviewStatus === 'rejected') qb.andWhere('q.rejectedAt IS NOT NULL');
    else if (q.reviewStatus === 'approved') qb.andWhere('q.verifiedAt IS NOT NULL');
    // 调优批次1/需求4：缺解析筛选（空或纯空白均视为缺）
    if (q.missingAnalysis === '1') qb.andWhere("(q.analysis IS NULL OR TRIM(q.analysis) = '')");
    else if (q.missingAnalysis === '0') qb.andWhere("(q.analysis IS NOT NULL AND TRIM(q.analysis) != '')");
    const [rows, total] = await qb.orderBy('q.id', 'DESC').skip((page - 1) * pageSize).take(pageSize).getManyAndCount();
    return { total, page, pageSize, items: rows.map(r => ({ ...r, options: toArr(r.optionsJson), tags: toArr(r.tags) })) };
  }

  async createQuestion(bankId: number, userId: number, role: string, body: any) {
    await this.assertBankOwner(bankId, userId, role);
    const bank = await this.banks.findOneBy({ id: bankId });
    if (!bank) throw new NotFoundException('题库不存在');
    const q = await this.questions.save(this.questions.create({
      bankId, type: body.type || QuestionType.SINGLE, content: body.content,
      optionsJson: body.options ? JSON.stringify(body.options) : null,
      answer: String(body.answer ?? ''), analysis: body.analysis || '', difficulty: Number(body.difficulty || 3),
      tags: JSON.stringify(body.tags || []), source: body.source || 'manual', aiGenerated: body.aiGenerated ? 1 : 0,
      createdBy: userId,
    }));
    bank.questionCount = await this.questions.countBy({ bankId });
    await this.banks.save(bank);
    return { ...q, options: toArr(q.optionsJson), tags: toArr(q.tags) };
  }

  async updateQuestion(id: number, userId: number, role: string, body: any) {
    const q = await this.questions.findOneBy({ id });
    if (!q) throw new NotFoundException('题目不存在');
    const bank = await this.assertBankOwner(q.bankId, userId, role);
    const wasUnverified = !q.verifiedAt;
    if (body.type != null) q.type = body.type;
    if (body.content != null) q.content = body.content;
    if (body.options != null) q.optionsJson = JSON.stringify(body.options);
    if (body.answer != null) q.answer = String(body.answer);
    if (body.analysis != null) {
      // 人工改写解析：清除 AI 生成标识（AI 输出不覆盖人工原稿，人工可修改）
      q.analysis = body.analysis;
      q.analysisAiGenerated = 0;
    }
    if (body.difficulty != null) q.difficulty = Number(body.difficulty);
    if (body.tags != null) q.tags = JSON.stringify(body.tags);
    // #11 审核门（无免审）：核实通过适用于所有来源（手工/导入/扫描入库/真题/AI 一律人工过审）
    // aiGenerated 标识与 source 永远保留；verifiedAt 仅表示人工过审时间
    const wasRejected = !!q.rejectedAt;
    const resubmitted = wasRejected && ['type', 'content', 'options', 'answer', 'analysis'].some(k => body[k] != null);
    if (body.verified === true) {
      // 通过：落核实时间并清打回标记（已过审重复提交保持原时间戳，不重复发积分）
      if (!q.verifiedAt) q.verifiedAt = new Date();
      q.rejectedAt = null; q.rejectReason = null;
    } else if (body.verified === false) {
      // 取消核实：回到待审核
      q.verifiedAt = null; q.rejectedAt = null; q.rejectReason = null;
    } else if (resubmitted) {
      // 打回后提交者修改题目 → 回到待审核重新排队（打回标记清除，等待再次审核）
      q.rejectedAt = null; q.rejectReason = null;
    }
    // 需求5：核实通过（verifiedAt 由空落值）同事务给上传者发积分（幂等）
    return this.dataSource.transaction(async (manager) => {
      const saved = await manager.getRepository(Question).save(q);
      if (wasUnverified && saved.verifiedAt) await awardQuestionVerifyPoints(manager, saved, bank);
      return saved;
    });
  }

  /** 批量确认：#11 审核门无免审后，适用于本题库内所有题目（手工/导入/扫描/真题/AI 一视同仁） */
  async verifyQuestions(bankId: number, userId: number, role: string, body: { ids: number[] }) {
    const bank = await this.assertBankOwner(bankId, userId, role);
    const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw new BadRequestException('未指定题目');
    if (ids.length > 200) throw new BadRequestException('单次最多确认 200 道题');
    return this.dataSource.transaction(async (manager) => {
      const qRepo = manager.getRepository(Question);
      const rows = await qRepo.findBy({ bankId, id: In(ids) });
      const now = new Date();
      let verified = 0;
      for (const q of rows) {
        if (q.verifiedAt) { verified++; continue; } // 幂等：已核实不重复落时间戳、不重复发积分，但计入本次确认数
        q.verifiedAt = now;
        q.rejectedAt = null; q.rejectReason = null;
        await qRepo.save(q);
        await awardQuestionVerifyPoints(manager, q, bank);
        verified++;
      }
      return { ok: true, verified };
    });
  }

  /** #11 审核门：打回（必须填理由）。已过审题打回时同时取消核实；打回不发积分 */
  async rejectQuestion(id: number, userId: number, role: string, body: RejectQuestionDto) {
    const q = await this.questions.findOneBy({ id });
    if (!q) throw new NotFoundException('题目不存在');
    await this.assertBankOwner(q.bankId, userId, role);
    const reason = String(body.reason || '').trim();
    if (!reason) throw new BadRequestException('打回必须填写理由');
    q.verifiedAt = null;
    q.rejectedAt = new Date();
    q.rejectReason = reason;
    await this.questions.save(q);
    return { ok: true, rejected: true };
  }

  /**
   * #11 审核门：管理员跨题库审核队列。
   * 默认返回全部未过审题（待审核 + 已打回）；status=pending/rejected/approved 可细分。
   * 返回含 AI 预审标记（仅供参考）与题库名，供独立审核页使用。
   */
  async reviewQueue(userId: number, role: string, q: { status?: string; aiFlag?: string; source?: string; bankId?: number; page?: number; pageSize?: number }) {
    if (role !== 'admin') throw new ForbiddenException('仅管理员可访问审核队列');
    const page = Number(q.page || 1), pageSize = Math.min(Number(q.pageSize || 20), 100);
    const qb = this.questions.createQueryBuilder('q');
    if (q.status === 'pending') qb.where('q.verifiedAt IS NULL AND q.rejectedAt IS NULL');
    else if (q.status === 'rejected') qb.where('q.rejectedAt IS NOT NULL');
    else if (q.status === 'approved') qb.where('q.verifiedAt IS NOT NULL');
    else qb.where('q.verifiedAt IS NULL'); // 默认：待审核 + 已打回（全部未过审）
    if (q.aiFlag === 'confirmed_error' || q.aiFlag === 'suspected_error') qb.andWhere('q.aiReviewFlag = :flag', { flag: q.aiFlag });
    else if (q.aiFlag === 'none') qb.andWhere("(q.aiReviewFlag IS NULL OR q.aiReviewFlag = '')");
    if (q.source) qb.andWhere('q.source = :src', { src: q.source });
    if (q.bankId) qb.andWhere('q.bankId = :bid', { bid: Number(q.bankId) });
    const [rows, total] = await qb.orderBy('q.id', 'DESC').skip((page - 1) * pageSize).take(pageSize).getManyAndCount();
    const bankIds = [...new Set(rows.map(r => r.bankId))];
    const bankRows = bankIds.length ? await this.banks.find({ where: { id: In(bankIds) } }) : [];
    const bankMap = new Map(bankRows.map(b => [b.id, b.name]));
    const cntQb = this.questions.createQueryBuilder('q').where('q.verifiedAt IS NULL');
    const [pendingCount, rejectedCount] = await Promise.all([
      cntQb.clone().andWhere('q.rejectedAt IS NULL').getCount(),
      cntQb.clone().andWhere('q.rejectedAt IS NOT NULL').getCount(),
    ]);
    return {
      total, page, pageSize, pendingCount, rejectedCount,
      items: rows.map(r => ({
        id: r.id, bankId: r.bankId, bankName: bankMap.get(r.bankId) || `#${r.bankId}`,
        type: r.type, content: r.content, options: toArr(r.optionsJson), answer: r.answer,
        analysis: r.analysis || '', difficulty: r.difficulty, tags: toArr(r.tags),
        source: r.source, aiGenerated: !!r.aiGenerated,
        verifiedAt: r.verifiedAt, rejectedAt: r.rejectedAt, rejectReason: r.rejectReason,
        aiReviewFlag: r.aiReviewFlag || null, aiReviewReason: r.aiReviewReason || null, aiReviewAt: r.aiReviewAt,
        createdAt: r.createdAt,
      })),
    };
  }
  async removeQuestion(id: number, userId: number, role: string) {
    const q = await this.questions.findOneBy({ id });
    if (!q) throw new NotFoundException('题目不存在');
    await this.assertBankOwner(q.bankId, userId, role);
    await this.questions.delete({ id });
    return { ok: true };
  }

  async importQuestions(bankId: number, userId: number, role: string, body: ImportQuestionsDto) {
    await this.assertBankOwner(bankId, userId, role);
    const bank = await this.banks.findOneBy({ id: bankId });
    if (!bank) throw new NotFoundException('题库不存在');
    const items = parseImport(body.format || 'txt', body.content || '', body.source || 'import');
    if (!items.length) throw new BadRequestException('未解析到有效题目');
    if (items.length > IMPORT_MAX_QUESTIONS) throw new BadRequestException(`单次最多导入 ${IMPORT_MAX_QUESTIONS} 道题，当前 ${items.length} 道，请分批导入`);
    for (const it of items) {
      await this.questions.save(this.questions.create({ bankId, type: it.type, content: it.content, optionsJson: it.options ? JSON.stringify(it.options) : null, answer: String(it.answer ?? ''), analysis: it.analysis || '', difficulty: Number(it.difficulty || 3), tags: JSON.stringify(it.tags || []), source: it.source || 'import', createdBy: userId }));
    }
    bank.questionCount = await this.questions.countBy({ bankId });
    await this.banks.save(bank);
    return { ok: true, imported: items.length };
  }

  /**
   * 题目导出（读操作，ADR-0003：所有者/管理员/共享题库读者可导出）。
   * JSON 为无损格式（题型/难度/标签/AI 生成标识），可回灌 import 接口；
   * TXT 与导入解析规则互逆，但不保留题型/难度/标签（判断题除外）。
   */
  async exportQuestions(bankId: number, userId: number, role: string, format: string) {
    const bank = await this.assertBankVisible(bankId, userId, role);
    const fmt = format === 'txt' ? 'txt' : 'json';
    const total = await this.questions.countBy({ bankId });
    if (total > EXPORT_MAX_QUESTIONS) throw new BadRequestException(`题库共 ${total} 道题，超过单次导出上限 ${EXPORT_MAX_QUESTIONS}，请先拆分题库`);
    const rows = await this.questions.find({ where: { bankId }, order: { id: 'ASC' } });
    const questions = rows.map(r => ({
      type: r.type, content: r.content,
      options: toArr(r.optionsJson),
      answer: r.answer, analysis: r.analysis || '', difficulty: r.difficulty,
      tags: toArr(r.tags),
      aiGenerated: !!r.aiGenerated, verified: !!r.verifiedAt, source: r.source,
    }));
    const meta = { bankId: bank.id, bankName: bank.name, subject: bank.subject, visibility: bank.visibility, exportedAt: new Date().toISOString(), count: questions.length };
    const content = fmt === 'json'
      ? JSON.stringify({ questions, meta }, null, 2)
      : exportTxtQuestions(questions);
    return { format: fmt, count: questions.length, content };
  }
}

/* ---------------- Controller ---------------- */
@UseGuards(JwtAuthGuard)
@Controller('banks')
export class BanksController {
  constructor(private svc: BanksService) {}
  @Get() list(@CurrentUser() u: any, @Query('q') q?: string) { return this.svc.list(u.id, u.role, q); }
  @Post() create(@CurrentUser() u: any, @Body() b: any) { return this.svc.create(u.id, b); }
  @Get(':id') get(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.get(id, u.id, u.role); }
  @Patch(':id') update(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.svc.update(id, u.id, u.role, b); }
  @Delete(':id') remove(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.remove(id, u.id, u.role); }

  @Get(':id/questions') listQ(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Query() q: any) { return this.svc.listQuestions(id, u.id, u.role, q); }
  @Post(':id/questions') createQ(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.svc.createQuestion(id, u.id, u.role, b); }
  @Post(':id/questions/verify') verifyQ(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.svc.verifyQuestions(id, u.id, u.role, b); }
  @Post(':id/import') importQ(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() b: ImportQuestionsDto) { return this.svc.importQuestions(id, u.id, u.role, b); }
  @Get(':id/export') exportQ(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Query('format') format?: string) { return this.svc.exportQuestions(id, u.id, u.role, format || 'json'); }
  @Patch('questions/:qid') updateQ(@CurrentUser() u: any, @Param('qid', ParseIntPipe) qid: number, @Body() b: any) { return this.svc.updateQuestion(qid, u.id, u.role, b); }
  @Delete('questions/:qid') removeQ(@CurrentUser() u: any, @Param('qid', ParseIntPipe) qid: number) { return this.svc.removeQuestion(qid, u.id, u.role); }
  // #11 审核门：管理员跨题库审核队列与打回端点（无免审，所有来源入库即待审）
  @Get('review/queue') reviewQueue(@CurrentUser() u: any, @Query() q: any) { return this.svc.reviewQueue(u.id, u.role, q); }
  @Post('questions/:qid/reject') rejectQ(@CurrentUser() u: any, @Param('qid', ParseIntPipe) qid: number, @Body() b: RejectQuestionDto) { return this.svc.rejectQuestion(qid, u.id, u.role, b); }
}

@Module({
  imports: [TypeOrmModule.forFeature([QuestionBank, Question, QuestionStat])],
  controllers: [BanksController],
  providers: [BanksService],
})
export class BanksModule {}
