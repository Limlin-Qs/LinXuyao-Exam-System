# 琳煦垚考试测评系统 — 项目状态盘点表

> 最后盘点时间：2026-09-03　｜　版本：v0.1.0 (MVP)　｜　许可证：MIT
> 本文档是**动态进度账本**，每完成一个里程碑在此更新；README 是静态介绍文档，两者不冲突。

---

## 1. 项目概览

| 项 | 值 |
|---|---|
| 核心目标 | 协助用户在短期内取得好考试成绩 |
| 远期目标 | AI 预测押题（数据底座已就绪） |
| 技术栈 | 后端 NestJS + TypeORM + SQLite（better-sqlite3）；前端 Vue3 + Vite + Element Plus + Pinia |
| 服务端口 | 后端 `:3000`（`/api`），前端 `:5173`（代理转发） |
| 运行状态 | ✅ 后端运行中　✅ 前端运行中 |
| 内置账号 | `admin/admin123`（管理员）、`demo/demo123`（普通用户） |

## 2. 后端模块清单（backend/src，15 文件 + 测试/脚本）

| 文件 | 职责 | 状态 |
|---|---|---|
| `main.ts` | 应用入口、全局前缀 `/api`、CORS、静态目录 | ✅ 已验证 |
| `app.module.ts` | 模块装配、TypeORM 连接、实体注册、数据初始化 | ✅ 已验证 |
| `entities.ts` | 全部数据实体（`Question.verifiedAt`、`DecisionCard.verifiedAt` 人工确认字段） | ✅ 已完成 |
| `common.ts` | JWT 策略、角色守卫、热度计算、答题结果统一落库 | ✅ 已验证 |
| `auth.ts` | 注册/登录/资料，JWT 签发 | ✅ 已验证 |
| `banks.ts` | 题库 CRUD + 导入 + AI 题人工确认（行内/批量 `verify`） | ✅ 已验证 |
| `practice.ts` | 练习会话（随机/顺序/错题/背题）+ 交卷判分 | ✅ 已验证 |
| `exams.ts` | 组卷（仅「非 AI 题 + 已确认 AI 题」）、计时、交卷评分、历史 | ✅ 已验证 |
| `cases.ts` | 案例题四阶段：作答→自评复盘→AI 分析，attemptNumber 二刷 | ✅ 已验证 |
| `cards.ts` | 架构决策训练卡：作答→揭示→复盘闭环，verifiedAt 人工确认门，私有隔离 | ✅ 已验证（TASK-009） |
| `review.ts` | 错题本、SM-2 间隔重复调度、复习日志 | ✅ 已验证 |
| `stats.ts` | 仪表盘统计、按题库热度统计 | ✅ 已验证 |
| `ai.ts` | 可插拔 AI 适配器（.env 优先）、AI 出题（同步题库计数）、押题分析（题池口径 v2：与组卷统一） | ✅ 已接真实 Key 联调 |
| `kb.ts` | 知识库：上传→分块→关键词检索（支持 txt/md/csv/json/pdf/docx，pdf-parse+mammoth 提取文字；向量化预留） | ✅ 已验证 |
| `seed.ts` | 种子数据（示例题库/题目/考试/账号） | ✅ 已验证 |
| `generate-baseline.ts`（脚本） | 按知识地图 D1-D9 批量调用 AI 生成基线题库（校验+去重+重试） | ✅ 已产出 100 题 |
| `generate-cards.ts`（脚本） | 从 ADR 幂等生成首批架构决策训练卡（source=adr，默认草稿待人工确认） | ✅ 已产出 13 张（TASK-009） |
| `backup.ts`（脚本） | TASK-015 在线备份 + 恢复校验（自动脱敏 AI Key，附 .json 清单） | ✅ 恢复演练通过 |
| `migrate-assets.ts`（脚本） | TASK-001 飞书学习资产迁移入库（AI 生成内容带待核实标注） | ✅ 已执行 |

## 3. 前端模块清单（frontend/src，13 页面 + 6 核心文件）

| 文件 | 职责 | 状态 |
|---|---|---|
| `main.ts` / `App.vue` / `router.ts` / `store.ts` / `api.ts` / `style.css` | 应用骨架、路由、登录态、API 客户端 | ✅ 已验证 |
| `views/Login.vue` | 登录/注册 | ✅ 已验证 |
| `views/Layout.vue` | 侧边导航 + 顶栏布局 | ✅ 已验证 |
| `views/Dashboard.vue` | 仪表盘（统计卡片 + 知识域掌握度 + 近 7 天趋势 + 近期记录） | ✅ 已验证 |
| `views/Banks.vue` | 题库列表/新建/删除 | ✅ 已验证 |
| `views/Questions.vue` | 题目管理 + 导入 + AI 题确认工作流（快审/筛选/批量确认/统计条） | ✅ 已验证 |
| `views/QuestionPlayer.vue` | 答题播放器（练习/考试共用，含计时） | ✅ 已验证 |
| `views/Practice.vue` | 练习配置 + 结果页 | ✅ 已验证 |
| `views/Exams.vue` | 考试列表/创建/作答/成绩 | ✅ 已验证 |
| `views/WrongBook.vue` | 错题本列表 | ✅ 已验证 |
| `views/Review.vue` | 智能复习（间隔重复队列） | ✅ 已验证 |
| `views/AiPanel.vue` | AI 助手（单题讲解/AI 出题/押题分析） | ✅ 已验证 |
| `views/KnowledgeBase.vue` | 知识库文档管理 + 检索 | ✅ 已验证 |
| `views/CardTrainer.vue` | 架构决策训练卡：列表/批量确认/作答→揭示→复盘/自建卡（TASK-009） | ✅ 已验证 |

## 4. 数据库表清单（18 张）

| 表 | 实体 | 用途 | 押题/远期价值 |
|---|---|---|---|
| `users` | User | 用户账号/角色 | — |
| `question_banks` | QuestionBank | 题库 | — |
| `questions` | Question | 题目（5 种题型） | — |
| `question_stats` | QuestionStat | **按日命中频次 + 热度分** | ⭐ 押题核心数据源 |
| `practice_sessions` / `practice_answers` | PracticeSession/Answer | 练习会话与作答 | 行为数据 |
| `wrong_questions` | WrongQuestion | 错题本 + 到期时间 | 个性化薄弱点 |
| `review_logs` | ReviewLog | SM-2 复习评分日志 | ⭐ 训练遗忘曲线 |
| `exams` / `exam_papers` / `exam_records` | Exam/Paper/Record | 考试组卷、试卷、成绩 | `predicted` 标记押题卷 |
| `ai_configs` / `ai_jobs` | AiConfig/AiJob | AI 配置与异步任务 | ⭐ RAG/押题任务扩展 |
| `kb_documents` / `kb_chunks` / `kb_vectors` | KbDocument/Chunk/Vector | 知识库分块与向量 | ⭐ RAG 接入点 |
| `decision_cards` / `decision_card_attempts` | DecisionCard/Attempt | 架构决策训练卡与作答复盘（TASK-009，私有） | 决策能力训练数据 |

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
- [x] 后端 `npm run build` + 52 个 Jest 测试通过；前端 `npm run build` 通过
- [x] 浏览器 GUI 实测确认工作流（统计联动、快审对话框、状态筛选、批量确认）
- [x] Vite 代理 → 后端全链路联通

## 6. 待办 / 演进路线（按优先级）

| 优先级 | 事项 | 说明 |
|---|---|---|
| P0 | TASK-006 用户执行基线测评 | 前置已就绪：人工确认 ≥75 题 → 75 题全真卷 + 2 案例 + 论文提纲（详见 docs/TASKS.md） |
| P1 | 真实向量检索 | 本地 `kb_vectors` 已建表，需接 embedding API 并实现余弦相似度 |
| P1 | 数据可视化（进阶） | 知识点掌握雷达图等；近 7 天趋势与薄弱域表已在 TASK-007 以纯 CSS 落地，暂不引入 ECharts |
| P2 | 多用户数据隔离完善 | 目前全局题库 + 个人错题；可扩展"共享题库"协作 |
| P2 | Docker 部署 + Nginx | 一键启动前后端 |
| P3 | 迁移 PostgreSQL | TypeORM 已兼容，改连接配置即可 |

## 7. 已知限制（MVP 边界）

1. AI 已接真实 Key（`backend/.env`），但 AI 生成题进入正式卷前必须人工确认（`verifiedAt` 闸门）；基线题库为 AI 生成口径，难度与真题或有偏差。
2. 知识库检索为**关键词匹配**，尚未启用向量相似度（表结构已预留）；PDF/DOCX 为文字型提取（pdf-parse/mammoth，MIT/BSD-2），扫描/图片型 PDF 不支持 OCR。
3. 简答题/填空题采用"参考答案要点对照"，未接入 AI 自动批改；案例 AI 分析仅供参考，不作为权威成绩。
4. 数据库默认 SQLite，生产需换 PG + 备份策略；本地开发依赖 `synchronize: true`。学习数据已有备份脚本（`npm run backup`，自动脱敏 AI Key，2026-09-03 完成恢复演练），但未做自动定时备份。
5. 暂无管理员后台（用户管理、题库审核），管理员与普通用户共用同一套界面。
6. `GET /api/cases` 分页参数缺省时返回 400（ParseIntPipe optional 兼容问题，前端始终传全参数故未暴露）。
7. ~~押题 `/api/ai/predict` 的题池未应用「已确认 AI 题」新口径~~ 已于 2026-09-03 修复：predict 题池口径 v2 与组卷统一（非 AI 题 + 已确认 AI 题），未确认 AI 题不进热度榜/知识点热度/押题卷，响应带 `poolVersion`/`excludedUnverified` 字段，固定样例测试见 `ai-predict.spec.ts`。
8. 案例题超时提交服务端仍接受且不标记超时（用时如实记录）；正式的截止强制与超时标记留给 v0.4 全真模拟（TASK-014）。
9. 案例复盘分数服务端无 @Max 上限（前端输入框已按子题上限约束）；案例作答页置于后台标签页时倒计时受浏览器节流变慢（服务端用时不受影响）。
10. 决策训练卡的人工确认动作对所有者展示答案（核对必需，确认弹窗已提示会影响首次盲测）；训练卡为纯私有数据，无共享机制（MVP 设计）。

## 8. 下一步建议

1. **执行 TASK-006 基线测评**：综合知识卷已完成（51/75·68%，薄弱五域已出）；剩余 ≥2 道案例题 + 论文提纲 + 按仪表盘薄弱域落实复习日程。
2. **TASK-009 人工确认**：在「决策训练」页逐张核对首批 13 张 ADR 训练卡后批量确认（≥10 张即满足验收），随后按 作答→复盘→二刷 闭环开始决策训练。
3. 仪表盘已可按薄弱域直达练习/复习（TASK-007）；下一步按建议日程执行 SM-2 复习并观察趋势，再按需启动 v0.4 全真模拟（TASK-014）。
4. 最后按需做部署（Docker），把系统交给真实用户使用。
