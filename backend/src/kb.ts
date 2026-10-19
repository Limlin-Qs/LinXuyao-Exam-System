import { Module, Controller, Get, Post, Delete, Body, Param, UploadedFile, Injectable, UseGuards, UseInterceptors, NotFoundException, BadRequestException, ForbiddenException, ParseIntPipe } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import pdfParse from 'pdf-parse';
import * as mammoth from 'mammoth';
import { KbDocument, KbChunk, KbVector } from './entities';
import { JwtAuthGuard, CurrentUser } from './common';

const CHUNK_SIZE = 500; // 字符
const OVERLAP = 50;

function chunkText(text: string): string[] {
  const blocks = text.split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  const chunks: string[] = [];
  let cur = '';
  for (const b of blocks) {
    if ((cur + '\n' + b).length > CHUNK_SIZE && cur) { chunks.push(cur); cur = b; }
    else cur = cur ? cur + '\n' + b : b;
    while (cur.length > CHUNK_SIZE) { chunks.push(cur.slice(0, CHUNK_SIZE)); cur = cur.slice(CHUNK_SIZE - OVERLAP); }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

@Injectable()
export class KbService {
  constructor(
    @InjectRepository(KbDocument) private docs: Repository<KbDocument>,
    @InjectRepository(KbChunk) private chunks: Repository<KbChunk>,
    @InjectRepository(KbVector) private vectors: Repository<KbVector>,
  ) {}

  async upload(userId: number, file: any) {
    if (!file) throw new BadRequestException('请上传文件');
    const name = file.originalname || '未命名.txt';
    const ext = name.split('.').pop()?.toLowerCase() || 'txt';
    const supported = ['txt', 'md', 'csv', 'json', 'pdf', 'docx'];
    let content = '';
    if (ext === 'pdf') {
      try { content = (await pdfParse(file.buffer)).text; } catch { throw new BadRequestException('PDF 解析失败：文件可能已损坏，或为扫描/图片型 PDF（暂不支持 OCR）'); }
    } else if (ext === 'docx') {
      try { content = (await mammoth.extractRawText({ buffer: file.buffer })).value; } catch { throw new BadRequestException('DOCX 解析失败：文件可能已损坏或不是有效的 .docx（旧版 .doc 请先另存为 .docx）'); }
    } else if (['txt', 'md', 'csv', 'json'].includes(ext)) {
      content = file.buffer.toString('utf8');
    } else {
      throw new BadRequestException(`暂不支持 ${ext} 格式；当前支持 ${supported.join('/')}`);
    }
    if (!content.trim()) throw new BadRequestException('文件内容为空（扫描/图片型 PDF 无法提取文字，暂不支持 OCR）');
    const doc = await this.docs.save(this.docs.create({ title: name, docType: ext, size: file.size, content, status: 'uploaded', createdBy: userId }));
    return doc;
  }

  async list(userId: number) {
    const docs = await this.docs.createQueryBuilder('d').where('d.createdBy = :uid', { uid: userId }).orderBy('d.id', 'DESC').getMany();
    const rows = await Promise.all(docs.map(async d => ({ ...d, chunkCount: await this.chunks.countBy({ documentId: d.id }) })));
    return rows;
  }

  async process(id: number, userId: number) {
    const doc = await this.docs.findOneBy({ id });
    if (!doc) throw new NotFoundException('文档不存在');
    if (doc.createdBy !== userId) throw new ForbiddenException('无权操作此文档');
    if (!doc.content) throw new BadRequestException('文档无文本内容，无法处理');
    const oldChunks = await this.chunks.find({ where: { documentId: id } });
    if (oldChunks.length) await this.vectors.delete({ chunkId: In(oldChunks.map(c => c.id)) });
    await this.chunks.delete({ documentId: id });
    const parts = chunkText(doc.content);
    let embedded = 0;
    for (let i = 0; i < parts.length; i++) {
      const ch = await this.chunks.save(this.chunks.create({ documentId: id, seq: i, content: parts[i], tokenCount: Math.ceil(parts[i].length / 2), embedded: 0 }));
      // 远期：接入 Embedding 服务（OpenAI / 本地 bge 模型 / 云向量库）后在此填充向量
      // const vec = await embedding(ch.content);
      // await this.vectors.save(this.vectors.create({ chunkId: ch.id, model: '...', vectorJson: JSON.stringify(vec) }));
      // ch.embedded = 1;
    }
    doc.status = 'chunked';
    await this.docs.save(doc);
    return { ok: true, chunks: parts.length, embedded };
  }

  async remove(id: number, userId: number) {
    const doc = await this.docs.findOneBy({ id });
    if (!doc) throw new NotFoundException('文档不存在');
    if (doc.createdBy !== userId) throw new ForbiddenException('无权删除此文档');
    await this.chunks.delete({ documentId: id });
    await this.docs.delete({ id });
    return { ok: true };
  }

  /** 检索：先关键词打分（BM25 简化），向量检索留作嵌入服务接入后的升级路径 */
  async search(userId: number, body: { query: string; topK?: number }) {
    const q = (body.query || '').trim();
    if (!q) throw new BadRequestException('请输入检索内容');
    const topK = Math.min(Number(body.topK || 5), 20);
    const docs = await this.docs.find({ where: { createdBy: userId } });
    const docMap = new Map(docs.map(d => [d.id, d]));
    let chunks: KbChunk[] = [];
    if (docs.length) chunks = await this.chunks.find({ where: { documentId: In(docs.map(d => d.id)) } });
    const tokens = q.toLowerCase().split(/[\s，。！？、,.!?;；:："'（）()【】\[\]《》]+/).filter(t => t.length >= 2);
    const scored = chunks.map(c => {
      const low = c.content.toLowerCase();
      let s = 0;
      for (const t of tokens) { const idx = low.indexOf(t); if (idx >= 0) s += (1 + t.length * 0.3) * (idx === 0 ? 1.5 : 1); }
      if (tokens.length && q.length >= 6) s += low.includes(q.toLowerCase()) ? 3 : 0;
      return { chunk: c, score: s };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, topK);
    return { topK, items: scored.map(x => ({ chunkId: x.chunk.id, content: x.chunk.content, score: Math.round(x.score * 100) / 100, document: docMap.get(x.chunk.documentId)?.title || '' })) };
  }
}

@UseGuards(JwtAuthGuard)
@Controller('kb')
export class KbController {
  constructor(private svc: KbService) {}
  @Post('documents')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024 } }))
  upload(@CurrentUser() u: any, @UploadedFile() file: any) { return this.svc.upload(u.id, file); }

  @Get('documents') list(@CurrentUser() u: any) { return this.svc.list(u.id); }
  @Post('documents/:id/process') process(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.process(id, u.id); }
  @Delete('documents/:id') remove(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.remove(id, u.id); }
  @Post('search') search(@CurrentUser() u: any, @Body() b: any) { return this.svc.search(u.id, b); }
}

@Module({
  imports: [TypeOrmModule.forFeature([KbDocument, KbChunk, KbVector])],
  controllers: [KbController],
  providers: [KbService],
})
export class KbModule {}
