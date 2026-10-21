import { Module, Controller, Get, Post, Patch, Delete, Body, Param, Query, Injectable, UseGuards, BadRequestException, NotFoundException, ForbiddenException, ParseIntPipe, Optional, Inject } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ScanJob, ScanJobItem, Question, QuestionBank, WrongQuestion } from './entities';
import { JwtAuthGuard, CurrentUser, REAL_EXAM_SOURCE, toJson } from './common';
import { AiService, AiModule } from './ai';

/* ================= 纯函数：OCR 文本结构化（固定样例测试见 scan.spec.ts） ================= */

export interface ScanOption { key: string; text: string }
export interface ScanQuestionDraft {
  questionNo: string;
  pageNo: number;
  rawText: string;
  type: string;
  content: string;
  options: ScanOption[] | null;
  answer: string;
  analysis: string;
  difficulty: number;
  tags: string[];
  confidence: number;
}
export interface ScanAnalysisSegment { questionNo: string; answer: string; analysis: string; rawText: string; pageNo: number }
export interface OcrWord { pageNo: number; text: string; x: number; y: number; w: number; h: number; confidence?: number }
export interface RedRegion { pageNo: number; x: number; y: number; w: number; h: number; ring?: boolean }

/** 全角数字/标点归一化（OCR 常见），保留换行结构 */
export function normalizeOcrText(text: string): string {
  return (text || '')
    .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[Ａ-Ｚａ-ｚ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[．｡]/g, '.')
    .replace(/[、，]/g, ',')
    .replace(/[：]/g, ':')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/\r\n?/g, '\n');
}

/** 按行首题号（1、 / 1. / 1．/ 1, / 1: / 1)）切段 */
export function splitByQuestionNo(text: string): { questionNo: string; body: string }[] {
  const re = /^[ \t]*(\d{1,3})[ \t]*[、.,，:：)][ \t]*/gm;
  const marks: { no: string; bodyStart: number; headerStart: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) marks.push({ no: String(Number(m[1])), bodyStart: re.lastIndex, headerStart: m.index });
  const out: { questionNo: string; body: string }[] = [];
  for (let i = 0; i < marks.length; i++) {
    const body = text.slice(marks[i].bodyStart, i + 1 < marks.length ? marks[i + 1].headerStart : text.length).trim();
    if (body) out.push({ questionNo: marks[i].no, body });
  }
  return out;
}

const ANSWER_RE = /(?:参考答案|【答案】|答案)[ \t]*[:：]?[ \t]*([^\n]*)/;
const ANALYSIS_RE = /(?:【解析】|解析|【分析】|分析)[ \t]*[:：]?[ \t]*([\s\S]*)$/;

function extractAnswer(body: string): string {
  const m = ANSWER_RE.exec(body);
  return m ? m[1].trim().replace(/[。\s]+$/, '') : '';
}
function extractAnalysis(body: string): string {
  const m = ANALYSIS_RE.exec(body);
  return m ? m[1].trim() : '';
}
/** 题干 = 去掉答案/解析段后的正文 */
function extractStem(body: string): string {
  let stem = body;
  const a = ANSWER_RE.exec(stem);
  if (a) stem = stem.slice(0, a.index);
  const z = ANALYSIS_RE.exec(stem);
  if (z) stem = stem.slice(0, z.index);
  return stem.trim();
}

function extractOptions(stem: string): { options: ScanOption[]; content: string } {
  const optRe = /(?:^|\n)\s*(?:([A-Ha-h])\s*[.、.,，:：)]|\(([A-Ha-h])\))\s*([^\n]*)/g;
  const options: ScanOption[] = [];
  let m: RegExpExecArray | null;
  let firstIdx = -1;
  while ((m = optRe.exec(stem))) {
    const key = (m[1] || m[2]).toUpperCase();
    if (firstIdx < 0) firstIdx = m.index;
    options.push({ key, text: (m[3] || '').trim() });
  }
  return { options, content: (firstIdx >= 0 ? stem.slice(0, firstIdx) : stem).trim() };
}

export function inferScanType(content: string, options: ScanOption[] | null, answer: string): string {
  const a = (answer || '').trim();
  if (options && options.length >= 2) {
    if (/^[A-Ha-h]([,，][A-Ha-h])+$/.test(a) || /^[A-Ha-h]{2,}$/.test(a)) return 'multiple';
    return 'single';
  }
  if (/^(正确|错误|对|错|√|×|T|F|true|false)$/i.test(a)) return 'judge';
  if (a.includes('|')) return 'fill';
  return 'essay';
}

/** 识别页 → 题目候选（questionNo/rawText/type/content/options/answer/analysis） */
export function parseScanQuestions(text: string, pageNo = 1, pageConfidence = 0): ScanQuestionDraft[] {
  const norm = normalizeOcrText(text);
  return splitByQuestionNo(norm).map(({ questionNo, body }) => {
    const stem = extractStem(body);
    const { options, content } = extractOptions(stem);
    const answer = extractAnswer(body);
    const analysis = extractAnalysis(body);
    let confidence = Math.max(0, Math.min(100, Math.round(pageConfidence || 0)));
    if ((content || '').trim().length < 8) confidence = Math.max(0, confidence - 25); // 题干过短：结构性低置信度
    return {
      questionNo, pageNo, rawText: body.slice(0, 8000),
      type: inferScanType(content, options, answer),
      content: content || '', options: options.length ? options : null,
      answer, analysis, difficulty: 3, tags: [], confidence,
    };
  });
}

/** 解析页 → 按题号的解析段（含答案，可回填题目候选） */
export function parseScanAnalyses(text: string, pageNo = 1): ScanAnalysisSegment[] {
  const norm = normalizeOcrText(text);
  return splitByQuestionNo(norm).map(({ questionNo, body }) => ({
    questionNo,
    answer: extractAnswer(body),
    analysis: extractAnalysis(body) || extractStem(body),
    rawText: body.slice(0, 8000),
    pageNo,
  }));
}

/**
 * 解析按题号挂接：题号命中的回填进题目候选（解析页为准），对不上的返回待人工确认列表。
 */
export function matchAnalyses(
  drafts: ScanQuestionDraft[],
  segments: ScanAnalysisSegment[],
): { drafts: ScanQuestionDraft[]; unmatched: ScanAnalysisSegment[] } {
  const byNo = new Map(drafts.map(d => [d.questionNo, d]));
  const unmatched: ScanAnalysisSegment[] = [];
  for (const seg of segments) {
    const d = byNo.get(seg.questionNo);
    if (!d) { unmatched.push(seg); continue; }
    if (seg.answer && !d.answer) d.answer = seg.answer;
    if (seg.analysis) d.analysis = seg.analysis;
  }
  return { drafts, unmatched };
}

/**
 * 红笔圈题号映射（需求1）：圈形红色区域内若包含 1-3 位数字词，则该题号被圈中。
 * 非圈形红笔痕迹（划线/批注）不映射，避免误判；灰度扫描件无红色区域（前端给出「请用彩色扫描」提示）。
 */
export function mapRedMarksToQuestionNos(regions: RedRegion[], words: OcrWord[]): number[] {
  const nos = new Set<number>();
  for (const r of regions || []) {
    if (r.ring === false) continue;
    const pad = Math.min(r.w || 0, r.h || 0) * 0.3;
    for (const w of words || []) {
      if (w.pageNo !== r.pageNo) continue;
      const cx = w.x + w.w / 2, cy = w.y + w.h / 2;
      if (cx < r.x - pad || cx > r.x + r.w + pad || cy < r.y - pad || cy > r.y + r.h + pad) continue;
      const m = /^(\d{1,3})$/.exec((w.text || '').trim());
      if (m) nos.add(Number(m[1]));
    }
  }
  return [...nos].sort((a, b) => a - b);
}

/** 页面用途启发式：答案/解析标记密集 → 解析页（可在预览中人工改判） */
export function detectPageKind(text: string): 'questions' | 'analysis' {
  const norm = normalizeOcrText(text);
  const markerCount = (norm.match(/(?:参考答案|【答案】|答案)[ \t]*[:：]?/g) || []).length
    + (norm.match(/(?:【解析】|解析|【分析】|分析)[ \t]*[:：]?/g) || []).length;
  return markerCount >= 3 ? 'analysis' : 'questions';
}

/* ================= DTO ================= */

export class OcrWordDto {
  @IsInt() pageNo!: number;
  @IsString() @MaxLength(50) text!: string;
  @IsInt() x!: number;
  @IsInt() y!: number;
  @IsInt() w!: number;
  @IsInt() h!: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) confidence?: number;
}

export class RedRegionDto {
  @IsInt() pageNo!: number;
  @IsInt() x!: number;
  @IsInt() y!: number;
  @IsInt() w!: number;
  @IsInt() h!: number;
  @IsOptional() @IsBoolean() ring?: boolean;
}

export class PageOcrDto {
  @IsInt() @Min(1) pageNo!: number;
  @IsString() @MaxLength(200_000) text!: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) confidence?: number;
  @IsOptional() @IsIn(['color', 'grayscale', 'unknown']) colorMode?: string;
  @IsOptional() @IsIn(['questions', 'analysis']) kind?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => OcrWordDto) words?: OcrWordDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => RedRegionDto) redRegions?: RedRegionDto[];
}

export class SubmitPagesDto {
  @IsOptional() @IsInt() @Min(1) @Max(500) totalPages?: number;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => PageOcrDto) pages!: PageOcrDto[];
}

export class CreateScanJobDto {
  @IsInt() @Min(1) bankId!: number;
  @IsOptional() @IsString() @MaxLength(200) fileName?: string;
}

export class UpdateScanItemDto {
  @IsOptional() @IsIn(['single', 'multiple', 'judge', 'fill', 'essay']) type?: string;
  @IsOptional() @IsString() @MaxLength(20_000) content?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) options?: { key: string; text: string }[];
  @IsOptional() @IsString() @MaxLength(20_000) answer?: string;
  @IsOptional() @IsString() @MaxLength(20_000) analysis?: string;
  @IsOptional() @IsString() @Matches(/^\d{1,3}$/) questionNo?: string;
  @IsOptional() @IsBoolean() wrongMark?: boolean;
  @IsOptional() @IsIn(['pending', 'imported', 'manual', 'failed']) status?: string;
  @IsOptional() @IsInt() @Min(0) linkedItemId?: number;
}

export class CommitScanDto {
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsInt({ each: true }) includeItemIds?: number[];
  /** 人工确认闸门：预览校对后勾选确认入库（禁止 OCR 结果未经确认直接写题目表） */
  @IsBoolean() confirm!: boolean;
}

export class ScanJobsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) bankId?: number;
}

/* ================= Service ================= */

const GRAYSCALE_WARNING = '检测到灰度/黑白扫描件：红笔错题标记无法识别，请用彩色扫描，或在预览页人工勾选错题号';

@Injectable()
export class ScanService {
  constructor(
    @InjectRepository(ScanJob) private jobs: Repository<ScanJob>,
    @InjectRepository(ScanJobItem) private items: Repository<ScanJobItem>,
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(QuestionBank) private banks: Repository<QuestionBank>,
    @InjectRepository(WrongQuestion) private wrong: Repository<WrongQuestion>,
    @InjectDataSource() private dataSource: DataSource,
    // #11 审核门：入库后自动 AI 预审（可选注入，纯函数单测无需构造）
    @Optional() @Inject(AiService) private ai?: AiService,
  ) {}

  /** 任务归属校验：仅创建者（或 admin）可读写 */
  private async assertJob(id: number, userId: number, role: string): Promise<ScanJob> {
    const job = await this.jobs.findOneBy({ id });
    if (!job) throw new NotFoundException('扫描任务不存在');
    if (role !== 'admin' && job.userId !== userId) throw new NotFoundException('扫描任务不存在');
    return job;
  }

  private async assertBankOwner(bankId: number, userId: number, role: string): Promise<QuestionBank> {
    const bank = await this.banks.findOneBy({ id: bankId });
    if (!bank) throw new NotFoundException('题库不存在');
    if (role !== 'admin' && bank.ownerId !== userId) throw new ForbiddenException('无权操作此题库');
    return bank;
  }

  async createJob(userId: number, role: string, body: CreateScanJobDto) {
    await this.assertBankOwner(body.bankId, userId, role);
    const job = await this.jobs.save(this.jobs.create({ userId, bankId: body.bankId, fileName: body.fileName || '', status: 'pending' }));
    return { id: job.id, status: job.status };
  }

  /**
   * 接收 OCR 结果（浏览器完成 PDF 渲染与识别），服务端执行结构化解析并生成预览条目。
   * 识别结果只落 scan_job_items（待确认），绝不直接写题目表。
   */
  async submitPages(id: number, userId: number, role: string, body: SubmitPagesDto) {
    const job = await this.assertJob(id, userId, role);
    if (job.status === 'done') throw new BadRequestException('该任务已入库，不能重复提交识别结果');
    const pages = [...body.pages].sort((a, b) => a.pageNo - b.pageNo);
    if (!pages.length) throw new BadRequestException('未收到识别结果');

    const drafts: ScanQuestionDraft[] = [];
    const segments: ScanAnalysisSegment[] = [];
    const allWords: OcrWord[] = [];
    const allRegions: RedRegion[] = [];
    let grayscale = false;
    for (const p of pages) {
      (p.words || []).forEach(w => allWords.push(w));
      (p.redRegions || []).forEach(r => allRegions.push(r));
      if (p.colorMode === 'grayscale') grayscale = true;
      const kind = p.kind || detectPageKind(p.text);
      if (kind === 'analysis') segments.push(...parseScanAnalyses(p.text, p.pageNo));
      else drafts.push(...parseScanQuestions(p.text, p.pageNo, p.confidence ?? 0));
    }

    const matched = matchAnalyses(drafts, segments);
    const circled = mapRedMarksToQuestionNos(allRegions, allWords);

    return this.dataSource.transaction(async (manager) => {
      const itemRepo = manager.getRepository(ScanJobItem);
      await itemRepo.delete({ jobId: job.id });
      const qItems: ScanJobItem[] = [];
      for (const d of matched.drafts) {
        const it = itemRepo.create({
          jobId: job.id,
          kind: 'question',
          questionNo: d.questionNo,
          rawText: d.rawText,
          structuredJson: JSON.stringify({ type: d.type, content: d.content, options: d.options, answer: d.answer, analysis: d.analysis, difficulty: d.difficulty, tags: d.tags, pageNo: d.pageNo }),
          confidence: d.confidence,
          status: d.content ? 'pending' : 'failed', // 识别失败/空题干保留展示，不静默丢弃
          wrongMark: circled.includes(Number(d.questionNo)) ? 1 : 0,
        });
        qItems.push(await itemRepo.save(it));
      }
      const aItems: ScanJobItem[] = [];
      for (const s of matched.unmatched) {
        aItems.push(await itemRepo.save(itemRepo.create({
          jobId: job.id,
          kind: 'analysis',
          questionNo: s.questionNo,
          rawText: s.rawText,
          structuredJson: JSON.stringify({ answer: s.answer, analysis: s.analysis, pageNo: s.pageNo }),
          confidence: 0,
          status: 'manual', // 题号匹配不上 → 待人工确认归属
        })));
      }
      job.status = 'processing';
      job.totalPages = body.totalPages || pages.length;
      job.questionCount = qItems.length;
      job.warning = grayscale ? GRAYSCALE_WARNING : null;
      await manager.getRepository(ScanJob).save(job);
      return this.jobDetail(job.id);
    });
  }

  async jobDetail(id: number) {
    const job = await this.jobs.findOneBy({ id });
    if (!job) throw new NotFoundException('扫描任务不存在');
    const items = (await this.items.find({ where: { jobId: id }, order: { id: 'ASC' } })).map(i => ({
      id: i.id, kind: i.kind, questionNo: i.questionNo, rawText: i.rawText, confidence: i.confidence,
      status: i.status, wrongMark: i.wrongMark, linkedItemId: i.linkedItemId, questionId: i.questionId,
      ...toJson(i.structuredJson, {}),
    }));
    return { job, items };
  }

  /** 任务详情（含归属校验） */
  async detail(id: number, userId: number, role: string) {
    await this.assertJob(id, userId, role);
    return this.jobDetail(id);
  }

  async listJobs(userId: number, role: string, bankId?: number) {
    const where: any = role === 'admin' ? {} : { userId };
    if (bankId) where.bankId = bankId;
    const rows = await this.jobs.find({ where, order: { id: 'DESC' }, take: 50 });
    return rows.map(j => ({ id: j.id, bankId: j.bankId, fileName: j.fileName, status: j.status, totalPages: j.totalPages, questionCount: j.questionCount, importedCount: j.importedCount, warning: j.warning, error: j.error, createdAt: j.createdAt, finishedAt: j.finishedAt }));
  }

  /** 预览校对：人工编辑识别结果（题干/选项/答案/解析/题号/错题勾选/解析归属） */
  async updateItem(jobId: number, itemId: number, userId: number, role: string, body: UpdateScanItemDto) {
    await this.assertJob(jobId, userId, role);
    const it = await this.items.findOneBy({ id: itemId, jobId });
    if (!it) throw new NotFoundException('识别条目不存在');
    const s: any = it.structuredJson && it.structuredJson !== '{}' ? JSON.parse(it.structuredJson) : {};
    if (body.type != null) s.type = body.type;
    if (body.content != null) s.content = body.content;
    if (body.options != null) s.options = body.options.map(o => ({ key: String(o.key || 'A'), text: String(o.text ?? '') }));
    if (body.answer != null) s.answer = String(body.answer);
    if (body.analysis != null) s.analysis = String(body.analysis);
    if (body.questionNo != null) it.questionNo = body.questionNo;
    if (body.wrongMark != null) it.wrongMark = body.wrongMark ? 1 : 0;
    if (body.status != null) it.status = body.status;
    if (body.linkedItemId != null) it.linkedItemId = body.linkedItemId || null;
    it.structuredJson = JSON.stringify(s);
    await this.items.save(it);
    return this.jobDetail(jobId);
  }

  /**
   * 确认入库（人工预览校对后）：
   * - 题目：source=real-exam、verifiedAt=null（待核实，走「快审真题」）、createdBy=操作者
   * - 红笔圈中题号 → 自动进错题本（立即进入复习队列）
   * - 解析按题号挂接到对应题目 analysis；对不上的解析条目保持「待人工确认」
   */
  async commit(jobId: number, userId: number, role: string, body: CommitScanDto) {
    const job = await this.assertJob(jobId, userId, role);
    if (body.confirm !== true) throw new BadRequestException('识别结果须经人工预览校对并确认后才可入库');
    if (job.status === 'done') throw new BadRequestException('该任务已入库');
    const bank = await this.assertBankOwner(job.bankId, userId, role);
    const all = await this.items.find({ where: { jobId }, order: { id: 'ASC' } });
    const include = body.includeItemIds && body.includeItemIds.length ? new Set(body.includeItemIds) : null;
    const qItems = all.filter(i => i.kind === 'question' && i.status === 'pending' && (!include || include.has(i.id)) && JSON.parse(i.structuredJson || '{}').content);
    if (!qItems.length) throw new BadRequestException('没有可入库的题目条目（请先在预览页校对）');

    return this.dataSource.transaction(async (manager) => {
      const qRepo = manager.getRepository(Question);
      const wRepo = manager.getRepository(WrongQuestion);
      const itemRepo = manager.getRepository(ScanJobItem);
      const imported: { itemId: number; questionId: number; questionNo: string }[] = [];
      let wrongMarked = 0;

      for (const it of qItems) {
        const s: any = JSON.parse(it.structuredJson || '{}');
        const q = await qRepo.save(qRepo.create({
          bankId: job.bankId,
          type: s.type || 'single',
          content: String(s.content || ''),
          optionsJson: Array.isArray(s.options) && s.options.length ? JSON.stringify(s.options) : null,
          answer: String(s.answer ?? ''),
          analysis: String(s.analysis || ''),
          difficulty: Number(s.difficulty || 3),
          tags: JSON.stringify(s.tags || []),
          source: REAL_EXAM_SOURCE,
          aiGenerated: 0,
          createdBy: userId,
          verifiedAt: null,
        }));
        it.status = 'imported';
        it.questionId = q.id;
        await itemRepo.save(it);
        imported.push({ itemId: it.id, questionId: q.id, questionNo: it.questionNo });

        if (it.wrongMark) {
          const exists = await wRepo.findOneBy({ userId, questionId: q.id });
          if (!exists) {
            await wRepo.save(wRepo.create({ userId, questionId: q.id, bankId: job.bankId, wrongCount: 1, mastered: 0, reviewCount: 0, lapses: 0, firstWrongAt: new Date(), dueAt: new Date() }));
            wrongMarked++;
          }
        }
      }

      // 解析按题号挂接（题号命中或人工指定归属）；对不上的保持「待人工确认」
      let analysesAttached = 0;
      for (const a of all.filter(i => i.kind === 'analysis')) {
        const target = a.linkedItemId
          ? imported.find(x => x.itemId === a.linkedItemId)
          : imported.find(x => x.questionNo === a.questionNo);
        if (!target) continue;
        const as: any = JSON.parse(a.structuredJson || '{}');
        const tq = await qRepo.findOneBy({ id: target.questionId });
        if (tq && as.analysis) {
          tq.analysis = String(as.analysis);
          if (as.answer && !tq.answer) tq.answer = String(as.answer);
          await qRepo.save(tq);
          a.status = 'imported';
          a.questionId = tq.id;
          await itemRepo.save(a);
          analysesAttached++;
        }
      }

      const qCount = await qRepo.countBy({ bankId: job.bankId });
      bank.questionCount = qCount;
      await manager.getRepository(QuestionBank).save(bank);
      job.status = 'done';
      job.importedCount = imported.length;
      job.questionCount = qCount;
      job.finishedAt = new Date();
      await manager.getRepository(ScanJob).save(job);

      // #11 审核门：入库题自动 AI 预审（最多前 20 题，失败静默不影响入库结果；标记仅供审核参考）
      if (this.ai && imported.length) {
        const ids = imported.slice(0, 20).map(x => x.questionId);
        void this.ai.preReviewQuestions(ids).catch(() => {});
      }

      return {
        ok: true,
        imported: imported.length,
        wrongMarked,
        analysesAttached,
        pendingAnalyses: all.filter(i => i.kind === 'analysis' && i.status === 'manual').length,
      };
    });
  }

  async removeJob(jobId: number, userId: number, role: string) {
    await this.assertJob(jobId, userId, role);
    await this.items.delete({ jobId });
    await this.jobs.delete({ id: jobId });
    return { ok: true };
  }
}

/* ================= Controller ================= */

@UseGuards(JwtAuthGuard)
@Controller('scan')
export class ScanController {
  constructor(private svc: ScanService) {}
  @Post('jobs') create(@CurrentUser() u: any, @Body() b: CreateScanJobDto) { return this.svc.createJob(u.id, u.role, b); }
  @Get('jobs') list(@CurrentUser() u: any, @Query() q: ScanJobsQueryDto) { return this.svc.listJobs(u.id, u.role, q.bankId); }
  @Get('jobs/:id') detail(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.detail(id, u.id, u.role); }
  @Post('jobs/:id/pages') pages(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() b: SubmitPagesDto) { return this.svc.submitPages(id, u.id, u.role, b); }
  @Patch('jobs/:id/items/:itemId') updateItem(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Param('itemId', ParseIntPipe) itemId: number, @Body() b: UpdateScanItemDto) { return this.svc.updateItem(id, itemId, u.id, u.role, b); }
  @Post('jobs/:id/commit') commit(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() b: CommitScanDto) { return this.svc.commit(id, u.id, u.role, b); }
  @Delete('jobs/:id') remove(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.removeJob(id, u.id, u.role); }
}

@Module({
  imports: [TypeOrmModule.forFeature([ScanJob, ScanJobItem, Question, QuestionBank, WrongQuestion]), AiModule], // #11：入库后自动 AI 预审
  controllers: [ScanController],
  providers: [ScanService],
})
export class ScanModule {}
