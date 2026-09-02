import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { entities, User, QuestionBank, Question, KbDocument, KbChunk } from './entities';

const DB = process.env.DB_FILE || 'data/exam.sqlite';
mkdirSync(dirname(DB), { recursive: true });
const ds = new DataSource({ type: 'better-sqlite3' as const, database: DB, entities, synchronize: true });

const META = `> 来源：飞书时间管理教练（AI 生成）
> 时间：2026-08-29～09-02
> 核实状态：待核实（未经《系统架构设计师教程》教材核对，使用前请确认）`;

/* ========== 8 篇架构风格知识笔记 ========== */
const notes: { title: string; knowledgeDomain: string; content: string }[] = [
  {
    title: '架构风格·微内核架构',
    knowledgeDomain: '架构设计/架构风格',
    content: `${META}

# 微内核架构

## 一句话定义
将系统核心功能拆分为独立内核和外围插件，插件支持热插拔扩展能力。

## 关键点
1. 核心内核仅保留调度、权限等最小集
2. 插件间完全解耦，仅通过内核通信
3. 升级插件无需重启主服务

## 易错点
- 不要和分层架构混淆：分层是层级解耦，微内核是外围能力的可替换
- 传统微内核插件是编译后的二进制；AI 时代微内核插件是自然语言描述（如 ZCode 的 skill）

## 答题话术
- 综合题：以下最适配微内核架构的场景？→ 需频繁定制扩展的平台
- 案例题：某系统需要灵活扩展功能，可采用微内核架构，核心=调度引擎，插件=各功能模块
- 论文金句："微内核架构在 AI 时代有了新形态——核心是大模型，插件是自然语言描述的功能模块，本质是能力的可插拔。"

## 与项目关联
ZCode / Claude Code 等AI编程工具的 skill 机制 = 微内核架构。核心=大模型+工具调用协议，插件=各种 skill（数据分析、文件操作、代码生成），通过 function call 标准协议通信。`,
  },
  {
    title: '架构风格·云原生',
    knowledgeDomain: '架构设计/架构风格',
    content: `${META}

# 云原生

## 一句话定义
一套构建和运行应用的方法论（跟部署在哪里无关）。云原生 ≠ 部署在云上。

## 4 大核心
1. 容器化（Docker）—— 环境一致性
2. 微服务 —— 业务解耦
3. 声明式 API（K8s YAML）—— 描述期望状态
4. 不可变基础设施 —— 改了就重建，不在原环境改

## 5 大好处
弹性伸缩、故障自愈、环境一致性、快速迭代、运维自动化（运维自动化是结果，弹性+自愈才是目标）

## 易错点
- "云原生 = 部署在云上"是错误理解。部署在 AWS/阿里云只是"上云"，不等于云原生
- 手动运维是反云原生

## 答题话术
- 综合："云原生核心价值不包括？→ 手动运维"
- 案例："系统采用云原生架构：Docker 容器化、Kubernetes 编排、Istio 服务网格、Prometheus 监控、Jenkins CI/CD"
- 论文金句："云原生 = 让系统自动应对变化"`,
  },
  {
    title: '架构风格·服务网格 Istio',
    knowledgeDomain: '架构设计/架构风格',
    content: `${META}

# 服务网格（Istio）

## 一句话定义
微服务架构下服务间通信的统一治理层，通过 Sidecar 模式实现业务逻辑与治理能力完全解耦。

## 关键点
1. Sidecar 边车：每个服务旁边挂一个代理，无侵入注入
2. 流量治理：负载均衡、灰度发布、流量镜像
3. 可观测性：链路追踪、指标采集
4. 安全通信：mTLS 双向认证
5. 零侵入：业务代码无感知

## 易错点
- 服务网格管的是通信治理，不是数据层治理（分库分表不属于 Istio）
- Istio 是云原生的一部分，不是全部

## 答题话术
- 综合："以下不属于 Istio 核心能力？→ 数据库分库分表"
- 案例："通过 Sidecar 模式将超时重试、限流熔断、链路追踪下沉到基础设施层，业务团队可专注业务逻辑"
- 论文金句："Istio = 让微服务不用管通信治理，专心做业务"`,
  },
  {
    title: '架构风格·K8s 声明式 API',
    knowledgeDomain: '架构设计/架构风格',
    content: `${META}

# K8s 声明式 API

## 一句话定义
用户写"想要什么"（期望状态），K8s 自己实现"怎么做"（协调实际状态与期望状态一致）。

## 命令式 vs 声明式
- 命令式：一步步指挥（先洗菜→切丝→热锅→倒油→翻炒→加盐→装盘）
- 声明式：只说想要什么（来一盘鱼香肉丝）

## YAML 示例
\`\`\`yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: my-web-app
spec:
  replicas: 3        # 我想要 3 个副本
  template:
    spec:
      containers:
      - image: nginx:1.21
        resources:
          limits:
            memory: "512Mi"
            cpu: "1"
\`\`\`
翻译：部署 web 应用，跑 3 个副本，用 nginx 镜像，每个容器最多用 1 核+512MB。

## 易错点
- 声明式 API ≠ RESTful API
- 声明式 ≠ K8s 专属（Terraform、Ansible 也是声明式）

## 答题话术
- 综合："K8s 核心特点是？→ 声明式"
- 案例："通过 YAML 描述期望状态，K8s 控制平面自动协调实际状态与期望状态一致，实现故障自愈和弹性伸缩"
- 论文金句："声明式 API 将运维人员从过程实现中解放出来，只需描述系统期望的终态"`,
  },
  {
    title: '架构风格·分层架构',
    knowledgeDomain: '架构设计/架构风格',
    content: `${META}

# 分层架构

## 一句话定义
系统分 N 层，每层只调下层，不跨层调用。

## 经典 3 层
表示层（用户看到）→ 业务层（业务逻辑）→ 数据层（数据库）

## 优势 vs 代价
- 优势：易理解、易测试、关注点分离
- 代价：跨层调用性能损耗、单体难扩展

## 适用 vs 不适用
- 适用：业务简单、团队小、迭代慢
- 不适用：高并发、复杂业务、快速迭代

## 易错点
- 分层是逻辑分层，不是物理部署
- C/S 和分层是不同维度，可以叠加（一个 B/S 系统内部也可以分层）

## 答题话术
- 综合："分层架构最大优势？→ 关注点分离、易维护"
- 案例："本系统采用分层架构：Vue 表示层 → NestJS 业务层 → TypeORM 数据层 → SQLite"

## 与项目关联
琳煦垚考试系统就是分层：Vue3（表示）→ NestJS（业务）→ TypeORM（数据访问）→ SQLite（存储）`,
  },
  {
    title: '架构风格·客户端-服务器 C/S',
    knowledgeDomain: '架构设计/架构风格',
    content: `${META}

# 客户端-服务器架构（C/S）

## 一句话定义
客户端发请求，服务器处理，网络是中间人。

## 经典模型
多个客户端 → 网络 → 服务器 → 数据库（多对一）

## C/S vs B/S
B/S 是 C/S 的子集——浏览器是个特殊"客户端"。B/S 部署简单、跨平台性好。

## 优势 vs 缺点
- 优势：集中管理数据、客户端轻量、升级服务端即可
- 缺点：服务器是单点、网络断了全瘫痪、高并发压力大

## 单点解决方案
集群（多台一起干）、主从（1 主多从）、分布式（数据分片）、CDN（静态资源放边缘）

## 易错点
- C/S 和分层是不同维度的划分，可以叠加
- 客户端不存数据（存数据不是 C/S 特征）

## 答题话术
- 综合："以下不是 C/S 特征？→ 客户端存数据"
- 案例："本系统采用 B/S 架构，浏览器为客户端，Nginx 负载均衡 + Redis 缓存 + MySQL 主从"
- 论文金句："C/S 架构是分布式系统的最基本形态"`,
  },
  {
    title: '架构风格·微服务架构',
    knowledgeDomain: '架构设计/架构风格',
    content: `${META}

# 微服务架构（Microservices）

## 一句话定义
按业务能力拆为多个独立部署的小服务，每个服务独立部署、独立数据库、松耦合。

## 经典模型
API 网关 → 多个独立服务（用户/订单/库存/支付）→ 各自独立数据库

## 5 大挑战 + 解决方案
1. 服务拆分 → 按业务能力拆（用户域/订单域/库存域）
2. 服务通信 → 同步 HTTP/RPC、异步消息队列
3. 服务治理 → 服务发现（Nacos）+ 配置中心
4. 数据一致性 → Saga / TCC / 最终一致
5. 故障隔离 → 熔断 + 限流 + 降级（Sentinel）

## 9 大设计原则（背 3 个）
单一职责、独立部署、失败设计（假设任何服务都会挂）、去中心化、轻量通信、数据独立、故障隔离、可观测、自动化

## 常用组件
服务注册(Eureka/Nacos)、API网关(Kong)、配置中心(Nacos/Apollo)、熔断限流(Sentinel)、链路追踪(SkyWalking)、消息队列(Kafka)

## 易错点
- 不是所有系统都适合微服务（小团队运维成本高）
- 微服务是 SOA 的轻量化、去中心化演化

## 答题话术
- 综合："微服务核心特征不包括？→ 强耦合"
- 案例："按业务能力拆分为 N 个微服务，Spring Cloud OpenFeign 同步调用，Kafka 异步解耦，Nacos 服务发现，Sentinel 熔断限流"
- 论文金句："没有最好的架构，只有最合适的架构。需根据业务特征、团队能力、运维成本综合权衡。"

## 与项目关联
量化系统的 5 个因子（动量/价值/质量/规模/波动）可拆为 5 个微服务，每个独立部署和扩容。`,
  },
  {
    title: '架构风格·总览与答题模板',
    knowledgeDomain: '架构设计/架构风格',
    content: `${META}

# 架构风格总览

## 已学 7 种
微内核、云原生、服务网格(Istio)、K8s声明式API、分层、C/S、微服务

## 待补 4 种
事件驱动、CQRS、SOA、Serverless

## 架构风格分类（3 梯队）
- 第一梯队（必掌握）：分层、C/S、微服务、事件驱动
- 第二梯队（高频）：SOA、微内核、CQRS、云原生、服务网格
- 第三梯队（了解）：管道-过滤器、MVC/MVP、主从、P2P

## 3 句答题模板（案例题必用）
1. 判断风格：本系统采用 [XX 架构]
2. 理由匹配：因为业务特征是 [XX]，而 [XX 架构] 的优势是 [XX]
3. 权衡利弊：优势是 XX，代价是 XX（不写权衡扣分）

## 金句（3 科都能用）
"在架构选型中，没有最好的架构，只有最合适的架构。需要根据业务特征（高并发/复杂业务/数据强一致）、团队能力、运维成本综合权衡。"

## AI 时代微内核演化
传统微内核：插件 = 编译后的二进制
AI 微内核：插件 = 自然语言描述 + 工具描述（如 ZCode/Claude Code 的 skill）
→ "微内核架构在 AI 时代有了新形态——核心是大模型，插件是自然语言描述的功能模块，本质是能力的可插拔。"`,
  },
];

/* ========== 8 道架构风格选择题 ========== */
const questions = [
  {
    content: '以下最适配微内核架构的场景是？',
    options: [
      { key: 'A', text: '高并发秒杀系统' },
      { key: 'B', text: '需频繁迭代策略的量化交易系统' },
      { key: 'C', text: '简单展示官网' },
      { key: 'D', text: '单功能嵌入式设备' },
    ],
    answer: 'B',
    analysis: '微内核架构的核心优势是插件可热插拔、动态扩展。量化交易系统的交易策略可作为独立插件动态更新，完全匹配微内核特性。秒杀系统需要高并发处理，简单官网和嵌入式设备不需要灵活扩展。',
    tags: ['微内核', '架构风格'],
  },
  {
    content: '以下不属于 Istio 服务网格核心能力的是？',
    options: [
      { key: 'A', text: '服务灰度发布' },
      { key: 'B', text: '数据库分库分表' },
      { key: 'C', text: '服务链路监控' },
      { key: 'D', text: '流量限流熔断' },
    ],
    answer: 'B',
    analysis: '分库分表属于数据层治理能力，不属于服务网格（通信治理层）范畴。Istio 通过 Sidecar 代理实现流量治理、可观测性和安全通信，不涉及数据库层面的分库分表。',
    tags: ['服务网格', 'Istio', '架构风格'],
  },
  {
    content: '以下不属于微服务架构核心特征的是？',
    options: [
      { key: 'A', text: '独立部署' },
      { key: 'B', text: '去中心化数据管理' },
      { key: 'C', text: '强耦合' },
      { key: 'D', text: '故障隔离' },
    ],
    answer: 'C',
    analysis: '微服务的核心是松耦合、高内聚。独立部署、去中心化数据、故障隔离都是微服务特征。强耦合是微服务要避免的反模式。',
    tags: ['微服务', '架构风格'],
  },
  {
    content: '以下不是客户端-服务器（C/S）架构特征的是？',
    options: [
      { key: 'A', text: '客户端发请求' },
      { key: 'B', text: '服务器集中处理' },
      { key: 'C', text: '客户端存储数据' },
      { key: 'D', text: '通过网络通信' },
    ],
    answer: 'C',
    analysis: 'C/S 架构中客户端不存储数据，数据由服务器集中管理。客户端发请求、服务器处理、网络通信都是 C/S 的基本特征。',
    tags: ['客户端服务器', 'C/S', '架构风格'],
  },
  {
    content: '以下不属于云原生核心价值的是？',
    options: [
      { key: 'A', text: '弹性伸缩' },
      { key: 'B', text: '故障自愈' },
      { key: 'C', text: '手动运维' },
      { key: 'D', text: '快速迭代' },
    ],
    answer: 'C',
    analysis: '手动运维是反云原生的。云原生的核心价值包括弹性伸缩、故障自愈、环境一致性、快速迭代。运维自动化是云原生的结果，而非手动运维。',
    tags: ['云原生', '架构风格'],
  },
  {
    content: 'Kubernetes 的核心特点是？',
    options: [
      { key: 'A', text: '命令式配置' },
      { key: 'B', text: '声明式 API' },
      { key: 'C', text: '手动运维' },
      { key: 'D', text: '单一职责' },
    ],
    answer: 'B',
    analysis: 'K8s 的核心是声明式 API：用户通过 YAML 描述期望状态，K8s 控制平面自动协调实际状态与期望状态一致，实现故障自愈和弹性伸缩。命令式和手动运维都是反 K8s 的。',
    tags: ['K8s', '声明式API', '架构风格'],
  },
  {
    content: '分层架构的最大优势是？',
    options: [
      { key: 'A', text: '性能最优' },
      { key: 'B', text: '关注点分离、易于维护' },
      { key: 'C', text: '支持高并发' },
      { key: 'D', text: '部署灵活' },
    ],
    answer: 'B',
    analysis: '分层架构的最大优势是关注点分离，每层职责明确，易于理解、测试和维护。缺点包括跨层调用性能损耗和单体扩展困难，因此不适合高并发场景。',
    tags: ['分层架构', '架构风格'],
  },
  {
    content: '以下哪个场景最适合采用微内核架构？',
    options: [
      { key: 'A', text: '小型单体后台管理系统' },
      { key: 'B', text: '功能需频繁定制扩展的企业级平台' },
      { key: 'C', text: '高并发秒杀系统' },
      { key: 'D', text: '简单 OA 系统' },
    ],
    answer: 'B',
    analysis: '微内核架构的核心价值在于外围插件的可替换性和热插拔。功能需频繁定制扩展的企业级平台可以按需加载/卸载插件，完全匹配微内核特性。小型系统和秒杀系统不需要这种灵活性。',
    tags: ['微内核', '架构风格'],
  },
];

/* ========== 分块工具 ========== */
function chunkText(text: string, size = 500, overlap = 50): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    const end = Math.min(start + size, text.length);
    chunks.push(text.slice(start, end));
    if (end >= text.length) break;
    start = end - overlap;
  }
  return chunks.length ? chunks : [text];
}

async function main() {
  await ds.initialize();
  const admin = await ds.getRepository(User).findOneBy({ username: 'admin' });
  if (!admin) throw new Error('请先运行 npm run seed 创建管理员账号');

  /* 1. 创建题库 */
  let bank = await ds.getRepository(QuestionBank).findOneBy({ name: '系统架构设计师-架构风格练习' });
  if (!bank) {
    bank = await ds.getRepository(QuestionBank).save({
      name: '系统架构设计师-架构风格练习',
      subject: '系统架构设计师',
      description: '架构风格知识点选择题，来源于飞书学习阶段（AI 生成，未经教材核实）',
      visibility: 'shared', ownerId: admin.id,
      tags: JSON.stringify(['架构风格', 'AI生成', '待核实']),
    });
    console.log(`创建题库: ${bank.name}`);
  }

  /* 2. 导入题目 */
  let qImported = 0;
  for (const q of questions) {
    const exists = await ds.getRepository(Question).findOneBy({ content: q.content });
    if (exists) continue;
    await ds.getRepository(Question).save({
      bankId: bank.id, type: 'single', content: q.content,
      optionsJson: JSON.stringify(q.options), answer: q.answer,
      analysis: q.analysis, difficulty: 3,
      tags: JSON.stringify(q.tags), source: 'import', aiGenerated: 1,
    });
    qImported++;
  }
  bank.questionCount = await ds.getRepository(Question).countBy({ bankId: bank.id });
  await ds.getRepository(QuestionBank).save(bank);
  console.log(`导入题目: ${qImported} 道（题库共 ${bank.questionCount} 道）`);

  /* 3. 导入知识笔记（TASK-002: 含 knowledgeDomain 元数据） */
  let kbImported = 0;
  for (const note of notes) {
    let doc = await ds.getRepository(KbDocument).findOneBy({ title: note.title });
    if (doc) {
      // 更新已有文档的 knowledgeDomain
      if (!doc.knowledgeDomain) {
        doc.knowledgeDomain = note.knowledgeDomain;
        await ds.getRepository(KbDocument).save(doc);
      }
      continue;
    }
    doc = await ds.getRepository(KbDocument).save({
      title: note.title, docType: 'md', size: note.content.length,
      content: note.content, status: 'chunked', createdBy: admin.id,
      knowledgeDomain: note.knowledgeDomain,
    });
    const chunks = chunkText(note.content);
    for (let i = 0; i < chunks.length; i++) {
      await ds.getRepository(KbChunk).save({
        documentId: doc.id, seq: i, content: chunks[i],
        tokenCount: Math.ceil(chunks[i].length / 4), embedded: 0,
      });
    }
    kbImported++;
  }
  console.log(`导入知识笔记: ${kbImported} 篇（每篇已分块，可搜索）`);

  console.log('TASK-001 迁移完成 ✅');
  await ds.destroy();
}

main().catch(e => { console.error(e); process.exit(1); });
