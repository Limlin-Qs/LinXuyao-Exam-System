# 琳煦垚考试测评系统 — 架构与数据设计

> 最后核对：2026-12-09（逐项对照当前代码；测试与构建的实测记录见 `docs/PROJECT_STATUS.md`）。
> 决策背景与取舍见 `docs/adr/`；双产品线分支策略见 `docs/BRANCHING.md`。

## 1. 总体架构

```
┌────────────────────────────────────────────────────────────────────────┐
│  前端 Vue3 + Element Plus + Pinia（/api 代理）                           │
│  登录 · 学习总览 · 学习计划 · 智能练习（含案例/论文工作区）· 决策训练        │
│  模拟考试 · 错题本 · 智能复习 · 回看记录 · 积分                           │
│  题库与题目 · 扫描入库 · 题目审核 · 知识库 · AI 助手                       │
└──────────────────────────────┬─────────────────────────────────────────┘
                               │ REST（JWT；管理员接口另加角色守卫）
┌──────────────────────────────▼─────────────────────────────────────────┐
│  NestJS 后端：模块化单体，17 个领域模块                                  │
│  Auth · Access · Banks · Practice · Exams · Review · Stats              │
│  Cases · Essays · Cards · Uncertain · Points · Scan                     │
│  StudyPosts · StudyPlan · AI · KB                                        │
│  公共逻辑 common.ts：守卫 · 判分 · 间隔重复 · 热度 · 题池闸门 · AI 客户端    │
└──────────────────────────────┬─────────────────────────────────────────┘
                               │ TypeORM
┌──────────────────────────────▼─────────────────────────────────────────┐
│  SQLite（仅本地开发/演示，synchronize 自动建表）                          │
│  PostgreSQL（生产目标，见 ADR-0002；当前代码尚无环境分支）                  │
│  30 张表（见第 2 节）                                                     │
└────────────────────────────────────────────────────────────────────────┘
```

前后端均为单进程应用。扫描入库的 PDF 渲染与 OCR 在浏览器本地完成（pdfjs-dist + tesseract.js），后端只接收识别结果，扫描件原件不上传（见 ADR-0003）。

后端采用「模块 = Service + Controller + Module」的单文件模块化组织（`backend/src/*.ts`），每个模块对应一个业务域：

| 文件 | 职责 |
|---|---|
| `main.ts` | 应用入口：全局前缀 `/api`、CORS、全局 `ValidationPipe`（whitelist + transform）；JSON/urlencoded 限额 50MB（容纳扫描入库的识别结果） |
| `app.module.ts` | 模块装配、TypeORM 连接（`better-sqlite3`；开发期 `synchronize: true`） |
| `entities.ts` | 全部 ORM 实体（30 张表） |
| `common.ts` | JWT 登录守卫、角色守卫、判分引擎、间隔重复调度、热度计算、答题结果统一落库、题池准入闸门、AI 客户端（配置唯一来源 `backend/.env`） |
| `auth.ts` | 注册 / 登录 / 当前用户（`/auth/me` 含积分余额） |
| `access.ts` | `BankAccessService`：题库读权（admin / 所有者 / 共享库 / 积分兑换解锁）与写权（所有者 / admin）的统一判定 |
| `banks.ts` | 题库与题目 CRUD、TXT/JSON 导入（DTO + 数量上限 + 来源白名单）、题目导出（JSON 无损 / TXT 互逆）、审核（过审 / 打回 / 管理员审核队列）、缺解析筛选、兑换定价 |
| `practice.ts` | 练习会话（随机 / 顺序 / 错题 / 背题）、不可变题目快照、交卷判分（事务 + 幂等）、历史与详情 |
| `exams.ts` | 组卷（仅已过审题）、发布 / 开考、不可变试卷快照、交卷评分（事务 + 幂等）、历史记录 |
| `review.ts` | 错题本、SM-2 调度（服务端判分）、到期队列（错题 + 未清除的「拿不准」标记） |
| `stats.ts` | 学习总览、知识域掌握度、岗位题库卡片、单库热度统计；支持 `bankId`（单库）与 `subject`（岗位）两种统计范围 |
| `ai.ts` | AI 只读状态与连通性测试、单题讲解、AI 出题、押题分析（题池口径 v2）、AI 补解析、AI 预审 |
| `kb.ts` | 知识库上传（txt/md/csv/json/pdf/docx，单文件 ≤20MB）、分块、关键词检索 |
| `cases.ts` | 案例题与作答：限时作答、服务端计时、得分点复盘、遗漏类型、AI 分析、错因聚合、真题核实闸门 |
| `essays.ts` | 论文套题与限时写作：草稿自动保存、提交冻结、逐条自评、AI 点评、版本历史、真题核实闸门 |
| `cards.ts` | 架构决策训练卡：作答 → 揭示 → 复盘，人工确认闸门，按所有者私有隔离 |
| `uncertain.ts` | 「拿不准」标记：练习 / 考试 / 案例三入口，答对也保留，已掌握退出，未清除项按 SM-2 排期 |
| `points.ts` | 积分规则 `POINT_RULES_V1`、明细、题库兑换解锁（事务） |
| `scan.ts` | 扫描入库任务：接收浏览器端 OCR 结果、结构解析、预览编辑、确认入库（事务）、入库后自动 AI 预审 |
| `study-posts.ts` | 账号级备考岗位（学习入口，不关联题库与学习历史） |
| `study-plan.ts` | 学习计划与周任务：计划 CRUD、任务管理、进度统计、本周摘要 |

数据脚本（种子、真题入库、备份、迁移等）见 `docs/PROJECT_STATUS.md` 第 2 节。

## 2. 数据模型（ER 设计）

```mermaid
erDiagram
    users ||--o{ study_posts : adds
    users ||--o{ question_banks : owns
    users ||--o{ practice_sessions : runs
    users ||--o{ wrong_questions : owns
    users ||--o{ review_logs : logs
    users ||--o{ exam_records : takes
    users ||--o{ kb_documents : uploads
    users ||--o{ case_records : writes
    users ||--o{ essay_records : writes
    users ||--o{ decision_cards : owns
    users ||--o{ uncertain_marks : marks
    users ||--o{ point_logs : earns
    users ||--o{ bank_unlocks : unlocks
    users ||--o{ scan_jobs : submits
    users ||--o{ study_plans : owns

    question_banks ||--o{ questions : contains
    question_banks ||--o{ question_stats : aggregates
    question_banks ||--o{ bank_unlocks : unlocked_by
    questions ||--o{ practice_answers : answered_in
    questions ||--o{ wrong_questions : wrong_entries
    questions ||--o{ question_stats : stats
    questions ||--o{ exam_papers : in_paper

    practice_sessions ||--o{ practice_answers : has
    exams ||--o{ exam_papers : composed_of
    exams ||--o{ exam_records : generates

    case_questions ||--o{ case_records : attempted_in
    essay_questions ||--o{ essay_records : attempted_in
    decision_cards ||--o{ decision_card_attempts : has
    scan_jobs ||--o{ scan_job_items : contains
    study_plans ||--o{ study_tasks : contains

    kb_documents ||--o{ kb_chunks : split_into
    kb_chunks ||--o{ kb_vectors : embedded_by
```

实体之间是**逻辑关联**：关联 id 以普通整数列保存，未声明数据库级外键约束，级联删除由服务层负责（例如删除学习计划时在同一事务内删除其任务）。

| 实体 | 关键字段 | 设计意图 |
|---|---|---|
| `users` | username / password(bcrypt) / role(admin·user) / points | 账号；`points` 为积分余额 |
| `study_posts` | userId + subject（联合唯一） | 账号级备考岗位（学习入口），不关联题库与学习历史 |
| `question_banks` | name / subject / visibility(私有·共享) / ownerId / tags / questionCount / exchangePoints | 题库维度；`subject` 同时是考试线/岗位名；`exchangePoints` >0 表示开放积分兑换 |
| `questions` | type(单选/多选/判断/填空/简答) / optionsJson / answer / analysis / difficulty / tags / source(manual·import·ai·real-exam) / aiGenerated / createdBy / analysisAiGenerated / verifiedAt / rejectedAt·rejectReason / aiReviewFlag·aiReviewReason·aiReviewAt | 题目统一模型，主观题与客观题并存；`verifiedAt` 是唯一过审标记；`tags[0]` 为一级知识域（统计口径） |
| `question_stats` | totalAttempts / correctCount / dailyJson / heatScore | **押题核心数据源**：按日命中频次 + 时间衰减热度（站内全体作答口径） |
| `practice_sessions` / `practice_answers` | mode(随机/顺序/错题/背题) / settings(含题目快照) / score / isCorrect | 练习会话与作答明细；快照保证评分口径不随题库修改而漂移 |
| `wrong_questions` | wrongCount / mastered / reviewCount / lapses / dueAt | 错题本 + 间隔重复状态机（按用户隔离） |
| `review_logs` | rating(0-5) | 复习评分日志，远期可做个性化调度 |
| `exams` / `exam_papers` / `exam_records` | configJson / status(草稿·已发布·关闭) / predicted；snapshotJson / answersJson | 考试与随机组卷；试卷快照含答案与解析，返回前端前剥离，交卷后可完整还原试卷与作答 |
| `case_questions` / `case_records` | background / subQuestionsJson(含参考得分点) / source / verifiedAt；snapshotJson / answersJson / reviewJson / aiAnalysis | 案例训练：不可变快照、得分点复盘与遗漏类型；真题与 AI 题须核实后才进正式训练池 |
| `essay_questions` / `essay_records` | setKey(套题) / requirementsJson / outlineJson / verifiedAt；draft / content / selfCheckJson / aiFeedback / version | 论文训练：草稿与提交正文分离，提交即冻结；AI 点评单独存储不覆盖原稿 |
| `decision_cards` / `decision_card_attempts` | candidatesJson / decisionIndex / tradeoffs / reevaluation / verifiedAt；chosenIndex / reasoning / missedTypesJson | 架构决策训练卡（私有）；人工确认后才可作答 |
| `uncertain_marks` | questionId 或 caseId + subIndex / userAnswer / isCorrect / dueAt / masteredAt | 「拿不准」标记：答对也保留，未清除项并入 SM-2 排期 |
| `point_logs` / `bank_unlocks` | delta / refType / refId；userId + bankId | 积分明细（幂等键）与题库兑换解锁记录 |
| `scan_jobs` / `scan_job_items` | status / totalPages / warning；kind / rawText / structuredJson / confidence / wrongMark / questionId | 扫描入库任务与识别条目（浏览器端 OCR 的结果） |
| `kb_documents` / `kb_chunks` / `kb_vectors` | content / status / knowledgeDomain；seq / content / embedded；vectorJson | 知识库 → 分块 → 向量 三层；向量层已建表未启用 |
| `study_plans` / `study_tasks` | title / subject / examDate / status；weekKey(ISO 周) / subjectArea / status / doneAt / notes | 学习计划与周任务；`targetType` / `targetId` 仅预留，未与练习/错题/论文联动 |
| `ai_configs` / `ai_jobs` | provider / baseUrl / apiKey；type / status / resultJson | **惰性表**：AI 配置已改为只读 `backend/.env`，代码不再读写 `ai_configs`；异步任务表未启用 |

## 3. 判分与热度逻辑

- **客观题自动判分**（`grade()`）：单选/判断比对、多选集合比对、填空按 `|` 分槽比对；简答返回 `null` 待人工/AI 判分。练习、考试、复习三处作答都由服务端调用同一函数判分，复习接口不接受客户端声明对错。
- **题池准入闸门**：`isExamPoolEligible` 以 `verifiedAt` 非空为唯一过审标准，练习题池、组卷、押题与复习作答队列共用；案例/论文题使用同构的 `isCaseExamPoolEligible`（非 AI 非真题可直接训练，AI 题与真题须核实）。
- **热度模型**（`calcHeat()`）：`heat = Σ(当日命中数 × 0.85^天数龄) × 8`，越近期命中权重越高，0-100 分，上限 100。统计的是站内全体作答的交互热度，不是个人掌握度，也不是考试命中概率。
- **统一落库**：练习、考试、复习三处作答统一走 `recordOutcome()`（须在调用方事务内执行）：更新 `question_stats`（押题数据源）并同步错题本；复习流程以 `updateWrong=false` 跳过错题本写入，改由 SM-2 自有调度维护。

## 4. 间隔重复（SM-2 简化版）

```
基准间隔（按累计复习次数 reviewCount 取）：1 → 2 → 4 → 7 → 15 → 30 → 60 天（超出取 60）
评分 ≥4：下次间隔 = 基准 × 2；reviewCount ≥ 2 时标记已掌握（错题本不再出现）
评分 =3：下次间隔 = 基准，保持未掌握
评分 ≤2：lapses +1，reviewCount 回退 2，明天再看
```

- 评分缺省由服务端判分结果决定（答对 4、答错 1），客户端可显式传入 `rating` 覆盖；简答题不自动判分，只记录评分日志。
- 到期时间取服务器本地零点；日统计使用 UTC 日期，两者口径差异见 ADR-0004。
- 「拿不准」标记复用同一套 `nextIntervalDays` / `dueDate`（`uncertain.ts`），由用户手动标记「已掌握」后退出队列。

## 5. AI 接入与知识库（RAG）演进路线

### 已实现（当前）

- **配置唯一来源 `backend/.env`**：`AI_API_KEY` 必填，`AI_BASE_URL` / `AI_MODEL` 可选（缺省 DeepSeek `deepseek-chat`）。未配置 Key 时 AI 接口返回 400 并提示设置位置；`ai_configs` 表不再读写。管理员在 AI 助手页看到的是只读状态（模型 / 服务地址 / Key 尾号 / 最近一次错误），可做连通性测试。
- **可插拔适配器**：`AIClient` 调用 OpenAI 兼容的 `POST /chat/completions`。调用失败统一返回 502，错误信息只带「模型 @ 主机 + Key 尾号」，不回显上游正文或完整密钥。
- **AI 单题讲解**：携带题目/选项/用户作答/解析生成讲解；校验题库读权。
- **AI 出题**：题库所有者或管理员在自己可写的题库生成，单次 ≤10 题；入库标 `aiGenerated=1`、`source=ai`，与其他来源一样默认待审，过审后才进练习与组卷。
- **押题分析**：基于 `question_stats` 热度 + 标签热度（题池口径 v2：仅已过审题），可生成 AI 押题卷（`exams.predicted=1`，仅题库所有者/管理员可创建）。
- **AI 补解析**：题目贡献人或管理员触发，单次 ≤20 题；已有解析一律拒绝覆盖；结果带「AI 生成·待核实」标识。
- **AI 预审**：对未过审题给出 `confirmed_error` / `suspected_error` 两级参考标记，不作终审；管理员在审核页手动触发，或扫描入库后自动触发。
- **案例 AI 分析 / 论文 AI 点评**：反馈单独存储并带模型与生成时间标识，不覆盖人工内容。

### 演进路线（预留位置）

| 方向 | 现状 | 建议演进 |
|---|---|---|
| **预测模型押题** | 规则热度排序 | 采集足够数据后，用历史真题命中序列训练时序模型（如 Prophet/LSTM），`question_stats.heatScore` 由模型输出覆盖；门槛见 ADR-0004 |
| **知识库 RAG** | 关键词检索（启发式词项打分） | 接入 Embedding：`kb_vectors.vectorJson` 已预留；可用 OpenAI embedding / 本地 bge-m3 / 云向量库（pgvector、Milvus、腾讯云向量数据库）；门槛见 ADR-0005 |
| **AI 判简答** | 未判分 | 接入 `ai_jobs` 异步任务，大模型按参考答案+评分标准打分；正式采纳前需评分量表与人工复核流程 |
| **AI 个性化学习** | 固定 SM-2 | 用 `review_logs` 训练个人遗忘曲线，动态调间隔 |
| **AI 组卷智能** | 随机抽题 | 根据知识点权重 + 用户薄弱点 + 押题热度加权组卷 |
| **异步 AI 任务** | 同步调用，`ai_jobs` 未启用 | 请求时延或成本影响在线体验时改为数据库任务表 + 后台 worker |

## 6. 生产化建议

1. **迁移 PostgreSQL**（ADR-0002：SQLite 仅限本地开发/演示，生产不使用 MySQL）：安装 `pg`，在 `app.module.ts` 增加按环境加载的数据源，`type` 改为 `postgres` 并由环境变量提供连接参数。这不是“改一行 driver”即可完成——需同时验证类型差异（`datetime`/`text`/JSON 字段）、建立迁移脚本并完成已有数据搬迁。
2. **补齐全量迁移并关闭自动建表**：仓库已有针对本地 SQLite 的手写迁移（`backend/src/migrations/`，用 `npm run migrate:schema` 执行，目前 3 个，覆盖 2026-11 之后新增的表与归属调整），但基础表仍靠 `synchronize: true` 建立。上生产前需要覆盖空库初始化与存量升级两条路径的全量迁移，生产强制 `synchronize: false`，并让开发/CI 优先执行迁移。
3. **备份**：SQLite 阶段已有 `npm run backup`（在线备份 + AI Key 脱敏 + 清单与校验），无定时策略；迁移 PostgreSQL 后配置定期备份（pg_dump 定时任务或托管服务自动备份）。
4. **密钥与安全**：生产更换 `JWT_SECRET`（代码缺省值是开发占位串）。AI Key 已不落库，只存 `backend/.env`（不入版本库）；历史库的 `ai_configs.apiKey` 可能仍留有旧明文，上生产前应清理，长期改用服务端秘密存储或加密字段。
5. **部署**：后端 `npm run build` 产出 `dist`，前端 `npm run build` 产出 `dist`，Nginx 反向代理 + HTTPS。
6. **分页与索引**：`practice_answers`、`review_logs` 增长快，生产建议按月归档并加索引。
