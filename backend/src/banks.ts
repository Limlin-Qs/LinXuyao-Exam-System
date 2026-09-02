import { Module, Controller, Get, Post, Patch, Delete, Body, Param, Query, Injectable, UseGuards, BadRequestException, NotFoundException, ForbiddenException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { QuestionBank, Question, QuestionStat, QuestionType } from './entities';
import { JwtAuthGuard, CurrentUser, Roles, RolesGuard, toArr, toJson } from './common';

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
    } else if (!cur.type) {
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

function parseImport(format: string, content: string): any[] {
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
      source: 'import',
    })).filter((q: any) => q.content);
  }
  return parseTxtQuestions(content).map((q: any) => ({ ...q, source: 'import', difficulty: 3, tags: [] }));
}

/* ---------------- Service ---------------- */
@Injectable()
export class BanksService {
  constructor(
    @InjectRepository(QuestionBank) private banks: Repository<QuestionBank>,
    @InjectRepository(Question) private questions: Repository<Question>,
    @InjectRepository(QuestionStat) private stats: Repository<QuestionStat>,
  ) {}

  /** 校验题库对当前用户可见（共享或自有或管理员）——读操作 */
  private async assertBankVisible(id: number, userId: number, role: string): Promise<QuestionBank> {
    const bank = await this.banks.findOneBy({ id });
    if (!bank) throw new NotFoundException('题库不存在');
    if (role === 'admin' || bank.visibility === 'shared' || bank.ownerId === userId) return bank;
    throw new NotFoundException('题库不存在');
  }

  /** 校验题库所有权（自有或管理员）——写操作 */
  private async assertBankOwner(id: number, userId: number, role: string): Promise<QuestionBank> {
    const bank = await this.banks.findOneBy({ id });
    if (!bank) throw new NotFoundException('题库不存在');
    if (role === 'admin' || bank.ownerId === userId) return bank;
    throw new ForbiddenException('无权操作此题库');
  }

  async list(userId: number, role: string, q?: string) {
    const qb = this.banks.createQueryBuilder('b')
      .where('(b.visibility = :shared OR b.ownerId = :uid)', { shared: 'shared', uid: role === 'admin' ? -1 : userId });
    if (role === 'admin') qb.where('1=1');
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
    const bank = await this.banks.save(this.banks.create({ name: body.name, subject: body.subject || '', description: body.description || '', visibility: body.visibility || 'private', ownerId: userId, tags: JSON.stringify(body.tags || []) }));
    return bank;
  }
  async update(id: number, userId: number, role: string, body: any) {
    const bank = await this.assertBankOwner(id, userId, role);
    if (body.name != null) bank.name = body.name;
    if (body.subject != null) bank.subject = body.subject;
    if (body.description != null) bank.description = body.description;
    if (body.visibility != null) bank.visibility = body.visibility;
    if (body.tags != null) bank.tags = JSON.stringify(body.tags);
    return this.banks.save(bank);
  }
  async remove(id: number, userId: number, role: string) {
    await this.assertBankOwner(id, userId, role);
    await this.questions.delete({ bankId: id });
    await this.banks.delete({ id });
    return { ok: true };
  }

  /* ---- 题目 ---- */
  async listQuestions(bankId: number, userId: number, role: string, q: { type?: string; tag?: string; aiGenerated?: string; verified?: string; page?: number; pageSize?: number }) {
    await this.assertBankVisible(bankId, userId, role);
    const page = Number(q.page || 1), pageSize = Math.min(Number(q.pageSize || 20), 100);
    const qb = this.questions.createQueryBuilder('q').where('q.bankId = :id', { id: bankId });
    if (q.type) qb.andWhere('q.type = :t', { t: q.type });
    if (q.tag) qb.andWhere('q.tags LIKE :tag', { tag: `%"${q.tag}"%` });
    if (q.aiGenerated === '0' || q.aiGenerated === '1') qb.andWhere('q.aiGenerated = :aig', { aig: Number(q.aiGenerated) });
    if (q.verified === '0' || q.verified === '1') qb.andWhere(q.verified === '1' ? 'q.verifiedAt IS NOT NULL' : 'q.verifiedAt IS NULL');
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
    }));
    bank.questionCount = await this.questions.countBy({ bankId });
    await this.banks.save(bank);
    return { ...q, options: toArr(q.optionsJson), tags: toArr(q.tags) };
  }

  async updateQuestion(id: number, userId: number, role: string, body: any) {
    const q = await this.questions.findOneBy({ id });
    if (!q) throw new NotFoundException('题目不存在');
    await this.assertBankOwner(q.bankId, userId, role);
    if (body.type != null) q.type = body.type;
    if (body.content != null) q.content = body.content;
    if (body.options != null) q.optionsJson = JSON.stringify(body.options);
    if (body.answer != null) q.answer = String(body.answer);
    if (body.analysis != null) q.analysis = body.analysis;
    if (body.difficulty != null) q.difficulty = Number(body.difficulty);
    if (body.tags != null) q.tags = JSON.stringify(body.tags);
    // TASK-006：AI 生成题的人工确认/取消确认（aiGenerated 标识保留，仅追加确认时间戳）
    if (body.verified === true && q.aiGenerated === 1) q.verifiedAt = new Date();
    else if (body.verified === false) q.verifiedAt = null;
    return this.questions.save(q);
  }

  /** 批量确认 AI 生成题：仅作用于本题库内 aiGenerated=1 的题目 */
  async verifyQuestions(bankId: number, userId: number, role: string, body: { ids: number[] }) {
    await this.assertBankOwner(bankId, userId, role);
    const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw new BadRequestException('未指定题目');
    if (ids.length > 200) throw new BadRequestException('单次最多确认 200 道题');
    const res = await this.questions.update({ bankId, aiGenerated: 1, id: In(ids) }, { verifiedAt: new Date() });
    return { ok: true, verified: res.affected || 0 };
  }
  async removeQuestion(id: number, userId: number, role: string) {
    const q = await this.questions.findOneBy({ id });
    if (!q) throw new NotFoundException('题目不存在');
    await this.assertBankOwner(q.bankId, userId, role);
    await this.questions.delete({ id });
    return { ok: true };
  }

  async importQuestions(bankId: number, userId: number, role: string, body: { format: string; content: string }) {
    await this.assertBankOwner(bankId, userId, role);
    const bank = await this.banks.findOneBy({ id: bankId });
    if (!bank) throw new NotFoundException('题库不存在');
    const items = parseImport(body.format || 'txt', body.content || '');
    if (!items.length) throw new BadRequestException('未解析到有效题目');
    for (const it of items) {
      await this.questions.save(this.questions.create({ bankId, type: it.type, content: it.content, optionsJson: it.options ? JSON.stringify(it.options) : null, answer: String(it.answer ?? ''), analysis: it.analysis || '', difficulty: Number(it.difficulty || 3), tags: JSON.stringify(it.tags || []), source: it.source || 'import' }));
    }
    bank.questionCount = await this.questions.countBy({ bankId });
    await this.banks.save(bank);
    return { ok: true, imported: items.length };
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
  @Post(':id/import') importQ(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.svc.importQuestions(id, u.id, u.role, b); }
  @Patch('questions/:qid') updateQ(@CurrentUser() u: any, @Param('qid', ParseIntPipe) qid: number, @Body() b: any) { return this.svc.updateQuestion(qid, u.id, u.role, b); }
  @Delete('questions/:qid') removeQ(@CurrentUser() u: any, @Param('qid', ParseIntPipe) qid: number) { return this.svc.removeQuestion(qid, u.id, u.role); }
}

@Module({
  imports: [TypeOrmModule.forFeature([QuestionBank, Question, QuestionStat])],
  controllers: [BanksController],
  providers: [BanksService],
})
export class BanksModule {}
