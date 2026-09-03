/**
 * TASK-009：从项目 ADR 生成首批架构决策训练卡（草稿）
 *
 * 内容来源：docs/adr/0001~0005（已接受的架构决策），由 Agent 整理为训练卡结构，
 * 写库时 source='adr'、verifiedAt=null——必须经用户在「决策训练」页人工确认后才进入正式训练。
 * 幂等：按 (owner, title) 去重，重复执行不会产生重复卡。
 *
 * 用法（在 backend/ 下执行）：
 *   npm run generate-cards -- --dry-run          # 只校验与打印，不写库
 *   npm run generate-cards -- --owner admin      # 指定归属用户（默认 admin）
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { readFileSync, existsSync } from 'fs';
import { entities, DecisionCard, User, CaseQuestion } from './entities';

function loadEnv(file = '.env') {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv();

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string, def: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const DRY_RUN = flag('dry-run');
const OWNER = opt('owner', 'admin');

/* 知识域名称与 generate-baseline.ts 保持一致（tags[0] 口径同练习/统计） */
interface DraftCard {
  title: string; scenario: string; constraints: string; qualityAttributes: string;
  candidates: { name: string; description: string }[];
  decisionIndex: number; tradeoffs: string; reference: string; reevaluation: string;
  tags: string[]; relatedCaseId?: number; relatedMaterial?: string;
}

const CARDS: DraftCard[] = [
  /* ---- ADR-0001 模块化单体 ---- */
  {
    title: 'MVP 阶段选择单体还是微服务',
    scenario: '一个个人/小团队使用的在线考试测评系统（NestJS + TypeORM + SQLite），近期目标是跑通「题库—练习—复习—反馈」闭环，预期演进为小规模在线产品。当前没有任何容量、延迟、并发数据，也没有专职运维。后续还会加 AI 与 RAG 能力。',
    constraints: '用户量个人/小团队；无监控与 SLO；无运维人力；需要快速迭代、调试链路短',
    qualityAttributes: '可开发性、可调试性、可迁移性（优先）；可扩展性（按证据触发）',
    candidates: [
      { name: '模块化单体', description: '单进程按业务域分模块（Auth/Banks/Practice/…），跨域规则放共享逻辑，事务在进程内完成' },
      { name: '直接拆微服务', description: '按领域拆独立服务 + 服务发现 + 网关，为未来规模化提前铺路' },
      { name: '单体+全家桶中间件', description: '保持单体，但提前引入消息队列、独立向量数据库等平台组件' },
    ],
    decisionIndex: 0,
    tradeoffs: '无容量证据时，分布式事务、服务发现、网络故障面和运维成本远大于收益；模块边界靠约定而非编译约束，单进程 CPU/内存上限即系统上限；组件按真实需求（AI 任务超时、检索召回）以指标触发引入，不以"将来可能用到"引入。',
    reference: 'ADR-0001',
    reevaluation: '某领域同时需要独立扩缩容、发布或安全隔离且进程内/模块隔离不能满足；AI、解析等任务超时、重试、限流成为真实需求且拖累在线 API；数据库任务表经压测证明无法满足吞吐/公平性/可靠性目标。',
    tags: ['架构设计', '微服务'],
    relatedCaseId: 1,
    relatedMaterial: '论文素材 E1-E3：架构演化与选型论证（TASK-012 待整理）',
  },
  {
    title: '单文件模块何时拆分为目录',
    scenario: '后端每个领域是单文件模块（Service+Controller+Module 合一），common.ts 已同时包含鉴权、判分、复习调度、AI 客户端和热度计算，其中一个业务模块文件膨胀到 350 行左右。',
    constraints: '单人开发为主；重构时间挤占备考时间；模块划分已稳定',
    qualityAttributes: '可理解性、可维护性、低合并冲突',
    candidates: [
      { name: '行数达标即机械拆分', description: '超过 300 行就拆目录，保持整齐' },
      { name: '按触发条件拆分', description: '职责混杂（HTTP+DTO+持久化+算法）、持续产生理解/合并成本时才拆，且只拆目录不改领域划分' },
      { name: '不拆，继续堆单文件', description: '等领域再大点一次性重构' },
    ],
    decisionIndex: 1,
    tradeoffs: '行数只是提示不是门槛：为形式重排全部代码不产生业务价值；拆目录不改变运行时形态，只是代码组织；但持续不拆会让 common.ts 类共享文件积累成大杂烩，应优先按业务名称拆开共享逻辑。',
    reference: 'ADR-0001',
    reevaluation: '模块同时承担 HTTP、DTO、持久化和复杂算法，或修改经常跨层、多人协作产生实际合并冲突。',
    tags: ['架构设计', '分层架构'],
  },
  /* ---- ADR-0002 数据平台与迁移 ---- */
  {
    title: '开发与生产的数据库选型路线',
    scenario: 'MVP 需要零配置快速起步，架构文档曾把 MySQL 和 PostgreSQL 并列为生产选项。系统会用到 JSON 字段、按日统计、未来可能接向量检索。',
    constraints: '开发期零配置；未来承载多用户在线与可靠备份；工具链要统一避免多 driver 分叉维护',
    qualityAttributes: '开发效率（近期）、数据可靠性、备份能力（上线前）',
    candidates: [
      { name: 'SQLite 开发 + MySQL 生产', description: '沿用文档并列说法，上线时二选一' },
      { name: 'SQLite 开发 + PostgreSQL 生产', description: '生产收敛为 PG：行级锁、JSONB、全文检索、pgvector 扩展' },
      { name: '开发也直接用 PostgreSQL', description: '一步到位，开发环境即生产同款' },
    ],
    decisionIndex: 1,
    tradeoffs: 'PG 提供后续演进（JSONB/pgvector）的原生路径，无需独立向量数据库；代价是必须维护迁移脚本并验证 SQLite 演示库与 PG 生产库的兼容性；开发期保留 SQLite 是为零配置迭代速度，接受两套 driver 行为差异需验证的成本。',
    reference: 'ADR-0002',
    reevaluation: '开始承载多用户在线、需要可靠备份的真实数据，或出现并发写入需求时迁移 PG；语义检索有明确收益且运维具备时启用 pgvector。',
    tags: ['数据库系统', '数据库选型'],
  },
  {
    title: 'synchronize 与迁移策略的取舍',
    scenario: '开发期依赖 TypeORM synchronize:true 自动建表，迭代很快。现在要新增两张表（决策训练卡及其作答记录），生产环境表结构如何管理？',
    constraints: '生产禁止结构漂移；空库初始化与已有数据升级都要可复现；单人维护，迁移成本要低',
    qualityAttributes: '数据完整性、变更可追溯、升级可回滚',
    candidates: [
      { name: '生产也用 synchronize', description: '省事，启动时自动同步实体' },
      { name: '迁移脚本与代码同步交付', description: '实体变更必须配套 Migration；生产强制 synchronize:false；开发/CI 逐步切到迁移' },
      { name: '手工改生产表', description: '出问题人工执行 SQL' },
    ],
    decisionIndex: 1,
    tradeoffs: 'synchronize 在生产可能丢列丢数据且不可审计；迁移体系的代价是每次实体变更多一步交付；保留"开发自动同步、生产迁移"两套方式有事实来源分叉风险，因此迁移体系建立后开发也应优先执行迁移。',
    reference: 'ADR-0002',
    reevaluation: '上生产环境前必须完成：按环境加载数据源、初始迁移、生产强制关闭 synchronize、空库与升级两条路径验证。MVP 备考期继续 synchronize 并在交付说明中注明。',
    tags: ['数据库系统', '数据迁移'],
  },
  /* ---- ADR-0003 资源所有权与隐私 ---- */
  {
    title: '共享题库给他人使用的授权模型',
    scenario: '题库有明确 owner。你希望其他用户能使用你的题库练习（读取题目、参与组卷），但还没有定义任何协作机制。',
    constraints: '无成员/角色/审计模型；题目内容质量由 owner 负责；误改会影响所有使用者',
    qualityAttributes: '数据安全、最小权限、审计能力（未来）',
    candidates: [
      { name: '全局可编辑', description: '登录用户都能改共享题库，协作最灵活' },
      { name: '只读共享', description: 'visibility=shared 仅授予读取权，编辑/删除仍限 owner' },
      { name: '完整协作权限模型', description: '成员、角色、动作、审计一应俱全' },
    ],
    decisionIndex: 1,
    tradeoffs: '只读共享以最小的授权面满足"别人能用"的核心诉求；编辑权下放会被误操作放大（共享题库被误改影响所有人）；完整协作模型在没有真实多人编辑场景前是过度设计，且必须先定义成员、动作和审计才能安全开放。',
    reference: 'ADR-0003',
    reevaluation: '出现明确的多人编辑场景且只读共享无法满足时，先设计成员/动作/审计模型再开放共享写权限。',
    tags: ['信息安全', '认证与授权'],
    relatedCaseId: 2,
  },
  {
    title: '管理员能否默认读取用户私域数据',
    scenario: '系统有 admin 角色。练习作答、错题本、复习日志、私有题库、知识库都是用户私域数据。运维排查时，管理员"看一下用户数据"很方便。',
    constraints: '管理员职责是平台配置与用户管理；私域数据泄露损害信任；无审计基础设施',
    qualityAttributes: '隐私保护、权限最小化、可审计性',
    candidates: [
      { name: 'admin 全局可见', description: 'role=admin 即可读取任意用户私域，运维方便' },
      { name: '私域按 owner 隔离', description: 'admin 仅管理平台配置（AI 配置、用户管理）；支持性访问需单独授权并留审计' },
      { name: 'admin 可见且不留痕', description: '可见但系统不记录，依赖自觉' },
    ],
    decisionIndex: 1,
    tradeoffs: '"管理员不默认绕过数据边界"以少量排查便利换取隐私边界清晰；当前代码部分查询仍把 admin 当通行证，属于已登记的现状差距，需要区分内容运营权限与支持性临时访问并记录审计后才能收敛。',
    reference: 'ADR-0003',
    reevaluation: '出现审核员、客服临时访问等动作差异角色时，引入细粒度权限策略；私域临时访问需求真实发生时，先建审计再开口子。',
    tags: ['信息安全', '安全架构'],
  },
  /* ---- ADR-0004 学习事件与可复现分析 ---- */
  {
    title: '三个作答入口的统计口径统一',
    scenario: '练习、考试、复习三个入口都会产生作答结果，都需要更新错题本和题目热度统计（未来押题的数据源）。各入口的判分与落库逻辑如果各自实现会怎样？',
    constraints: '统计是押题演进的唯一数据源；三入口并发使用；多表写入不能留半成品',
    qualityAttributes: '数据一致性、可复现性、事务完整性',
    candidates: [
      { name: '各入口各自实现', description: '练习/考试/复习各自判分、各自写错题和统计，先跑通再说' },
      { name: '统一作答出口', description: 'recordOutcome() 统一更新统计与错题本，调用方传入事务 EntityManager；事实明细追加式保存，状态机单向原子' },
      { name: '只留派生统计表', description: '不存明细，question_stats 即全部事实' },
    ],
    decisionIndex: 1,
    tradeoffs: '统一出口保证判分/错题/热度口径一致，但要约束每个入口都在事务内调用；追加式明细导致存储持续增长（生产需按月归档）；只留派生表会让历史不可复现、算法升级后无法重算——派生统计允许重算但不能成为唯一事实来源。',
    reference: 'ADR-0004',
    reevaluation: '表增长影响备份/恢复/查询 SLO 时做归档分区（先索引与查询优化）；需要个性化遗忘曲线时须有足够纵向数据并稳定优于固定规则基线。',
    tags: ['软件工程', '软件质量'],
  },
  {
    title: '判分/复习/热度算法要不要版本化',
    scenario: '判分（grade）、复习间隔（SM-2 简化版）、热度计算（calcHeat）未来都会演进（如引入个性化遗忘曲线、时序预测）。历史成绩和"哪些题热门"的结论需要可信。',
    constraints: '算法会变；历史结论要能解释；时间计算涉及 UTC 与本地时区',
    qualityAttributes: '可复现性、可追溯性、结论可信',
    candidates: [
      { name: '不需要版本', description: '算法改了直接上线，历史数据自然过渡' },
      { name: '版本号+固定样例测试', description: '每次算法变更注明版本并配固定样例测试；时间口径区分存储/业务/展示时区，优先用事件时间' },
      { name: '变更后全量重算历史', description: '用新算法重写全部历史统计' },
    ],
    decisionIndex: 1,
    tradeoffs: '版本化的成本是每次改动要维护样例和版本常量，收益是任何历史结论都能回答"当时用的哪个算法"；全量重算会抹掉"当时为什么这么判"的上下文，违背可复现原则；无版本则算法升级后新旧数据混为一谈。',
    reference: 'ADR-0004',
    reevaluation: '升级为时序预测/个性化调度前，必须满足外部标签、时间外验证稳定优于基线；版本切换涉及历史数据时需保留按版本重算的能力。',
    tags: ['软件工程', '软件质量'],
  },
  /* ---- ADR-0005 AI/RAG/押题边界 ---- */
  {
    title: 'AI 生成题进入正式考试的闸门',
    scenario: 'AI 批量出题效率很高（一次可生成上百道），但答案和解析可能有错。正式考试成绩要可信，练习又需要大量题目。',
    constraints: '正式成绩不可被模型错误污染；AI 生成标识必须永久保留；人工核对时间有限',
    qualityAttributes: '正确性、可追溯性、审核成本可控',
    candidates: [
      { name: 'AI 题直接入卷', description: '生成即生效，题量增长最快' },
      { name: '生成标识+人工确认', description: 'aiGenerated=1 永久标记 + verifiedAt 确认时间戳；组卷池=非 AI 题 或 已确认 AI 题；练习/复习不受限' },
      { name: '禁止 AI 题', description: '只允许人工录入，保证全部可信' },
    ],
    decisionIndex: 1,
    tradeoffs: '闸门把"人工核对过"和"生成来源"分开建模：确认只代表核对过，标识用于追溯，取消确认不抹掉生成事实；代价是每道 AI 题进入正式卷前都要过一次人工确认流程；完全禁止 AI 题则放弃了效率且练习场景并无必要。',
    reference: 'ADR-0005',
    reevaluation: '若出现可操作的评分量表、盲测一致性评估和申诉复核流程，可评估 AI 评分正式采纳；当前 AI 输出一律仅供参考。',
    tags: ['信息安全', '安全架构'],
  },
  {
    title: 'AI API Key 的存储与暴露方式',
    scenario: 'AI 适配器需要调用外部 OpenAI 兼容服务。配置存在数据库，前端需要展示"AI 是否已配置"。',
    constraints: '备份文件会被带走；日志可能被收集；前端存储不可信',
    qualityAttributes: '机密性、可运维性',
    candidates: [
      { name: '明文存库+接口回传', description: '配置页直接显示 Key，改起来方便' },
      { name: '脱敏存储与返回', description: '加密字段或服务端秘密存储；接口只返回 apiKeySet:boolean；备份副本强制置空；日志不落 Key' },
      { name: '存前端 localStorage', description: '用户自己保管，服务端不经手' },
    ],
    decisionIndex: 1,
    tradeoffs: '接口只返回是否配置损失了"查看当前 Key"的便利，换取泄露面最小化；备份脱敏意味着恢复后需单独恢复 .env/秘密存储——这是有意的取舍；当前 SQLite 阶段仍是明文列，属已登记差距，生产前必须改为加密字段。',
    reference: 'ADR-0005',
    reevaluation: '生产部署前为硬性门槛：加密字段或服务端秘密存储就位，否则不上线。',
    tags: ['信息安全', '加密与密钥管理'],
  },
  {
    title: '自定义 AI Base URL 的 SSRF 防护',
    scenario: '系统允许用户配置自定义 AI 服务地址（OpenAI 兼容）。该地址由服务端发起请求。',
    constraints: '用户输入不可信；服务端在内网环境运行；AI 请求带认证信息',
    qualityAttributes: '安全性、可控的外部依赖',
    candidates: [
      { name: '直接透传调用', description: '用户填什么就请求什么，最灵活' },
      { name: '受控外部调用', description: '协议/主机/内网地址校验防 SSRF；超时、取消、有限重试、成本上限；Prompt 中用户内容视为不可信输入' },
      { name: '只允许白名单大厂域名', description: '列出允许的 Base URL 清单' },
    ],
    decisionIndex: 1,
    tradeoffs: '校验与限流损失了任意内网/自建端点的便利（本地 Ollama 需要显式放行本地地址），换取服务端不被当作内网跳板；白名单则挡住了本地模型和自建网关的合法场景；超时与重试上限防止单次调用拖垮在线请求。',
    reference: 'ADR-0005',
    reevaluation: '模型/分块/检索等变更用固定评测集比较后再升级；调用时延或费用控制影响在线体验时，从同步调用迁移到数据库任务表驱动的后台处理。',
    tags: ['信息安全', '网络安全'],
  },
  {
    title: '知识库检索：词项匹配先行还是直接上向量',
    scenario: '知识库已建好 documents→chunks→vectors 三层表结构，当前只有关键词包含打分。接入 embedding API 有调用成本，独立向量数据库有运维成本。',
    constraints: '个人备考预算有限；检索质量尚无评测数据；pgvector 可在 PG 上后补',
    qualityAttributes: '检索召回、成本、运维简单性',
    candidates: [
      { name: '立即接入向量检索', description: 'embedding + 余弦相似度，一步到位' },
      { name: '词项匹配先行+评测门槛', description: '先用关键词打分；固定查询集证明召回不足且向量显著改善、延迟成本可接受时再升级（pgvector 优先于独立向量库）' },
      { name: '独立向量数据库', description: 'Milvus/Qdrant 等专用组件，为大规模 RAG 做准备' },
    ],
    decisionIndex: 1,
    tradeoffs: '关键词检索在同义表达和长查询上效果未知，但零边际成本、零运维；表结构已预留向量层，升级路径不被锁死；独立向量数据库在没有规模证据时引入会带来同步、删除、备份三重复杂度。',
    reference: 'ADR-0005 + ADR-0001',
    reevaluation: '固定查询集证明当前召回不足，且向量/混合检索显著改善相关性与延迟成本；pgvector 在同一评测与压测下仍不满足目标时，才评估独立向量库。',
    tags: ['架构设计', '中间件'],
    relatedMaterial: '论文素材：RAG 演进与检索评测（TASK-012 待整理）',
  },
  /* ---- TASK-015 备份（ADR-0002 数据策略的落地实践） ---- */
  {
    title: 'SQLite 阶段的学习数据备份策略',
    scenario: '系统是运行中的 SQLite 单文件数据库，学习数据（错题、复习日志、作答记录）持续累积且不可再生。备份文件可能被拷贝到其他机器。',
    constraints: '后端运行中直接 copy 文件可能得到不一致副本；备份含 AI Key 会扩大泄露面；恢复必须可演练',
    qualityAttributes: '数据可靠性、机密性、可恢复性',
    candidates: [
      { name: '直接复制数据库文件', description: 'copy 一份完事，最简单' },
      { name: '在线备份+脱敏+校验+演练', description: 'SQLite 在线备份 API；备份副本强制清空 ai_configs.apiKey；生成清单与完整性校验；独立目录恢复演练对账' },
      { name: '等迁移 PG 再备份', description: '备考期手动导出，上线后用 pg_dump 定时任务' },
    ],
    decisionIndex: 1,
    tradeoffs: '在线备份 API 在服务运行中也能得到一致快照；脱敏意味着恢复后要单独恢复 AI 配置（.env 优先级更高，实际影响小）；演练要花时间但把"备份可用"从假设变成证据；等待迁移则让数周学习数据暴露在单点故障下。',
    reference: 'TASK-015（ADR-0002 数据备份策略落地）',
    reevaluation: '迁移 PostgreSQL 后切换为 pg_dump 定时任务或托管自动备份；多用户上线前必须自动定时备份；论文记录功能（TASK-013）落地后补一次含论文数据的备份。',
    tags: ['系统可靠性', '备份与恢复'],
  },
];

/* ---------- 校验与写库 ---------- */
function validate(c: DraftCard): string | null {
  if (!c.title || c.title.length > 100) return '标题为空或超长';
  if (!c.scenario?.trim() || !c.tradeoffs?.trim() || !c.reevaluation?.trim()) return '场景/权衡/重评条件不能为空';
  if (!Array.isArray(c.candidates) || c.candidates.length < 2 || c.candidates.length > 6) return '候选方案须 2-6 个';
  if (!Number.isInteger(c.decisionIndex) || c.decisionIndex < 0 || c.decisionIndex >= c.candidates.length) return 'decisionIndex 越界';
  if (!Array.isArray(c.tags) || !c.tags.length || c.tags.some((t: string) => !t || t.length > 30)) return 'tags 非法';
  return null;
}

async function main() {
  const ds = new DataSource({
    type: 'better-sqlite3',
    database: process.env.DB_FILE || 'data/exam.sqlite',
    entities,
    synchronize: true,
  });
  await ds.initialize();
  try {
    const user = await ds.getRepository(User).findOneBy({ username: OWNER });
    if (!user) throw new Error(`用户 ${OWNER} 不存在，请先启动后端或运行 npm run seed`);

    const repo = ds.getRepository(DecisionCard);
    const existing = new Set((await repo.find({ where: { ownerId: user.id } })).map(c => c.title));
    const caseRepo = ds.getRepository(CaseQuestion);

    let created = 0, skipped = 0, invalid = 0;
    for (const c of CARDS) {
      const err = validate(c);
      if (err) { console.error(`  ✗ [${c.title}] ${err}`); invalid++; continue; }
      if (existing.has(c.title)) { console.log(`  = [${c.title}] 已存在，跳过`); skipped++; continue; }
      // 关联案例若不存在则置空并提示（不阻塞）
      let relatedCaseId = c.relatedCaseId ?? null;
      if (relatedCaseId && !(await caseRepo.findOneBy({ id: relatedCaseId }))) {
        console.warn(`  ⚠ [${c.title}] 关联案例 id=${relatedCaseId} 不存在，置空`);
        relatedCaseId = null;
      }
      if (!DRY_RUN) {
        await repo.save(repo.create({
          title: c.title, scenario: c.scenario, constraints: c.constraints || '',
          qualityAttributes: c.qualityAttributes || '', candidatesJson: JSON.stringify(c.candidates),
          decisionIndex: c.decisionIndex, tradeoffs: c.tradeoffs, reference: c.reference || '',
          reevaluation: c.reevaluation, tags: JSON.stringify(c.tags),
          relatedCaseId, relatedMaterial: c.relatedMaterial || null,
          source: 'adr', verifiedAt: null, ownerId: user.id, // 草稿：待用户人工确认
        }));
      }
      console.log(`  ✓ [${c.title}] ${DRY_RUN ? '(dry-run)' : '已写入草稿'}  域=${c.tags[0]}  参考=${c.reference}`);
      created++;
    }
    console.log(`\n共 ${CARDS.length} 张：写入 ${created}，跳过(已存在) ${skipped}，非法 ${invalid}。${DRY_RUN ? '（dry-run，未写库）' : '请在「决策训练」页人工确认后开始训练。'}`);
  } finally {
    await ds.destroy();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
