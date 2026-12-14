# 琳煦垚考试测评系统 — 项目状态盘点表

> 最后盘点时间：2026-12-14　｜　版本：v0.1.0 (MVP)　｜　许可证：MIT
> 本文档是**动态进度账本**，每完成一个里程碑在此更新；README 是静态介绍文档，两者不冲突。
> 产品线：`main` = 商业化线（琳煦垚考试测评），`innovation` = 创新提报线（智考通）；分支规则见 `docs/BRANCHING.md`。

---

## 1. 项目概览

| 项 | 值 |
|---|---|
| 核心目标 | 协助用户在短期内取得好考试成绩 |
| 远期目标 | AI 预测押题（数据底座已就绪） |
| 技术栈 | 后端 NestJS + TypeORM + SQLite（better-sqlite3）；前端 Vue3 + Vite + Element Plus + Pinia |
| 服务端口 | 后端 `:4007`（`/api`，端口取自 `backend/.env` 的 `PORT`），前端 `:4107`（代理转发到 4007） |
| 启动方式 | Windows 双击 `start-exam.bat`（后端 `npm run start:dev` + 前端 `npm run dev`，日志写入项目根的 `backend.log` / `frontend.log`）；`stop-exam.bat` 停止 |
| 运行状态 | ✅ 2026-12-14 后端可正常启动（此前被系统「智能应用控制」阻断的经过见 §7 第 16 条） |
| 验证基线 | 后端 `npm run build`：2026-12-14 通过；前端 `npm run build`：2026-12-09 通过。后端 Jest：**25 套件 / 197 用例**，2026-12-14 全过 |
| 内置账号 | `admin`（管理员）、`demo`（普通用户）；密码由 `INIT_ADMIN_PASSWORD` / `INIT_DEMO_PASSWORD` 环境变量设置（backend/.env），无默认密码 |

## 2. 后端模块清单（backend/src，21 个模块文件 + 11 个脚本 + 25 个测试套件）

| 文件 | 职责 | 状态 |
|---|---|---|
| `main.ts` | 应用入口、全局前缀 `/api`、CORS、全局 ValidationPipe、JSON/urlencoded 限额 50MB | ✅ 已验证 |
| `app.module.ts` | 模块装配（17 个领域模块）、TypeORM 连接（开发期 `synchronize: true`）、实体注册 | ✅ 已验证 |
| `entities.ts` | 全部数据实体（**30 张表**；`Question.verifiedAt`、`CaseQuestion.verifiedAt`、`EssayQuestion.verifiedAt`、`DecisionCard.verifiedAt` 人工确认字段；调优批次1 新增 5 表 + 4 增量列；调优批次2 `Question` 新增审核门 5 列 `rejectedAt/rejectReason/aiReviewFlag/aiReviewReason/aiReviewAt`；TASK-026 新增 `study_posts`；学习计划新增 `study_plans` / `study_tasks`） | ✅ 已完成 |
| `common.ts` | JWT 策略、角色守卫、热度计算、答题结果统一落库、真题准入闸门（`isExamPoolEligible`（批次2 收口 verifiedAt-only）/ `isCaseExamPoolEligible`）、`AIClient`（AI 调用失败统一 502 脱敏并带 模型@服务+key掩码 诊断）、`envAiClient()`/`aiEnvConfig()`（配置唯一来源 backend/.env） | ✅ 已验证 |
| `auth.ts` | 注册/登录/资料，JWT 签发；`/auth/me` 返回积分余额 | ✅ 已验证 |
| `access.ts`（调优批次1 新增） | `BankAccessService` 全局共享：题库读权 = admin/所有者/shared/**积分兑换解锁** | ✅ 已验证 |
| `banks.ts` | 题库 CRUD + 导入（DTO 校验 + 上限 + 来源白名单：普通 `import` / 真题 `real-exam`，TASK-020）+ 题目导出（JSON 无损 / TXT 互逆，TASK-019）+ 题目确认（无免审：任意来源行内/批量 `verify`，核实发放积分幂等）+ 打回（必填理由）/管理员跨库审核队列 `GET /banks/review/queue`（批次2 #11）+ `missingAnalysis` 筛选 + 兑换定价 `exchangePoints`（0–100000 夹紧） | ✅ 已验证 |
| `practice.ts` | 练习会话（随机/顺序/错题/背题，练习题池仅含已过审题）+ 交卷判分；交卷携带 `uncertain[]` 落拿不准标记；练习历史/详情（含 `bankName`） | ✅ 已验证 |
| `exams.ts` | 组卷（仅已过审题，`isExamPoolEligible`）、计时、交卷评分、历史；交卷携带 `uncertain[]` | ✅ 已验证 |
| `cases.ts` | 案例题作答→复盘→AI 分析；个人历史、错因聚合、二刷与仪表盘提醒；真题准入闸门（`POST /cases/verify`、`list` 支持 `source`/`verified` 过滤并返回 `poolEligible`）；交卷携带 `uncertainSubIndexes[]`；创建与核实仅管理员；列表与历史记录支持按 `subject` 过滤（TASK-023），FDE 主观题由本模块承载 | 🧪 TASK-018 浏览器端人工联调待确认（TASKS.md 状态 `review`）；闸门 5 项测试通过 |
| `essays.ts` | 论文训练（TASK-013）：套题分组、限时写作、草稿/提交冻结、逐条自评、AI 六维点评、版本历史、真题准入闸门；套题列表支持按 `subject` 过滤，创建与核实仅管理员 | ✅ 已验证（10 项测试 + 端到端冒烟） |
| `cards.ts` | 架构决策训练卡：作答→揭示→复盘闭环，verifiedAt 人工确认门，私有隔离 | ✅ 已验证（TASK-009） |
| `review.ts` | 错题本、SM-2 间隔重复调度、复习日志；到期队列并入未清除拿不准项，并排除未过审题 | ✅ 已验证 |
| `stats.ts` | 仪表盘统计（含待回看 `uncertainCount`/`uncertainDue` 提醒）、知识域掌握度（TASK-007）、岗位题库卡片（`GET /stats/bank-cards`，TASK-026）、按题库热度统计；`dashboard` / `domains` 支持 `bankId`（单库）与 `subject`（岗位）两种统计范围 | ✅ 已验证 |
| `ai.ts` | AI 适配器唯一来源 `backend/.env`（批次2 #12：状态只读/连通性测试/最近错误，DB 与前端覆盖链路已删除）、AI 出题（同步题库计数）、押题分析（题池口径 v2：与组卷统一）、AI 补解析（贡献人触发、已有解析 400 不覆盖、「AI 生成·待核实」标注、失败不落半成品）、AI 预审（批次2 #11：两级标记仅参考，`POST /ai/review-questions`） | ✅ 已验证（错误路径实测 + stub 测试） |
| `points.ts`（调优批次1 新增） | 积分：`POINT_RULES_V1`（核实 +1/题幂等）、明细、兑换解锁（事务扣分）、`ENTITLEMENT_TYPES` 占位 | ✅ 已验证 |
| `uncertain.ts`（调优批次1 新增） | 拿不准标记：标记/取消（幂等）、待回看清单、已掌握退出、SM-2 排期 | ✅ 已验证 |
| `scan.ts`（调优批次1 新增） | 扫描入库：任务生命周期 + 结构解析/解析挂接/红笔圈题号映射（纯函数）+ 预览编辑 + 确认入库（事务，`source=real-exam & verifiedAt=null`） | ✅ 固定样例测试通过；真机扫描件待样本验收 |
| `kb.ts` | 知识库：上传→分块→关键词检索（支持 txt/md/csv/json/pdf/docx，pdf-parse+mammoth 提取文字；向量化预留） | ✅ 已验证 |
| `study-posts.ts`（TASK-026 新增） | 账号级备考岗位：列表 / 添加（同账号同岗位幂等）/ 删除（只删学习入口，不触碰题库与学习历史） | ✅ 已验证（`study-posts.spec.ts` + HTTP 测试） |
| `study-plan.ts`（2026-11-27 新增） | 学习计划：计划 CRUD、周任务（单条 / 批量粘贴，逐条校验、事务写入）、勾选 / 跳过 / 备注、进度统计、本周摘要；按用户隔离 | ✅ 已验证（单元与 HTTP 测试共 15 项 + 手工流） |
| `seed.ts` | 种子数据（示例题库/题目/考试/账号） | ✅ 已验证 |
| `generate-baseline.ts`（脚本） | 按知识地图 D1-D9 批量调用 AI 生成基线题库（校验+去重+重试） | ✅ 已产出 100 题 |
| `generate-cards.ts`（脚本） | 从 ADR 幂等生成首批架构决策训练卡（source=adr，生成后人工确认） | ✅ 已产出并确认 13 张（TASK-009，2026-09-11） |
| `backup.ts`（脚本） | TASK-015 在线备份 + 恢复校验（自动脱敏 AI Key，附 .json 清单） | ✅ 恢复演练通过 |
| `migrate-assets.ts`（脚本） | TASK-001 飞书学习资产迁移入库（AI 生成内容带待核实标注） | ✅ 已执行 |
| `migrate-schema.ts`（脚本） | 执行 `src/migrations/` 下的本地 SQLite 迁移（`CreateStudyPosts`、`AssignArchitectSpecialSubjects`、`CreateStudyPlans`；索引已存在时跳过，可安全用于 synchronize 建表的开发库） | ✅ 2026-12-14 真实库副本实测通过（TASK-028）；真实库本身尚未执行过，需要登记迁移记录时可直接运行 |
| `migrate-review-gate.ts`（脚本） | 审核门存量回填（非 AI 非真题 → 已过审），不属于迁移体系 | ✅ 已在 dev 库执行（TASK-022） |
| `import-real-exams.ts`（脚本） | 综合知识真题 Markdown → 题库（幂等） | ✅ 已产出 3 套 225 题（TASK-020） |
| `import-real-exam-cases.ts`（脚本） | 案例分析真题入库（幂等，`DRY=1` 预演） | ✅ 已产出 30 道试题（TASK-020） |
| `import-real-exam-essays.ts`（脚本） | 论文真题入库（幂等，`DRY=1` 预演） | ✅ 已产出 24 个论题（TASK-020） |
| `import-fde-subjective.ts`（脚本） | FDE 评测卷主观题入库与参考答案 | ⚠ 历史脚本仍写旧 subject，重复执行会重复插入，勿再跑（见 TASK-026） |

## 3. 前端模块清单（frontend/src，20 个视图 + 5 个组件 + 2 个工具）

| 文件 | 职责 | 状态 |
|---|---|---|
| `main.ts` / `App.vue` / `router.ts` / `store.ts` / `api.ts` / `style.css` | 应用骨架、路由、登录态、API 客户端；`store.ts` 另含产品名 `APP_NAME`、考试线常量 `EXAM_LINES` / `DEFAULT_EXAM`、当前岗位 `currentPost` 与账号级岗位清单 | ✅ 已验证 |
| `views/Login.vue` | 登录/注册 | ✅ 已验证 |
| `views/Layout.vue` | 侧边导航（「备考 / 题库资产 / 数据与设置」三组折叠，折叠状态记忆）+ 顶栏；菜单项支持按考试线 `exams` 字段过滤（当前全部菜单全线显示） | ✅ 已验证 |
| `views/Dashboard.vue` | 仪表盘（统计卡片 + 岗位分组与题库卡片选择 + 知识域掌握度 + 近 7 天趋势 + 案例复盘遗漏统计 + 待回看到期提醒 + 本周学习计划摘要 + 快捷入口） | ✅ 已验证 |
| `views/Banks.vue` | 题库列表（按科目分组与筛选）/ 新建 / 删除 + 兑换积分定价（0–100000）；管理员可见架构师案例/论文专项题库入口 | ✅ 已验证 |
| `views/StudyPlan.vue`（2026-11-27 新增） | 学习计划页：计划卡片（考试倒计时、三科目进度）、周切换、任务勾选 / 跳过 / 行内备注、单条与批量粘贴添加；加载 / 空态引导 / 请求失败三态 | ✅ 已验证（手工流，副本库实测） |
| `views/CaseAdmin.vue` / `views/EssayAdmin.vue`（TASK-026 新增，仅管理员） | 架构师专项题库管理：案例题 / 论文题的新增、编辑、删除（复用 `/cases`、`/essays` 接口） | ✅ 构建 + 接口测试通过（`special-bank-admin.spec.ts`） |
| `views/Questions.vue` | 题目管理 + 导入（模板示例下载 + 来源选择：普通/真题）+ 题目导出 + AI 题/真题确认工作流（快审/筛选/批量确认/统计条）+ 「缺解析」筛选与单题/批量 AI 补解析 + 扫描入库入口 + 审核状态列与打回理由 | ✅ 已验证 |
| `views/QuestionPlayer.vue` | 答题播放器（练习/考试共用，含计时 + 每题「拿不准」标记/取消） | ✅ 已验证 |
| `views/Practice.vue` | 练习配置（岗位 → 题库、四种模式、知识域筛选、题量）+ 结果页（提交携带 `uncertain[]`）；内嵌案例分析 / 论文专项工作区（两者不再有独立路由） | ✅ 已验证 |
| `views/Exams.vue` | 考试列表/创建/作答/成绩（提交携带 `uncertain[]`） | ✅ 已验证 |
| `views/WrongBook.vue` | 错题本列表 | ✅ 已验证 |
| `views/Review.vue` | 智能复习（间隔重复队列） | ✅ 已验证 |
| `views/AiPanel.vue` | AI 助手（单题讲解/AI 出题/押题分析） | ✅ 已验证 |
| `views/KnowledgeBase.vue` | 知识库文档管理 + 检索 | ✅ 已验证 |
| `views/CardTrainer.vue` | 架构决策训练卡：列表/批量确认/作答→揭示→复盘/自建卡（TASK-009） | ✅ 已验证 |
| `components/CaseWorkspace.vue`（已移入 components） | 案例分析工作区：限时作答/得分点复盘/遗漏类型/AI 分析/二刷历史 + 子问题「拿不准」（TASK-008/018） | ✅ 已验证（TASK-008 联调） |
| `components/EssayWorkspace.vue`（已移入 components） | 论文训练工作台：套题列表/限时写作/草稿自动保存/提交冻结/提纲解锁/逐条自评/AI 六维点评/历史记录（TASK-013） | ✅ 已验证（构建 + 端到端冒烟） |
| `views/ScanImport.vue`（调优批次1 新增） | 扫描入库工作台：PDF 上传 → 浏览器 OCR（pdfjs-dist + tesseract.js chi_sim）/粘贴文本双通道 → 红笔圈题号检测、灰度提示 → 预览人工校对（可编辑、低置信度标出）→ 确认入库（快审真题流） | ✅ GUI 冒烟；真机扫描样本待验收 |
| `views/ReviewQueue.vue`（调优批次2 新增） | 管理员题目审核队列：状态/AI 预审/来源/题库筛选，详情查看、通过、打回（必填理由）、批量通过、手动 AI 预审（≤20） | ✅ 构建 + 接口真机验证（dev 库 150 待审真题可见） |
| `views/LookBack.vue`（调优批次1 新增） | 回看页双 tab：练习记录（列表 + 逐题回看）与待回看清单（我的作答/正确答案/解析 + 已掌握） | ✅ 已验证 |
| `views/Points.vue`（调优批次1 新增） | 积分余额 + 明细 + 可兑换题库（扣分解锁） | ✅ 已验证 |
| `utils/ocr.ts`（调优批次1 新增） | pdf.js 渲染 + tesseract.js 识别 + 红笔颜色过滤/圈形检测，纯前端 | ✅ 构建通过 |
| `components/AnswerFeedback.vue`（调优批次2 新增） | 判分反馈共享组件（题干 / 全部选项 / 我的作答 / 正确答案 / 解析），练习、考试、复习、回看四处复用 | ✅ 已验证 |
| `components/DataTable.vue`（TASK-024 新增） | `el-table` 包装：三态排序 / 最大值高亮 / 长表折叠；已接入 ReviewQueue、Points、Exams、LookBack、Questions | ✅ 构建通过；GUI 交互验收无留存记录 |
| `components/EmptyState.vue`（TASK-024 新增） | 统一空状态（图标 + 情境化文案 + 可选主操作按钮） | ✅ 已验证 |
| `utils/week.ts`（2026-11-27 新增） | ISO 周工具（`isoWeekKey` / `weekMonday` / `shiftWeekKey`），与后端同算法 | ✅ 已验证（`study-plan.spec.ts` 边界值） |

## 4. 数据库表清单（30 张）

| 表 | 实体 | 用途 | 押题/远期价值 |
|---|---|---|---|
| `users` | User | 用户账号/角色；`points` 积分余额（调优批次1） | — |
| `question_banks` | QuestionBank | 题库；`exchangePoints` 兑换定价（调优批次1） | — |
| `questions` | Question | 题目（5 种题型）；`createdBy` 贡献人、`analysisAiGenerated` AI 解析标识（调优批次1） | — |
| `question_stats` | QuestionStat | **按日命中频次 + 热度分** | ⭐ 押题核心数据源 |
| `practice_sessions` / `practice_answers` | PracticeSession/Answer | 练习会话与作答 | 行为数据 |
| `wrong_questions` | WrongQuestion | 错题本 + 到期时间 | 个性化薄弱点 |
| `review_logs` | ReviewLog | SM-2 复习评分日志 | ⭐ 训练遗忘曲线 |
| `exams` / `exam_papers` / `exam_records` | Exam/Paper/Record | 考试组卷、试卷、成绩 | `predicted` 标记押题卷 |
| `ai_configs` / `ai_jobs` | AiConfig/AiJob | **惰性表**：AI 配置已改为只读 `backend/.env`，代码不再读写 `ai_configs`；异步任务未启用 | ⭐ RAG/押题任务扩展 |
| `kb_documents` / `kb_chunks` / `kb_vectors` | KbDocument/Chunk/Vector | 知识库分块与向量 | ⭐ RAG 接入点 |
| `case_questions` / `case_records` | CaseQuestion/CaseRecord | 案例题（背景+子问题+参考得分点）与作答复盘（TASK-008；真题闸门 `verifiedAt`） | 案例训练数据 |
| `essay_questions` / `essay_records` | EssayQuestion/EssayRecord | 论文题（论题+写作要求+参考提纲）与不可变作答记录（TASK-013；真题闸门 `verifiedAt`） | 论文训练数据 |
| `decision_cards` / `decision_card_attempts` | DecisionCard/Attempt | 架构决策训练卡与作答复盘（TASK-009，私有） | 决策能力训练数据 |
| `point_logs` / `bank_unlocks` | PointLog/BankUnlock | 积分明细（核实/兑换/entitlement 占位，幂等键）与兑换解锁记录（调优批次1） | 激励与权益扩展点 |
| `uncertain_marks` | UncertainMark | 拿不准标记：作答快照 + SM-2 排期 + 已掌握退出（调优批次1） | ⭐ 薄弱点信号 |
| `scan_jobs` / `scan_job_items` | ScanJob/ScanJobItem | 扫描入库任务与条目（OCR 原文/结构化/置信度/红笔圈题号/解析挂接，调优批次1） | 真题批量入库通道 |
| `study_posts` | StudyPost | 账号级备考岗位（学习入口，`(userId, subject)` 唯一；TASK-026） | — |
| `study_plans` / `study_tasks` | StudyPlan/StudyTask | 学习计划与周任务（ISO 周 `weekKey`、科目 `subjectArea`、状态与完成时间；`targetType`/`targetId` 预留） | 备考节奏数据 |

## 5. 已验证的功能链路（端到端实测）

- [x] 登录/注册 → JWT 鉴权
- [x] 题库列表 → 练习启动（4 种模式）→ 交卷判分 → 错题自动入库
- [x] 新错题 → 立即进入复习队列 → 复习作答 → SM-2 调度（到期时间推移）
- [x] 考试：组卷 → 开始 → 交卷 → 评分/是否通过 → 历史记录
- [x] 押题分析：`/api/ai/predict`（热度题 + 知识点热度聚合；2026-09-03 起题池口径 v2 与组卷统一：未确认 AI 题不进热度榜/知识点热度/押题卷，押题卷分值与试卷自洽）
- [x] 知识库 PDF/DOCX 链路（2026-09-03 实测）：上传 sample.pdf → 提取 20213 字 → 分块 47 块 → 关键词检索命中 → 删除清理；损坏文件返回 400 且不落库
- [x] AI 批量生成 → 校验去重 → 入库（generate-baseline.ts，真实 Key 产出 100 题）
- [x] AI 题人工确认（快审/行内/批量）→ 组卷池准入 → 建卷/开考/交卷（含未确认被拒、确认后放行）
- [x] 案例分析工作区（TASK-008 联调实测）：限时作答/服务端计时/到时自动提交 → 得分点勾选复盘 + 遗漏类型 → AI 分析独立页（mock 验证）→ 二刷 attemptNumber 与历史比较
- [x] 学习仪表盘改版（TASK-007 联调实测）：`GET /api/stats/domains` 按知识域（tags[0] 口径）输出个人掌握度（练习+考试快照重算，待判不计入判分率）/覆盖率/复发/到期/交互热度（站内口径，与掌握度分开命名）；近 7 天趋势 + 累计（样本量随行）；仪表盘薄弱域排序展示 → “练此域”携带 `?domain=` 直达练习（`POST /api/practice/start` 支持 domain 筛选并收敛为 DTO + class-validator）→ 提交后统计实时回写；“去复习”按到期数禁用/跳转
- [x] 架构决策训练卡闭环（TASK-009 联调实测）：ADR 首批 13 张草稿入库 → 所有者核对（草稿全文可见）→ 批量人工确认 → 作答（选方案+写理由，作答前服务端剥离答案字段）→ 揭示决策/取舍/重新评估条件 → 遗漏类型复盘（仅一次）→ 二刷对比一致性；未确认卡不可作答，跨用户访问一律 404
- [x] 后端 `npm run build` + Jest 测试通过（2026-10-10：96 项，含 TASK-019 导入/导出用例、TASK-020 真题来源导入用例、案例/论文真题闸门用例与 `essays.spec.ts` 10 项）；前端 `npm run build` 通过
- [x] 题目导入来源闸门（TASK-020，2026-10-10）：导入可选 `source=import|real-exam`，来源白名单归一化（非法回退 `import`），导入一律不写 `verifiedAt`；未核实真题不进正式组卷/押题、练习不受限（`banks-import-export.spec.ts` 2 项 + `real-exam-gate.spec.ts` 6 项）
- [x] 案例/论文真题入库（TASK-020 扩展，2026-10-10）：案例分析 6 套（2020–2025 下，30 道试题/94 子问）与论文 6 套（24 论题）解析入库，全部 `source=real-exam & verifiedAt=null`；案例闸门 `isCaseExamPoolEligible` + `POST /cases/verify` + `list` 过滤（`cases-real-exam-gate.spec.ts` 5 项）；论文模块 `essays.ts` 端到端冒烟通过（含 403 越权拒绝）
- [x] 论文训练工作流（TASK-013，2026-10-10）：套题分组 → 限时写作（服务端计时、草稿自动保存）→ 提交冻结 → 提纲解锁 → 逐条自评（不可重复覆盖）→ AI 六维点评（不覆盖原稿）；作答记录按用户隔离
- [x] 真题解析与入库脚本（TASK-020，2026-10-10）：`backend/src/import-real-exams.ts`（`npm run import-real-exams`）支持 2025 风格共享题干（`###` 子节）与 2024 风格"仅选项"跟随题；3 套真题（2024 下/2025 上/2025 下）共 225 题入库（来源 GitHub `YoungHong1992/ruankao-senior-architecture-designer` 清洗版，CC BY-SA 4.0）；5 选项题修正（2025 下第 59 题）；源 MD 在 `backend/data/real-exams-source/`（`.gitignore`）；2024 上半年（用户淘宝纸质版，自行走导入弹窗）与 2026 上半年（仓库无真题仅有模拟卷）待用户处理；逐题人工核实待用户在"快审真题"中执行
- [x] 题目导入/导出闭环（TASK-019，2026-10-10 自动化验证，浏览器 GUI 人工联调待执行）：TXT/JSON 模板示例下载 → 粘贴导入；JSON 导出 → 回灌导入 round-trip 字段无损；TXT 导出与导入解析互逆；非所有者导入 403 / 不可见库导出 404 / 共享库读者可导出；单次导入 ≤1000 题、单库导出 ≤5000 题；顺手修复 TXT 导入判断/简答题推断死代码（此前无选项题一律误判为单选）
- [x] 浏览器 GUI 实测确认工作流（统计联动、快审对话框、状态筛选、批量确认）
- [x] Vite 代理 → 后端全链路联通
- [x] 调优批次1 五项功能（2026-10-20）：① 扫描入库（浏览器 OCR/粘贴双通道、人工预览确认后入库 `source=real-exam & verifiedAt=null`、红笔圈题号进错题本、解析按题号挂接/待人工确认、灰度提示+手动兜底）② 拿不准标记（三入口、答对保留、已掌握退出、并入 SM-2 与仪表盘提醒）③ 练习记录（回看页逐题详情，userId 隔离）④ AI 补解析（缺解析筛选、已有解析 400 不覆盖、「AI 生成·待核实」、失败不落半成品）⑤ 积分（核实 +1 幂等、兑换扣分解锁事务、明细页、entitlement 占位）；设计要点、规则口径与实现记录见 `docs/TASKS.md` TASK-021
- [x] 后端回归（2026-10-20）：`npm run build` 通过，Jest **17 套件 / 147 用例全过**（96 项既有 + points/uncertain/scan/ai-fill-analysis 新用例 + 查询 DTO 数字转换、bankName 映射、AI 错误脱敏、批量失败不落半成品回归）；前端 `npm run build` 通过
- [x] 调优批次1 GUI 冒烟（2026-10-20）：仪表盘待回看卡/积分入口、积分页、回看页双 tab（含已掌握退出队列）、答题页拿不准标记、题目管理缺解析筛选/补解析对话框/扫描入库入口、兑换定价夹紧；AI 上游 401 实测返回干净 502（toast 展示友好错误，日志仅记状态码，缺解析计数不变）
- [x] 调优批次2 六项（2026-10-21，记录见 `docs/TASKS.md` TASK-022）：① #9 答题反馈回显选项文本（共享 `AnswerFeedback.vue`，练习/考试/复习/回看四处统一：题干+全选项+我的作答/正确答案/解析）② #7/#8 首页待回看双口径 `uncertainCount`/`uncertainDue` + 卡片可点击跳转回看页待回看 tab ③ #12 AI 配置收敛：唯一来源 `backend/.env`（AI_API_KEY/AI_BASE_URL/AI_MODEL），删除 DB 与前端覆盖链路，状态页只读展示 + 连通性测试 + 最近错误，错误信息带模型@服务与 key 掩码尾号 ④ #10 题目管理页排版（两行头部/横向统计/收纳工具栏，纯排版无逻辑改动）⑤ #11 题目审核门（无免审：所有来源入库即待审，`verifiedAt`-only 统一练习/组卷/押题准入；打回必填理由、修改自动回队、积分幂等；管理员审核队列页 `ReviewQueue.vue`；AI 预审两级标记仅参考，扫描入库自动触发+手动批量）⑥ #6 AI 讲解 401 结案：旧进程未加载新配置所致，重启后恢复，无代码变更（#12 已铲除 DB 覆盖链路避免复发）
- [x] 后端回归（2026-10-21，调优批次2）：`npm run build` 通过，Jest **19 套件 / 165 用例全过**（新增 review-gate 9 例、ai-config 7 例、stats 待回看双口径、practice 反馈回显；存量 fixture 按迁移语义补 `verifiedAt`）；前端 `npm run build` 通过；`migrate-review-gate.ts` 已在 dev 库执行（待审 150 均为真题、回填 0、已过审 206）；审核队列/练习闸门/未登录 401 已真机验证
- [x] 学习计划模块（2026-11-27，副本库实测）：登录 → 建计划（考试倒计时）→ 批量粘贴一周任务 → 勾选完成（总进度与科目条联动）→ 总览显示本周摘要并可跳转 → 周切换；加载 / 空态引导 / 请求失败三态齐备；demo 账号看不到 admin 的计划
- [x] 后端回归（2026-11-27）：`npm run build` 通过，Jest **24 套件 / 194 用例全过**（含学习计划单元与 HTTP 测试 15 项）；前端 `npm run build` 通过
- [x] 后端回归（2026-12-14）：`npm run build` 通过，Jest **25 套件 / 197 用例全过**（新增 `migrations.spec.ts` 迁移链路 3 项）
- [x] 结构迁移入口（2026-12-14，真实库副本实测）：`npm run migrate:schema` 三个迁移全部执行；「先迁移后启动」与「先启动后端（synchronize 建表）再迁移」两种时序均无报错、无重复索引。此前该入口在 synchronize 建表的库上一开始就失败（TASK-028）

已上线（有提交记录且代码核对在位，但没有端到端实测记录；对应任务在 TASKS.md 中为 `review`）：

- 批次 A：侧边栏三组折叠、两处上传限制提示、扫描入库预期文案（2026-10-21，`8f30c06` / `b511737` / `96487fa`，TASK-027）
- 题库页按科目分组与筛选（2026-10-29，`3221cdc`）
- 我的考试切换器最小批（2026-10-29，`e87f4c9`；选择层级后由 TASK-026 上提为岗位，侧边栏切换器已移除）
- 表格交互三件套、统一空状态、两处骨架屏（2026-10-30，`ba07777`，TASK-024）
- 岗位分组与题库卡片选择、双产品线（2026-11-10，TASK-026）

## 6. 待办 / 演进路线（按优先级）

| 优先级 | 事项 | 说明 |
|---|---|---|
| P0 | TASK-006 用户执行基线测评 | 综合知识与首篇论文提纲已完成；还需完成至少 2 道案例并落实薄弱域复习日期（详见 docs/TASKS.md） |
| P0 | 案例/论文真题人工核实 | 30 道案例 + 24 个论文论题均为 `source=real-exam & verifiedAt=null`；在案例/论文列表按「真题·待核实」核对后调 `POST /cases/verify`、`POST /essays/verify`（练习不阻塞） |
| P1 | 补录 GUI 验收 | TASK-023 / TASK-024 / TASK-027 现为 `review`，缺端到端实测记录；通过后改为 `verified` |
| P1 | TASK-018 案例历史详情与案例错因本 | 四阶段已实现：历史详情、流程续接、错因聚合/二刷、仪表盘提醒；浏览器端完整人工联调待确认 |
| P1 | TASK-025 状态矩阵 + 设计 token | 需求池：核心页面补齐加载/空/失败/无权限等状态，统一 CSS 变量换肤（`DataTable.vue` 的高亮色已做成变量） |
| P1 | TASK-013 完成限时全文 | 论文工作流（写作/自评/AI 点评/版本历史）已上线，待用户完成至少 4 篇 120 分钟限时全文 |
| P1 | 真实向量检索 | 本地 `kb_vectors` 已建表，需接 embedding API 并实现余弦相似度 |
| P1 | 数据可视化（进阶） | 知识点掌握雷达图等；近 7 天趋势与薄弱域表已在 TASK-007 以纯 CSS 落地，暂不引入 ECharts |
| P2 | 多用户数据隔离完善 | 目前全局题库 + 个人错题；可扩展"共享题库"协作 |
| P2 | Docker 部署 + Nginx | 一键启动前后端 |
| P3 | 迁移 PostgreSQL | 需补按环境加载的数据源、全量迁移与数据搬迁，不是只改连接配置（ADR-0002） |

## 7. 已知限制（MVP 边界）

1. AI 已接真实 Key（`backend/.env`），但 AI 生成题进入正式卷前必须人工确认（`verifiedAt` 闸门）；基线题库为 AI 生成口径，难度与真题或有偏差。
2. 知识库检索为**关键词匹配**，尚未启用向量相似度（表结构已预留）；PDF/DOCX 为文字型提取（pdf-parse/mammoth，MIT/BSD-2）。扫描/图片型 PDF 不进知识库，但可走「扫描入库」通道（调优批次1）：浏览器端 pdfjs-dist + tesseract.js(chi_sim) 本地识别，识别质量以预览人工校对兜底，扫描件不出本机；红笔圈题号检测为启发式，真机扫描样本待验收。
3. 简答题/填空题采用"参考答案要点对照"，未接入 AI 自动批改；案例 AI 分析仅供参考，不作为权威成绩。
4. 数据库默认 SQLite，生产需换 PG + 备份策略；本地开发依赖 `synchronize: true`。学习数据已有备份脚本（`npm run backup`，自动脱敏 AI Key，2026-09-03 完成恢复演练），但未做自动定时备份。2026-11 起有 3 个增量迁移（`npm run migrate:schema`），基础表仍无迁移（ADR-0002）。
5. 管理员专属页面目前有「题目审核」（调优批次2 #11）与「案例题库管理 / 论文题库管理」（架构师专项，2026-11-10）；用户管理、全局配置等仍与普通用户共用界面（角色由服务端守卫校验）。
6. TASK-018 已实现案例历史、继续复盘、AI 点评防覆盖、遗漏类型筛选、错因聚合、二刷与仪表盘提醒；自动测试与构建已通过；浏览器端完整人工联调仍待确认（TASKS.md 状态为 `review`）。
7. ~~押题 `/api/ai/predict` 的题池未应用「已确认 AI 题」新口径~~ 已于 2026-09-03 修复：predict 题池口径 v2 与组卷统一（非 AI 题 + 已确认 AI 题），未确认 AI 题不进热度榜/知识点热度/押题卷，响应带 `poolVersion`/`excludedUnverified` 字段，固定样例测试见 `ai-predict.spec.ts`。
8. 案例题超时提交服务端仍接受且不标记超时（用时如实记录）；正式的截止强制与超时标记留给 v0.4 全真模拟（TASK-014）。
9. 案例复盘分数服务端无 @Max 上限（前端输入框已按子题上限约束）；案例作答页置于后台标签页时倒计时受浏览器节流变慢（服务端用时不受影响）。
10. 决策训练卡的人工确认动作对所有者展示答案（核对必需，确认弹窗已提示会影响首次盲测）；训练卡为纯私有数据，无共享机制（MVP 设计）。
11. TXT 题目导出为有损格式：不保留难度/标签，填空题再导入会退化为简答题（界面已引导 JSON 为推荐格式）。回灌导入的来源：JSON 题内 `source` 优先（`real-exam` 真题保持受闸门约束），无来源标记的题（TXT 导入、AI 生成题）回退为 `import`；导入一律不写 `verifiedAt`，AI 生成题与真题均需重新人工确认/核实才可进正式卷（TASK-020）。
12. 论文训练（TASK-013）：参考提纲默认隐藏、提交后可见（与案例「得分点」同口径）；论文为主观题，系统只提供写作要求/提纲/AI 点评，**不产生权威分数**，自评分为用户主观填写；AI 点评单独存储且不可覆盖，只点评不改写正文。当前 24 个真题论题均为回忆版、`verifiedAt=null`，人工核实前仅作练习材料。
13. 案例/论文真题当前不参与综合知识组卷与押题（`exams.ts`/`ai.ts` 仅查 `Question` 表）；`isCaseExamPoolEligible` 闸门为未来「案例/论文抽取进正式训练池」预留统一接口，现用于列表标注与准入判定。
14. 调优批次1 范围边界：积分仅「核实 +1」与「兑换扣分」两条规则（`POINT_RULES_V1`），entitlement 为占位枚举；拿不准排期复用 `review.ts` 同款 SM-2 未单独调参；AI 补解析成功路径以 stub 测试验证，换有效 Key 后建议实测一轮（批次2 时 Key 已恢复可用：#6 的 401 为旧进程未加载新配置，重启即恢复）。
15. 调优批次2 #11 审核门口径：无免审——新入库题目（手工/导入/扫描/真题/AI）一律待审，不进练习题池/组卷/押题；存量非 AI 非真题已由 `migrate-review-gate.ts` 回填为已过审，存量真题（150 题）与 AI 题保持待审等待人工过审。案例题/论文题沿用批次一各自的「真题/AI 需核实」闸门（`isCaseExamPoolEligible`），未纳入统一审核门（如需统一另立批次）。复习作答队列（`review.due`）同步排除未过审题，但错题本列表仍展示历史记录。
16. **智能应用控制与本机运行环境**：Windows「智能应用控制」会拦截未签名的原生模块 `better_sqlite3.node`，2026-12-09 曾因此导致后端启动、Jest 与备份/迁移/入库脚本全部不可用。该策略现已关闭（2026-12-14 确认），本机可正常运行。自签名证书不能解决此问题——智能应用控制只认受信任提供方签发的证书；在其他开启该策略的机器上仍会遇到。
17. **迁移覆盖不全**：`backend/src/migrations/` 仅 3 个增量迁移，其余 27 张表依赖 `synchronize: true`；无 PostgreSQL 数据源与全量初始迁移（ADR-0002）。
18. **学习计划**：`targetType` / `targetId` 为预留字段，未与练习、错题、论文联动；只有周视图，无日历视图与移动端适配；考试日期不限制为未来日期。
19. **题库删除未包事务**：`banks.remove` 先删题目再删题库，两条语句不在同一事务内，第二步失败会留下空壳题库（与 AGENTS.md「多表写入应使用事务」不一致，待修）。
20. **题库存量 `questionCount` 可能与实际题数不一致**：题库列表接口（`banks.list`）与积分兑换列表返回的是存量字段，详情接口（`banks.get`）才是实时统计；2026-12-14 只读核对真实库，题库 id 3 存量为 8、实际 12 行。新建题、AI 生成、扫描入库、真题导入等路径都有回写计数的代码，这条漂移的成因未追查。

## 8. 下一步建议

1. **补录 GUI 验收**：按 TASKS.md 中 TASK-023 / TASK-024 / TASK-027 的验收项做一轮端到端实测，通过后把状态改为 `verified`。
2. **人工验收 TASK-018**：从仪表盘依次核对待复盘入口、历史继续复盘、已有/缺失 AI 点评、遗漏类型筛选、案例错因本和二刷链路；通过后把任务从 `review` 调整为 `verified`。
3. **核实案例/论文真题**：在案例/论文列表按「真题·待核实」逐条核对题面与参考要点，核实后调用 `POST /cases/verify`、`POST /essays/verify`；核实前仅作练习材料（练习不阻塞）。
4. **按学习计划推进训练**：学习计划页可按周安排任务，结合 TASK-006 剩余基线项与 TASK-009 实际训练执行。
5. **按需推进 TASK-025**（状态矩阵 + 设计 token）与生产化准备（全量迁移、PostgreSQL 数据源、定时备份，见 ADR-0002）。
6. 最后按需做部署（Docker），把系统交给真实用户使用。
