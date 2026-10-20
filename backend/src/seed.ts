import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import * as bcrypt from 'bcryptjs';
import { entities, User, QuestionBank, Question, Exam, ExamPaper, AiConfig, CaseQuestion } from './entities';

const DB = process.env.DB_FILE || 'data/exam.sqlite';
mkdirSync(dirname(DB), { recursive: true });

const ds = new DataSource({ type: 'better-sqlite3' as const, database: DB, entities, synchronize: true });

const sample = [
  { type: 'single', content: '在 TCP/IP 协议族中，负责将 IP 地址转换为 MAC 地址的协议是？', options: [{ key: 'A', text: 'ARP' }, { key: 'B', text: 'RARP' }, { key: 'C', text: 'DNS' }, { key: 'D', text: 'ICMP' }], answer: 'A', analysis: 'ARP（地址解析协议）根据 IP 地址获取 MAC 地址；RARP 反之；DNS 解析域名；ICMP 用于差错报告。', tags: ['计算机网络', 'ARP'] },
  { type: 'single', content: '软件设计中，模块划分应遵循的原则是？', options: [{ key: 'A', text: '高内聚、低耦合' }, { key: 'B', text: '低内聚、高耦合' }, { key: 'C', text: '高内聚、高耦合' }, { key: 'D', text: '低内聚、低耦合' }], answer: 'A', analysis: '高内聚低耦合减少模块间影响，便于维护与复用，是模块化设计的核心原则。', tags: ['软件工程', '模块化'] },
  { type: 'single', content: '下列排序算法中，平均时间复杂度为 O(n log n) 的是？', options: [{ key: 'A', text: '冒泡排序' }, { key: 'B', text: '插入排序' }, { key: 'C', text: '快速排序' }, { key: 'D', text: '选择排序' }], answer: 'C', analysis: '快速排序平均 O(n log n)，最坏 O(n²)；冒泡、插入、选择平均均为 O(n²)。', tags: ['数据结构', '排序'] },
  { type: 'single', content: 'HTTP 状态码 404 表示？', options: [{ key: 'A', text: '服务器内部错误' }, { key: 'B', text: '未找到资源' }, { key: 'C', text: '请求成功' }, { key: 'D', text: '未授权访问' }], answer: 'B', analysis: '404 Not Found 表示服务器找不到请求的资源；500 内部错误；200 成功；401 未授权。', tags: ['计算机网络', 'HTTP'] },
  { type: 'multiple', content: '以下属于面向对象三大特性的有？', options: [{ key: 'A', text: '封装' }, { key: 'B', text: '继承' }, { key: 'C', text: '多态' }, { key: 'D', text: '递归' }], answer: 'A,B,C', analysis: '面向对象三大特性：封装、继承、多态；递归是算法概念。', tags: ['面向对象'] },
  { type: 'multiple', content: '下列属于数据库事务 ACID 特性的有？', options: [{ key: 'A', text: '原子性' }, { key: 'B', text: '一致性' }, { key: 'C', text: '隔离性' }, { key: 'D', text: '持久性' }], answer: 'A,B,C,D', analysis: 'ACID：原子性、一致性、隔离性、持久性。', tags: ['数据库', '事务'] },
  { type: 'multiple', content: '以下哪些是常见的 HTTP 请求方法？', options: [{ key: 'A', text: 'GET' }, { key: 'B', text: 'POST' }, { key: 'C', text: 'PUT' }, { key: 'D', text: 'DELETE' }], answer: 'A,B,C,D', analysis: 'HTTP 常见方法还包括 PATCH、OPTIONS、HEAD 等。', tags: ['HTTP'] },
  { type: 'judge', content: '二叉搜索树的中序遍历结果是递增序列。', options: [], answer: '正确', analysis: '二叉搜索树左子树<根<右子树，中序遍历（左根右）即为递增序列。', tags: ['数据结构', '树'] },
  { type: 'judge', content: '死锁产生的四个必要条件包括互斥、占有且等待、不可剥夺、循环等待。', options: [], answer: '正确', analysis: '四条件缺一不可，破坏任一条件即可预防死锁。', tags: ['操作系统', '死锁'] },
  { type: 'judge', content: 'RESTful API 中 GET 请求可以安全地修改服务器资源状态。', options: [], answer: '错误', analysis: 'GET 应为安全且幂等，不应修改资源状态；修改应使用 POST/PUT/PATCH。', tags: ['REST', 'HTTP'] },
  { type: 'fill', content: 'SQL 中用于去重查询的关键字是 ____。', options: [], answer: 'DISTINCT', analysis: 'SELECT DISTINCT 返回唯一不同的值。', tags: ['数据库', 'SQL'] },
  { type: 'fill', content: '栈的特点是 ____，队列的特点是 ____。', options: [], answer: '先进后出|先进先出', analysis: '栈 LIFO，队列 FIFO。', tags: ['数据结构'] },
  { type: 'essay', content: '简述三次握手建立 TCP 连接的过程。', options: [], answer: '第一次：客户端发送 SYN；第二次：服务端回复 SYN+ACK；第三次：客户端发送 ACK。要点：确认双方收发能力、防止历史连接复用。', analysis: '从 SYN 起始、SYN+ACK 应答、ACK 确认三步骤作答，并说明防失效连接的作用。', tags: ['计算机网络', 'TCP'] },
  { type: 'single', content: '以下哪种数据结构最适合实现"后进先出"的存取？', options: [{ key: 'A', text: '队列' }, { key: 'B', text: '栈' }, { key: 'C', text: '哈希表' }, { key: 'D', text: '二叉树' }], answer: 'B', analysis: '栈天然支持后进先出（LIFO）。', tags: ['数据结构', '栈'] },
  { type: 'single', content: '数据库范式设计中，消除部分函数依赖达到的是哪一范式？', options: [{ key: 'A', text: '1NF' }, { key: 'B', text: '2NF' }, { key: 'C', text: '3NF' }, { key: 'D', text: 'BCNF' }], answer: 'B', analysis: '2NF 消除非主属性对码的部分函数依赖；3NF 消除传递依赖。', tags: ['数据库', '范式'] },
  { type: 'single', content: '在 UML 中，表示对象之间消息交互顺序的图是？', options: [{ key: 'A', text: '类图' }, { key: 'B', text: '用例图' }, { key: 'C', text: '时序图' }, { key: 'D', text: '部署图' }], answer: 'C', analysis: '时序图（Sequence Diagram）描述对象间消息的时间顺序。', tags: ['软件工程', 'UML'] },
  { type: 'judge', content: 'HTTPS 是 HTTP 与 SSL/TLS 的结合，可提供加密传输。', options: [], answer: '正确', analysis: 'HTTPS = HTTP over TLS，提供机密性与完整性。', tags: ['网络安全', 'HTTPS'] },
  { type: 'fill', content: '时间复杂度为 O(n²) 的稳定排序算法是 ____。', options: [], answer: '冒泡排序', analysis: '冒泡排序稳定且平均 O(n²)。', tags: ['数据结构', '排序'] },
  { type: 'essay', content: '什么是索引？为什么索引能加快查询但会降低写入性能？', options: [], answer: '索引是一种帮助数据库快速定位数据的数据结构（如 B+ 树）。加快查询：减少扫描数据量；降低写入：插入/更新需同步维护索引。', analysis: '结合 B+ 树结构特点与写放大说明。', tags: ['数据库', '索引'] },
];

/** 加载 backend/.env（手工解析，不引入新依赖） */
function loadLocalEnv(): void {
  try {
    const envPath = require('path').join(__dirname, '..', '.env');
    for (const line of require('fs').readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
    }
  } catch { /* 没有 .env 就用当前环境变量 */ }
}

/** 种子密码：优先 INIT_*_PASSWORD 环境变量；未设置时为新安装生成随机密码并一次性提示。
 *  系统永远没有"默认密码"——admin123 这类固定值已彻底移除。 */
function seedPassword(envName: string, label: string): string {
  const fromEnv = (process.env[envName] || '').trim();
  if (fromEnv) return fromEnv;
  const random: string = require('crypto').randomBytes(18).toString('base64url');
  console.warn(`[seed] 未设置 ${envName}，已为 ${label} 生成随机密码（仅显示这一次，请存入密码管理器）: ${random}`);
  return random;
}

async function main() {
  loadLocalEnv();
  await ds.initialize();
  // 管理员/演示用户：密码来自 INIT_ADMIN_PASSWORD / INIT_DEMO_PASSWORD（backend/.env）
  let admin = await ds.getRepository(User).findOneBy({ username: 'admin' });
  const hasEnv = !!(process.env.INIT_ADMIN_PASSWORD || process.env.INIT_DEMO_PASSWORD);
  if (!admin) {
    const adminPw = seedPassword('INIT_ADMIN_PASSWORD', 'admin');
    const demoPw = seedPassword('INIT_DEMO_PASSWORD', 'demo');
    admin = await ds.getRepository(User).save({ username: 'admin', password: bcrypt.hashSync(adminPw, 10), nickname: '管理员', role: 'admin' });
    await ds.getRepository(User).save({ username: 'demo', password: bcrypt.hashSync(demoPw, 10), nickname: '演示用户', role: 'user' });
    console.log('已创建账号: admin / demo（密码=INIT_*_PASSWORD；未设置时见上方随机生成提示）');
  } else if (hasEnv) {
    // 轮换：显式设置环境变量时，同步更新存量账号密码（默认密码不复活）
    const adminPw = seedPassword('INIT_ADMIN_PASSWORD', 'admin');
    const demoPw = seedPassword('INIT_DEMO_PASSWORD', 'demo');
    admin.password = bcrypt.hashSync(adminPw, 10);
    await ds.getRepository(User).save(admin);
    const demo = await ds.getRepository(User).findOneBy({ username: 'demo' });
    if (demo) {
      demo.password = bcrypt.hashSync(demoPw, 10);
      await ds.getRepository(User).save(demo);
    }
    console.log('已按 INIT_*_PASSWORD 轮换 admin / demo 密码');
  }
  // 示例题库
  let bank = await ds.getRepository(QuestionBank).findOneBy({ name: '软件设计师-考点演练' });
  if (!bank) {
    bank = await ds.getRepository(QuestionBank).save({ name: '软件设计师-考点演练', subject: '软件设计师', description: '涵盖计算机网络、数据结构、数据库、软件工程等高频考点，用于演示刷题/考试/错题复习全流程。', visibility: 'shared', ownerId: admin.id, tags: JSON.stringify(['软考', '计算机基础']) });
    const qRepo = ds.getRepository(Question);
    for (const q of sample) await qRepo.save({ bankId: bank.id, type: q.type, content: q.content, optionsJson: q.options && q.options.length ? JSON.stringify(q.options) : null, answer: q.answer, analysis: q.analysis, tags: JSON.stringify(q.tags), difficulty: 3, source: 'import' });
    bank.questionCount = sample.length;
    await ds.getRepository(QuestionBank).save(bank);
    console.log(`已导入示例题库《${bank.name}》，共 ${sample.length} 题`);
  }
  // 默认 AI 配置
  const cfg = await ds.getRepository(AiConfig).findOneBy({ isDefault: 1 });
  if (!cfg) await ds.getRepository(AiConfig).save({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com', apiKey: '', model: 'deepseek-chat', enabled: 1, isDefault: 1 });
  // 示例考试
  const exam = await ds.getRepository(Exam).findOneBy({ name: '软考模拟（示例）' });
  if (!exam) {
    const e = await ds.getRepository(Exam).save({ name: '软考模拟（示例）', bankId: bank.id, creatorId: admin.id, totalScore: 100, passScore: 60, durationMinutes: 30, configJson: JSON.stringify({ single: { count: 6, score: 10 }, multiple: { count: 2, score: 10 }, judge: { count: 4, score: 5 } }), status: 'published' });
    const questions = await ds.getRepository(Question).findBy({ bankId: bank.id });
    const pick = (type: string, n: number) => questions.filter(q => q.type === type).slice(0, n);
    let sort = 0;
    const paper: Partial<ExamPaper>[] = [];
    pick('single', 6).forEach(q => paper.push({ examId: e.id, questionId: q.id, score: 10, sortOrder: sort++ }));
    pick('multiple', 2).forEach(q => paper.push({ examId: e.id, questionId: q.id, score: 10, sortOrder: sort++ }));
    pick('judge', 4).forEach(q => paper.push({ examId: e.id, questionId: q.id, score: 5, sortOrder: sort++ }));
    await ds.getRepository(ExamPaper).save(paper as any[]);
    console.log(`已创建示例考试《${e.name}》`);
  }
  // 示例案例题
  const caseTitle = '电商平台架构演进案例分析';
  const existingCase = await ds.getRepository(CaseQuestion).findOneBy({ title: caseTitle });
  if (!existingCase) {
    await ds.getRepository(CaseQuestion).save({
      title: caseTitle,
      background: [
        '某电商公司成立于 2020 年，核心业务包括商品管理、订单交易、库存调度、支付结算和用户中心。',
        '系统最初采用单体架构（Java + Spring MVC + MySQL），所有功能集中在一个 WAR 包中部署。',
        '随着业务量增长（日订单从 1 万增长至 50 万），系统暴露出以下问题：',
        '1）部署耦合：任何模块修改都需要全量重新部署，一次小功能修复导致整个系统回滚，影响 5 万用户订单；',
        '2）扩展受限：实时库存查询计算密集，无法针对该模块单独扩容，只能整体升级服务器，资源利用率仅 30%；',
        '3）故障级联：数据接入模块内存泄漏导致整个进程崩溃，所有服务不可用，恢复耗时 4 小时。',
        '公司决定进行架构演进，并考虑引入服务网格（Service Mesh）技术。',
      ].join('\n'),
      subject: '案例分析',
      knowledgeDomain: '架构设计',
      subType: '架构风格',
      subQuestionsJson: JSON.stringify([
        {
          index: 1,
          question: '请说明该系统应采用什么架构风格进行演进？并从部署、扩展、故障隔离三个角度说明理由。',
          maxScore: 5,
          referencePoints: [
            '识别出微服务架构风格',
            '说明独立部署的优势（解决部署耦合）',
            '说明按需扩展的优势（解决扩展受限）',
            '说明故障隔离的优势（解决故障级联）',
            '提到权衡（运维复杂度增加、分布式事务挑战）',
          ],
        },
        {
          index: 2,
          question: '微服务架构在拆分和通信方面面临哪些挑战？请分别给出对应的解决方案。',
          maxScore: 8,
          referencePoints: [
            '按业务能力拆分服务边界（订单/库存/支付等）',
            '同步通信方案：HTTP/RPC（如 OpenFeign）',
            '异步通信方案：消息队列（如 Kafka/RocketMQ）',
            '数据一致性方案：Saga / TCC / 最终一致性',
            '故障隔离方案：熔断 + 限流 + 降级（如 Sentinel）',
          ],
        },
        {
          index: 3,
          question: '如果引入服务网格（如 Istio），请说明其核心作用、部署方式和主要治理能力。',
          maxScore: 7,
          referencePoints: [
            '说明 Sidecar 代理模式（边车与业务容器并排部署）',
            '流量治理能力（负载均衡、灰度发布、流量镜像）',
            '可观测性能力（链路追踪、指标采集、日志）',
            '安全通信能力（mTLS 双向认证）',
            '零侵入/业务代码无感知',
          ],
        },
      ]),
      totalTimeMinutes: 45,
      difficulty: 3,
      tags: JSON.stringify(['微服务', '服务网格', '架构演进', 'Istio']),
      source: 'manual',
      aiGenerated: 0,
      ownerId: admin.id,
    });
    console.log('已创建示例案例题《电商平台架构演进案例分析》');
  }
  console.log('种子数据完成 ✅');
  await ds.destroy();
}

main().catch(e => { console.error(e); process.exit(1); });
