import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { entities, User, QuestionBank, Question, QuestionStat, WrongQuestion, ScanJob, ScanJobItem } from './entities';
import {
  ScanService, normalizeOcrText, splitByQuestionNo, parseScanQuestions, parseScanAnalyses,
  matchAnalyses, mapRedMarksToQuestionNos, detectPageKind, inferScanType,
} from './scan';
import { REAL_EXAM_SOURCE } from './common';

/* ---------- 纯函数固定样例（结构化解析算法） ---------- */

const OCR_SAMPLE = `1、以下哪项属于进程调度算法？
A. 先来先服务
B. 时间片轮转
C. 最短作业优先
D. 以上都是
答案: D
解析: 以上三种均为常见进程调度算法。

2．判断：虚拟内存允许程序使用的内存空间大于物理内存。
答案: 正确
解析: 虚拟内存通过页面置换实现逻辑上更大的地址空间。`;

describe('扫描结构化解析（固定样例）- scan parse', () => {
  test('normalizeOcrText：全角数字/标点归一化', () => {
    expect(normalizeOcrText('１２３、ＡＢ：（ｘ）')).toBe('123,AB:(x)');
    expect(normalizeOcrText('1．答案．')).toBe('1.答案.');
  });

  test('splitByQuestionNo：1、/ 2．/ 3) 等题号格式切段', () => {
    const segs = splitByQuestionNo('1、第一题\n2.第二题\n3)第三题');
    expect(segs.map(s => s.questionNo)).toEqual(['1', '2', '3']);
    expect(segs[0].body).toContain('第一题');
    expect(segs[2].body).toContain('第三题');
  });

  test('parseScanQuestions 固定样例：题干/选项/答案/解析与题型推断', () => {
    const drafts = parseScanQuestions(OCR_SAMPLE, 1, 90);
    expect(drafts.length).toBe(2);

    const d1 = drafts[0];
    expect(d1.questionNo).toBe('1');
    expect(d1.type).toBe('single');
    expect(d1.content).toContain('进程调度算法');
    expect(d1.options!.map(o => o.key)).toEqual(['A', 'B', 'C', 'D']);
    expect(d1.answer).toBe('D');
    expect(d1.analysis).toContain('进程调度算法');
    expect(d1.confidence).toBe(90);

    const d2 = drafts[1];
    expect(d2.type).toBe('judge');
    expect(d2.answer).toBe('正确');
    expect(d2.options).toBeNull();
  });

  test('题型推断固定样例：多选/填空/简答', () => {
    expect(inferScanType('题干', [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }], 'AB')).toBe('multiple');
    expect(inferScanType('题干', [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }], 'A')).toBe('single');
    expect(inferScanType('题干', null, '第一空|第二空')).toBe('fill');
    expect(inferScanType('题干', null, '论述内容')).toBe('essay');
    expect(inferScanType('题干', null, '错误')).toBe('judge');
  });

  test('短题干降置信度（低置信度保留标记而非静默丢弃）', () => {
    const drafts = parseScanQuestions('1、短题\n答案: A', 1, 80);
    expect(drafts.length).toBe(1);
    expect(drafts[0].confidence).toBe(55); // 80 - 25
  });

  test('matchAnalyses：按题号回填解析；对不上的进待人工确认列表', () => {
    const drafts = parseScanQuestions(OCR_SAMPLE, 1, 90);
    const segs = parseScanAnalyses('1、【解析】补充解析内容。\n9、【解析】题号不存在的解析。', 2);
    const { drafts: filled, unmatched } = matchAnalyses(drafts, segs);
    expect(filled[0].analysis).toContain('补充解析内容');
    expect(unmatched.length).toBe(1);
    expect(unmatched[0].questionNo).toBe('9');
  });

  test('红笔圈题号映射：圈中数字 → 错题标记；划线/圈外不映射', () => {
    const words = [
      { pageNo: 1, text: '3', x: 100, y: 100, w: 10, h: 10 },   // 圈内
      { pageNo: 1, text: '7', x: 500, y: 500, w: 10, h: 10 },   // 圈外
      { pageNo: 1, text: '12', x: 102, y: 102, w: 12, h: 10 },  // 圈内多位数字
    ];
    const regions = [
      { pageNo: 1, x: 80, y: 80, w: 60, h: 60, ring: true },
      { pageNo: 1, x: 480, y: 480, w: 60, h: 60, ring: false }, // 红笔划线（非圈）不映射
    ];
    expect(mapRedMarksToQuestionNos(regions, words)).toEqual([3, 12]);
    expect(mapRedMarksToQuestionNos([], words)).toEqual([]);
    expect(mapRedMarksToQuestionNos(regions, [])).toEqual([]);
  });

  test('detectPageKind：答案/解析标记密集 → 解析页，题干页/单题页 → 题目页', () => {
    expect(detectPageKind(OCR_SAMPLE)).toBe('analysis');          // 2 答案 + 2 解析标记
    expect(detectPageKind('1、题干一\n2、题干二\n3、题干三')).toBe('questions');
    expect(detectPageKind('1、题干\n答案: A\n解析: 推导过程。')).toBe('questions'); // 单题内嵌答案解析不算解析页
  });
});

/* ---------- 服务闭环：任务 → 识别 → 预览校对 → 人工确认入库 ---------- */

describe('扫描入库闭环 - scan service', () => {
  let svc: ScanService;
  let ds: DataSource;
  let ownerId: number;
  let otherId: number;
  let bankId: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({ type: 'better-sqlite3', database: ':memory:', entities, synchronize: true }),
        TypeOrmModule.forFeature([ScanJob, ScanJobItem, Question, QuestionBank, WrongQuestion, QuestionStat]),
      ],
      providers: [ScanService],
    }).compile();
    svc = moduleRef.get(ScanService);
    ds = moduleRef.get(DataSource);

    const users = ds.getRepository(User);
    ownerId = (await users.save(users.create({ username: 'owner', password: 'x' }))).id;
    otherId = (await users.save(users.create({ username: 'other', password: 'x' }))).id;
    const bank = await ds.getRepository(QuestionBank).save(ds.getRepository(QuestionBank).create({ ownerId, name: '扫描入库库' }));
    bankId = bank.id;
  });

  test('创建任务：仅题库所有者/管理员可建', async () => {
    await expect(svc.createJob(otherId, 'user', { bankId })).rejects.toThrow('无权操作此题库');
    await expect(svc.createJob(ownerId, 'user', { bankId: 99999 })).rejects.toThrow('题库不存在');
    const job = await svc.createJob(ownerId, 'user', { bankId, fileName: '2026真题.pdf' });
    expect(job.status).toBe('pending');
  });

  test('识别结果只进预览条目：低置信/空题干保留，解析未匹配待人工确认', async () => {
    const job = await svc.createJob(ownerId, 'user', { bankId, fileName: 'scan.pdf' });
    const res = await svc.submitPages(job.id, ownerId, 'user', {
      totalPages: 3,
      pages: [
        {
          pageNo: 1, text: OCR_SAMPLE, confidence: 88, colorMode: 'color', kind: 'questions',
          words: [{ pageNo: 1, text: '1', x: 10, y: 10, w: 10, h: 10 }],
          redRegions: [{ pageNo: 1, x: 5, y: 5, w: 30, h: 30, ring: true }], // 红笔圈第 1 题
        },
        {
          // 灰度解析页：题号对不上 → 待人工确认
          pageNo: 2, text: '3、【解析】对不上的解析段。', confidence: 60, colorMode: 'grayscale', kind: 'analysis',
        },
        {
          // 题目页：4 题空题干（识别失败）、5 题正常
          pageNo: 3, text: '4、答案: B\n5、这是一道足够长的正常题干内容\n答案: A', confidence: 40, colorMode: 'color', kind: 'questions',
        },
      ],
    });

    // 灰度扫描件：给出「请用彩色扫描」提示
    expect(res.job.warning).toContain('请用彩色扫描');
    expect(res.job.status).toBe('processing');

    const qItems = res.items.filter(i => i.kind === 'question');
    expect(qItems.map(i => i.questionNo).sort()).toEqual(['1', '2', '4', '5']);
    // 红笔圈中题号 → 自动错题标记
    expect(qItems.find(i => i.questionNo === '1')!.wrongMark).toBe(1);
    expect(qItems.find(i => i.questionNo === '2')!.wrongMark).toBe(0);
    // 识别失败（空题干）保留展示，不静默丢弃
    expect(qItems.find(i => i.questionNo === '4')!.status).toBe('failed');
    expect(qItems.find(i => i.questionNo === '4')!.content).toBe('');
    expect(qItems.find(i => i.questionNo === '5')!.status).toBe('pending');
    // 解析页题号对不上 → 待人工确认
    const aItems = res.items.filter(i => i.kind === 'analysis');
    expect(aItems.length).toBe(1);
    expect(aItems[0].status).toBe('manual');
    expect(aItems[0].questionNo).toBe('3');

    // 重新提交覆盖旧条目（不重复堆积）
    const again = await svc.submitPages(job.id, ownerId, 'user', { pages: [{ pageNo: 1, text: OCR_SAMPLE, kind: 'questions' }] });
    expect(again.items.filter(i => i.kind === 'question').length).toBe(2);
  });

  test('预览校对：人工修正题干/答案/勾选错题/改判状态', async () => {
    const job = await svc.createJob(ownerId, 'user', { bankId });
    const { items } = await svc.submitPages(job.id, ownerId, 'user', { pages: [{ pageNo: 1, text: OCR_SAMPLE, kind: 'questions', confidence: 70 }] });
    const target = items.find(i => i.questionNo === '2')!;
    await svc.updateItem(job.id, target.id, ownerId, 'user', {
      content: '人工校对后的判断题干', answer: '错误', wrongMark: true,
    });
    const after = (await svc.jobDetail(job.id)).items.find(i => i.id === target.id)!;
    expect(after.content).toBe('人工校对后的判断题干');
    expect(after.answer).toBe('错误');
    expect(after.wrongMark).toBe(1);
  });

  test('确认闸门：未经人工确认（confirm=false）拒绝入库', async () => {
    const job = await svc.createJob(ownerId, 'user', { bankId });
    await svc.submitPages(job.id, ownerId, 'user', { pages: [{ pageNo: 1, text: OCR_SAMPLE, kind: 'questions' }] });
    await expect(svc.commit(job.id, ownerId, 'user', { confirm: false } as any)).rejects.toThrow('人工');
    expect(await ds.getRepository(Question).countBy({ bankId })).toBe(0); // 未写题目表
  });

  test('确认入库：真题待核实 + 红笔圈错题入错题本 + 解析按题号挂接 + 未匹配留人工', async () => {
    const job = await svc.createJob(ownerId, 'user', { bankId, fileName: 'real.pdf' });
    const submitted = await svc.submitPages(job.id, ownerId, 'user', {
      pages: [
        {
          pageNo: 1, text: OCR_SAMPLE, kind: 'questions', confidence: 92,
          words: [{ pageNo: 1, text: '1', x: 10, y: 10, w: 10, h: 10 }],
          redRegions: [{ pageNo: 1, x: 5, y: 5, w: 30, h: 30, ring: true }],
        },
        { pageNo: 2, text: '2、【解析】判断题解析。', kind: 'analysis' },
        { pageNo: 3, text: '9、【解析】孤儿解析。', kind: 'analysis' },
      ],
    });
    // 校对：把题 2 的解析人工挂到题 1（模拟解析归属人工指定）
    const aOrphan = submitted.items.find(i => i.kind === 'analysis' && i.questionNo === '9')!;
    const q1 = submitted.items.find(i => i.kind === 'question' && i.questionNo === '1')!;
    await svc.updateItem(job.id, aOrphan.id, ownerId, 'user', { linkedItemId: q1.id });

    const r = await svc.commit(job.id, ownerId, 'user', { confirm: true });
    expect(r.imported).toBe(2);
    expect(r.wrongMarked).toBe(1);
    expect(r.pendingAnalyses).toBe(0);

    const qs = await ds.getRepository(Question).findBy({ bankId });
    expect(qs.length).toBe(2);
    for (const q of qs) {
      expect(q.source).toBe(REAL_EXAM_SOURCE);
      expect(q.aiGenerated).toBe(0);
      expect(q.verifiedAt).toBeNull();      // 走快审真题流程
      expect(q.createdBy).toBe(ownerId);
    }
    // 红笔圈中的题 1 进错题本
    const wrong = await ds.getRepository(WrongQuestion).findBy({ userId: ownerId });
    expect(wrong.length).toBe(1);
    expect(wrong[0].questionId).toBe(qs.find(q => q.content.includes('进程调度算法'))!.id);
    // 解析挂接：题号命中（题2 → 判断题解析）与人工指定（题1 ← 孤儿解析）
    const judge = qs.find(q => q.type === 'judge')!;
    expect(judge.analysis).toContain('判断题解析');
    const single = qs.find(q => q.content.includes('进程调度算法'))!;
    expect(single.analysis).toContain('孤儿解析');

    // 任务收尾：done + 计数 + 题库题量
    const detail = await svc.jobDetail(job.id);
    expect(detail.job.status).toBe('done');
    expect(detail.job.importedCount).toBe(2);
    expect((await ds.getRepository(QuestionBank).findOneBy({ id: bankId }))!.questionCount).toBe(2);

    // 重复入库拒绝（幂等闸门）
    await expect(svc.commit(job.id, ownerId, 'user', { confirm: true })).rejects.toThrow('已入库');
  });

  test('无可入库条目时拒绝且不写半成品；他人越权 → 任务不可见', async () => {
    const job = await svc.createJob(ownerId, 'user', { bankId });
    await svc.submitPages(job.id, ownerId, 'user', { pages: [{ pageNo: 1, text: '什么都没有', kind: 'questions' }] });
    const before = await ds.getRepository(Question).countBy({ bankId });
    await expect(svc.commit(job.id, ownerId, 'user', { confirm: true })).rejects.toThrow('没有可入库的题目条目');
    expect(await ds.getRepository(Question).countBy({ bankId })).toBe(before);

    await expect(svc.detail(job.id, otherId, 'user')).rejects.toThrow('扫描任务不存在');
    await expect(svc.commit(job.id, otherId, 'user', { confirm: true })).rejects.toThrow('扫描任务不存在');
    await expect(svc.removeJob(job.id, otherId, 'user')).rejects.toThrow('扫描任务不存在');
    await svc.removeJob(job.id, ownerId, 'user');
    await expect(svc.detail(job.id, ownerId, 'user')).rejects.toThrow('扫描任务不存在');
  });
});
