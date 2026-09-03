import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { readFileSync } from 'fs';
import { join } from 'path';
import { entities, User, KbDocument, KbChunk, KbVector } from './entities';
import { KbService } from './kb';

/** 知识库 PDF/DOCX 解析：提取、分块、检索、坏文件与私有隔离 */
describe('知识库文档解析 - kb', () => {
  let svc: KbService;
  let ds: DataSource;
  let uid: number;
  let otherId: number;

  const fx = (name: string) => {
    const buffer = readFileSync(join(__dirname, '..', 'test-fixtures', name));
    return { buffer, originalname: name, size: buffer.length };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        TypeOrmModule.forFeature([KbDocument, KbChunk, KbVector]),
      ],
      providers: [KbService],
    }).compile();
    svc = moduleRef.get(KbService);
    ds = moduleRef.get(DataSource);
    const u = await ds.getRepository(User).save({ username: 'kb-owner', password: 'x', role: 'user' });
    const o = await ds.getRepository(User).save({ username: 'kb-other', password: 'x', role: 'user' });
    uid = u.id;
    otherId = o.id;
  });

  afterAll(async () => { await ds.destroy(); });

  test('PDF 上传提取文字并可分块检索', async () => {
    // fixture 来源：pdf-parse@1.1.1 自带测试样例（MIT），5 页学术论文
    const doc = await svc.upload(uid, fx('sample.pdf'));
    expect(doc.docType).toBe('pdf');
    expect(doc.content.length).toBeGreaterThan(1000);
    expect(doc.content).toContain('Turk J Med Sci');
    const r = await svc.process(doc.id, uid);
    expect(r.chunks).toBeGreaterThan(3);
    const s = await svc.search(uid, { query: 'nitric oxide' });
    expect(s.items.length).toBeGreaterThan(0);
    expect(s.items[0].content).toBeTruthy();
  });

  test('DOCX 上传提取文字并保留多段落', async () => {
    const doc = await svc.upload(uid, fx('sample-docx.docx'));
    expect(doc.docType).toBe('docx');
    expect(doc.content).toContain('system architect exam');
    expect(doc.content).toContain('microservices');
    const r = await svc.process(doc.id, uid);
    expect(r.chunks).toBeGreaterThanOrEqual(1);
  });

  test('损坏 PDF 与不支持格式被拒（不落库）', async () => {
    const before = await ds.getRepository(KbDocument).count();
    const corrupt = { buffer: Buffer.from('not a pdf at all'), originalname: 'broken.pdf', size: 15 };
    await expect(svc.upload(uid, corrupt)).rejects.toThrow('PDF 解析失败');
    const badExt = { buffer: Buffer.from('x'), originalname: 'old.doc', size: 1 };
    await expect(svc.upload(uid, badExt)).rejects.toThrow('暂不支持 doc 格式');
    expect(await ds.getRepository(KbDocument).count()).toBe(before);
  });

  test('空文本文件被拒', async () => {
    const empty = { buffer: Buffer.from('   \n  '), originalname: 'empty.txt', size: 5 };
    await expect(svc.upload(uid, empty)).rejects.toThrow('文件内容为空');
  });

  test('文档私有隔离：他人不可处理/删除/检索到', async () => {
    const doc = await svc.upload(uid, fx('sample-docx.docx'));
    await expect(svc.process(doc.id, otherId)).rejects.toThrow('无权操作此文档');
    await expect(svc.remove(doc.id, otherId)).rejects.toThrow('无权删除此文档');
    const s = await svc.search(otherId, { query: 'system architect exam' });
    expect(s.items.length).toBe(0); // 他人检索不到我的文档分块
    expect(await svc.remove(doc.id, uid)).toEqual({ ok: true });
    expect(await ds.getRepository(KbChunk).countBy({ documentId: doc.id })).toBe(0); // 删除级联清块
  });
});
