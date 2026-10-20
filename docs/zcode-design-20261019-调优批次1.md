# 调优批次 1 — 改动文件清单与表结构设计（2026-10-19）

对应提示词：`docs/zcode-prompt-20261019-调优批次1.md`（5 项功能：扫描入库 / 拿不准标记 / 练习记录 / AI 补解析 / 积分激励）。
本文件先于实现落盘，作为"改动文件清单和表结构设计"的交付物；实现过程与验证结果见文末"实现记录"。

## 0. 全局约定

- 端口不变：后端 `4007`（`PORT` 环境变量）、前端 `4107`，vite 代理 `/api`。
- 复用现有 AI 通道 `backend/src/ai.ts`（`AIClient`），不新接一套。
- 新表全部随 dev `synchronize: true` 自动建表（现有做法），实体变更为**纯增量**（新表 + 可空/有默认值新列），不改既有列语义；生产迁移策略仍见 ADR-0002。
- 跨域规则（题库访问权含兑换解锁）进共享服务 `access.ts`，不在各控制器复制。
- 积分规则带版本号 `POINT_RULES_V1` 并有固定样例测试（AGENTS.md 算法变更约束）。

## 1. 表结构设计

### 1.1 新列（存量表增量）

| 表 | 新列 | 类型/默认 | 用途 |
|---|---|---|---|
| `users` | `points` | int, default 0 | 积分余额 |
| `questions` | `createdBy` | int, nullable | 贡献人/上传者（AI 补解析权限 + 积分发放对象；历史数据为空时回退题库 ownerId） |
| `questions` | `analysisAiGenerated` | int, default 0 | 解析为 AI 生成标识（「AI 生成·待核实」标注，人工改写后清除） |
| `question_banks` | `exchangePoints` | int, default 0 | 兑换积分定价；>0 表示该私有题库开放积分兑换，0 = 不可兑换 |

### 1.2 新表

```
point_logs        (id, userId, delta int, reason text, refType text, refId int null, createdAt)
                  -- 积分明细；refType: question-verify | bank-exchange | entitlement(占位)
                  -- 幂等键：同一 (userId, refType=question-verify, refId=题id) 只发一次

bank_unlocks      (id, userId, bankId, pointsSpent int, createdAt)
                  -- 兑换解锁记录；(userId, bankId) 唯一，重复兑换幂等返回已解锁

uncertain_marks   (id, userId, questionId int null, caseId int null, subIndex int null,
                   source text,          -- practice | exam | case
                   userAnswer text,      -- 标记时我的作答快照
                   isCorrect int null,   -- 0/1/null（案例不自动判分）
                   reviewCount int default 0, lapses int default 0,
                   dueAt datetime null, lastReviewAt datetime null,
                   createdAt, masteredAt datetime null)
                  -- 拿不准标记；同一 (userId, questionId) 未清除前重复标记幂等（更新快照不新建）
                  -- masteredAt 非空 = 已掌握退出队列；未清除项按 SM-2（review.ts 同款 nextIntervalDays/dueDate）排期

scan_jobs         (id, userId, bankId, fileName text, status text,   -- pending|processing|done|failed
                   totalPages int default 0, questionCount int default 0, importedCount int default 0,
                   warning text null,    -- 如「检测到灰度扫描件，请用彩色扫描」
                   error text null, createdAt, finishedAt datetime null)

scan_job_items    (id, jobId, kind text,          -- question | analysis
                   questionNo text,               -- 题号
                   rawText text,                  -- OCR 识别原文
                   structuredJson text,           -- 结构化结果 {type,content,options,answer,analysis,difficulty,tags}
                   confidence int default 0,      -- 0-100，低置信度在预览页标出
                   status text,                   -- pending|imported|manual|failed
                   wrongMark int default 0,       -- 红笔圈中 = 1（入库时自动进错题本）
                   linkedItemId int null,         -- analysis 条目人工指定归属的题目条目
                   questionId int null,           -- 入库后写回的 Question.id
                   createdAt)
```

### 1.3 积分规则（POINT_RULES_V1）

- 题目审核通过（`verifiedAt` 由空落值）→ 给上传者 `createdBy ?? bank.ownerId` **+1 分/题**；`point_logs` 以 `refType='question-verify', refId=题id` 幂等，重复核实不重复发放；取消核实不回扣，重新核实也不再发放。
- 兑换题库：`exchangePoints > 0` 的私有题库可被任意登录用户兑换；事务内扣减 `users.points` + 写 `bank_unlocks` + 写 `point_logs(refType='bank-exchange')`；余额不足 400；重复兑换幂等。
- 权益扩展点：`point_logs.refType` 预留 `entitlement` 枚举（`points.ts` 导出 `ENTITLEMENT_TYPES`），本轮不实现具体权益。
- AI 补解析由贡献人免费触发，不扣积分。

## 2. 改动文件清单

### 后端 `backend/src`

| 文件 | 改动 | 对应需求 |
|---|---|---|
| `entities.ts` | 新增 5 实体 + 4 新列，注册进 `entities` 数组 | ①②③⑤ |
| `common.ts` | 新增 `canReadBank()`（含兑换解锁口径）、`POINT` 相关小工具 | ⑤ |
| `access.ts`（新） | `BankAccessService` + 全局 `AccessModule`：题库读权 = admin/所有者/shared/**已兑换解锁** | ⑤ |
| `points.ts`（新） | `PointsModule`：余额+明细、可兑换题库列表、兑换解锁（事务）、`awardQuestionVerifyPoints()` 幂等发放、`ENTITLEMENT_TYPES` 占位 | ⑤ |
| `banks.ts` | `createdBy` 写入（新增/导入）；`missingAnalysis` 筛选；`exchangePoints` 读写；核实接口接积分发放（行内+批量，事务）；访问判定改走 `BankAccessService`；题库列表含已解锁库 | ④⑤ |
| `ai.ts` | `POST /ai/fill-analysis`：贡献人触发、单题/批量、已有解析服务端 400 拒绝不覆盖、结果写 `analysis` + `analysisAiGenerated=1`（标注「AI 生成·待核实」） | ④ |
| `scan.ts`（新） | `ScanModule`：任务生命周期 + 上传/OCR 结果接收 + 结构解析（纯函数 `parseScanQuestions`/`parseScanAnalyses`/`matchAnalyses`/`mapRedMarksToQuestionNos`）+ 预览条目编辑 + 确认入库（事务：题目 `source=real-exam & verifiedAt=null & createdBy`、圈中题号进错题本、解析按题号挂接、对不上进人工确认） | ① |
| `uncertain.ts`（新） | `UncertainModule`：标记/取消（幂等）、批量落标记（练习/考试交卷带 `uncertain[]`、案例交卷带 `uncertainSubIndexes[]`）、待回看清单（题目+我的作答+正确答案+解析）、已掌握、SM-2 排期字段 | ② |
| `practice.ts` | 交卷 DTO 增加 `uncertain[]`（事务内落标记）；`history` 补 `usedSeconds`（endedAt-startedAt） | ②③ |
| `exams.ts` | 交卷 DTO 增加 `uncertain[]`（同上） | ② |
| `cases.ts` | 交卷 DTO 增加 `uncertainSubIndexes[]`（案例拿不准） | ② |
| `review.ts` | `/review/due` 并入到期未清除拿不准项（kind=uncertain）；`/review/answer` 同步推进拿不准项的 SM-2 排期 | ② |
| `stats.ts` | dashboard 增加 `uncertainCount`/`uncertainDue`（到期提醒） | ② |
| `auth.ts` | `/auth/me` 返回 `points` | ⑤ |
| `app.module.ts` | 注册 AccessModule/PointsModule/ScanModule/UncertainModule | ①②⑤ |
| `points.spec.ts`（新） | 发放幂等、明细、兑换扣分/不足拒绝/幂等解锁、解锁后访问、entitlement 占位 | ⑤ |
| `uncertain.spec.ts`（新） | 标记幂等、答对标记保留、已掌握退出队列、SM-2 排期、越权 404 | ② |
| `scan.spec.ts`（新） | 固定样例：结构解析、解析挂接/待人工确认、红笔圈题号映射、入库字段（real-exam+verifiedAt=null）、圈中进错题本、灰度提示、越权 403/404 | ① |
| `ai-fill-analysis.spec.ts`（新） | 贡献人/越权 403、已有解析 400 不覆盖、批量、AI 生成标注（stub fetch） | ④ |

### 前端 `frontend/src`

| 文件 | 改动 | 对应需求 |
|---|---|---|
| `views/Questions.vue` | 「缺解析」筛选；单题/批量「AI 补解析」（带「AI 生成·待核实」标识展示）；「扫描入库」入口 | ①④ |
| `views/ScanImport.vue`（新） | 扫描入库工作台：上传 PDF → pdf.js 逐页渲染 → tesseract.js(chi_sim) OCR → 红笔颜色过滤+圈形检测 → 预览校对（可编辑、低置信度标出、灰度提示「请用彩色扫描」+ 手动勾选错题号）→ 解析按题号挂接/待人工确认 → 确认入库；另留「粘贴识别文本」兜底通道（OCR 引擎不可用时走同一结构解析） | ① |
| `views/QuestionPlayer.vue` | 每题「拿不准」标记/取消（练习/考试通用），随交卷提交 | ② |
| `views/Practice.vue` | 提交携带 `uncertain[]`；结果页保留标记展示；练习记录/待回看入口 | ②③ |
| `views/Exams.vue` | 提交携带 `uncertain[]` | ② |
| `views/CaseWorkspace.vue` | 子问题「拿不准」标记，交卷携带 `uncertainSubIndexes[]` | ② |
| `views/LookBack.vue`（新） | 回看页双 tab：练习记录（列表：时间/范围/题量/正确率/用时 + 详情逐题回看）与待回看清单（我的作答/正确答案/解析 + 已掌握），数据按 userId 隔离 | ②③ |
| `views/Points.vue`（新） | 积分余额 + 明细 + 可兑换题库（扣分解锁） | ⑤ |
| `views/Banks.vue` | 题库「兑换积分」定价字段 + 兑换标识 | ⑤ |
| `views/Dashboard.vue` | 待回看到期提醒并入统计卡 | ② |
| `views/Layout.vue` / `router.ts` | 侧边导航「回看」「积分」挂载 | ②③⑤ |
| `utils/ocr.ts`（新） | pdf.js 渲染 + tesseract.js 识别 + 颜色过滤/圈形检测（红笔），纯前端工具 | ① |
| `package.json` | 新依赖：`pdfjs-dist`（Apache-2.0，PDF 渲染）、`tesseract.js`（Apache-2.0，OCR WASM）；替代方案：服务端 OCR 需引入 canvas 原生绑定，故采用浏览器端识别 | ① |

### 明确不做（按提示词）

具体权益内容、兑换商城花哨 UI/排行榜/社交、多用户共享题库协作、手写识别、拍照矫正、改 TXT/JSON 导入导出格式、PG 迁移/Docker/向量检索。

## 3. 验收对照

| 验收项 | 落点 |
|---|---|
| 1 扫描入库 | `scan.ts` + `ScanImport.vue`；入库 `source=real-exam & verifiedAt=null` 进「快审真题」；圈中题号入 `wrong_questions`；解析挂接 + 待人工确认；灰度提示 |
| 2 拿不准 | `uncertain.ts` + QuestionPlayer/CaseWorkspace；答对保留；待回看含作答/答案/解析；已掌握退出 SM-2 队列 |
| 3 练习记录 | `LookBack.vue` 复用 `GET /practice/history`、`GET /practice/sessions/:id`（按 userId 隔离，越权 404） |
| 4 AI 补解析 | `ai.ts fill-analysis` + Questions.vue 筛选/触发；已有解析 400 且不变 |
| 5 积分 | `points.ts` + banks 核实联动 + `Points.vue`；核实 +1 幂等；兑换扣分/不足拒绝 |
| 6 回归 | 后端 build + Jest 全过（含新增）、前端 build |

## 4. 实现记录（2026-10-20 完成）

### 4.1 交付内容

5 项功能全部按上文清单落地：① 扫描入库（`scan.ts` + `ScanImport.vue` + `utils/ocr.ts`，双通道：浏览器 OCR / 粘贴文本，人工预览编辑后 `confirm:true` 才写库，入库 `source=real-exam & verifiedAt=null` 进「快审真题」，红笔圈题号自动进错题本，灰度提示 + 手动错题勾选兜底，解析按题号挂接、对不上进待人工确认，低置信度标出不丢弃）；② 拿不准标记（`uncertain_marks`，练习/考试/案例三入口，答对保留，「已掌握」退出队列，未清除项并入 SM-2 排期与仪表盘提醒）；③ 练习记录（`LookBack.vue` 双 tab：练习记录逐题回看 + 待回看清单，userId 隔离）；④ AI 补解析（`POST /ai/fill-analysis`，「缺解析」筛选 + 单题/批量触发，已有解析一律 400 不覆盖，结果带「AI 生成·待核实」`analysisAiGenerated=1`，先生成完再统一落库，失败不留半成品）；⑤ 积分激励（`POINT_RULES_V1`：核实 +1/题幂等、兑换扣分解锁（事务）、`entitlement` 枚举占位、贡献人补解析免费）。

新表 5 张（`point_logs`/`bank_unlocks`/`uncertain_marks`/`scan_jobs`/`scan_job_items`）、新列 4 个（`users.points`、`questions.createdBy`、`questions.analysisAiGenerated`、`question_banks.exchangePoints`），均为纯增量；dev 环境随 `synchronize: true` 自动建表，无手工迁移步骤（生产迁移策略见 ADR-0002）。

新依赖（前端）：`pdfjs-dist` ^4.7.76（Apache-2.0，PDF 逐页渲染）、`tesseract.js` ^5.1.1（Apache-2.0，OCR WASM，chi_sim）；替代方案为服务端 OCR（需引入 canvas 原生绑定，部署复杂度高）或云 OCR API（扫描件外发违反私域数据约束），故采用浏览器端本地识别，扫描件不出本机。

### 4.2 验证结果

- 后端 `npm run build`（tsc）通过；Jest **17 套件 / 147 用例全过**（原 96 项回归 + 新增 points/uncertain/scan/ai-fill-analysis 与查询 DTO、bankName 映射、AI 错误脱敏回归用例）。
- 前端 `npm run build` 通过（chunk 体积告警为既有现象）。
- GUI 冒烟（admin / demo 实测）：仪表盘待回看卡与积分入口；积分页（规则提示/兑换/明细）；回看页双 tab（练习记录逐题详情、待回看 SM-2 到期时间与「已掌握」退出队列）；答题页「标记拿不准」可切换、答对保留；题目管理缺解析统计/筛选/单题与批量补解析对话框/扫描入库入口；题库兑换定价 0–100000 夹紧。
- 错误路径实测（curl + GUI）：AI 上游 401 时 `POST /ai/fill-analysis` 返回干净 502「AI 服务调用失败（HTTP 401），请检查服务端 AI 配置」，日志仅记 `WARN [AIClient] AI 调用失败 HTTP 401`，无上游正文；缺解析计数不变，确认失败不写库。

### 4.3 实现期间发现并修复的问题

1. `seed.ts` 正则字面量内嵌原始 CR 字节导致编译失败（`npm run seed` 从未成功跑过）→ 修复为 `/\r?\n/`，密码轮换恢复正常。
2. 查询 DTO 数字字段缺 `@Type(() => Number)`，query string 直达 `@IsInt()` 报 400 → 补齐（points/uncertain/scan jobs），并加字符串→数字转换与边界拒绝回归用例。
3. `getRawMany()` 别名映射错位（`b.name AS bankName` 读成 `r.b_name`，静默空列）→ 修复 practice 历史/详情、exams 列表、stats 仪表盘 3 处，补 bankName 回归用例。
4. AI 调用失败时 `AIClient` 把上游响应正文拼进错误消息，触发 Nest 500 且正文进普通日志 → `common.ts` 统一改为 502 干净错误（仅带 HTTP 状态码），网络/JSON 解析失败同样脱敏，`chatJSON` 不再回显模型原文；补 4 项脱敏回归 + 1 项「批量中途失败不落半成品」用例。

### 4.4 未验证项与风险

- 真实扫描件 OCR 识别质量未用真机扫描样本验收（测试以结构解析固定样例为主）；红笔圈形检测为启发式，误检/漏检时以预览页人工修正与手动错题勾选兜底。当前 `.env` 的 AI Key 被上游拒绝（401），补解析的成功路径仅以 stub 验证，换有效 Key 后建议实测一轮。
- 扫描入库的多页 PDF 大文件（>20 页）性能与内存未压测；`includeItemIds` 单次上限 1000。
- 积分仅覆盖「题目核实 +1」与「兑换扣分」两条规则，entitlement 为占位枚举；未实现积分回扣/过期/审计导出。
- 拿不准 SM-2 排期沿用 `review.ts` 同款算法（复用 `nextIntervalDays`/`dueDate`），未单独做遗忘曲线调参。
