# 琳煦垚考试测评系统 — 架构与数据设计

## 1. 总体架构

```
┌─────────────────────────────────────────────────────────────┐
│  前端 Vue3 + Element Plus（/api 代理）                        │
│  登录 · 仪表盘 · 题库 · 练习 · 考试 · 错题 · 复习 · AI · 知识库 │
└──────────────────────────┬──────────────────────────────────┘
                           │ REST (JWT)
┌──────────────────────────▼──────────────────────────────────┐
│  NestJS 后端（模块化，按领域拆分）                             │
│  Auth ─ Users ─ Banks(题库/题目) ─ Practice ─ Exams          │
│  Review(错题/间隔重复) ─ Stats(统计/热度)                      │
│  AI(可插拔适配器) ─ KB(知识库/RAG)                            │
└──────────────────────────┬──────────────────────────────────┘
                           │ TypeORM
┌──────────────────────────▼──────────────────────────────────┐
│  SQLite（仅本地开发/演示） / PostgreSQL（生产，见 ADR-0002）    │
│  users · question_banks · questions · practice_* · exams_*   │
│  wrong_questions · review_logs · question_stats · ai_* · kb_* │
└─────────────────────────────────────────────────────────────┘
```

后端采用「模块 = Service + Controller + Module」的单文件模块化组织（`src/*.ts`），每个模块对应一个业务域，职责清晰、便于替换与扩展：

| 文件 | 职责 |
|---|---|
| `entities.ts` | 全部 ORM 实体（数据模型落地） |
| `common.ts` | JWT 守卫、角色守卫、判分引擎、间隔重复调度、AI 客户端、热度计算 |
| `auth.ts` | 注册 / 登录 / 当前用户 |
| `banks.ts` | 题库与题目 CRUD、TXT/JSON 批量导入解析（DTO 校验 + 数量上限）、题目导出（JSON 无损 / TXT 与导入互逆） |
| `practice.ts` | 练习会话、即时判分、结果落库 |
| `exams.ts` | 组卷（按题型随机）、考试计时、交卷评分 |
| `review.ts` | 错题本、SM-2 间隔重复调度 |
| `stats.ts` | 学习总览、题目热度、知识点热度 |
| `ai.ts` | AI 配置、单题讲解、AI 出题、押题分析 |
| `kb.ts` | 知识库上传、分块、检索 |

## 2. 数据模型（ER 设计）

```mermaid
erDiagram
    users ||--o{ question_banks : "owner"
    users ||--o{ practice_sessions : "runs"
    users ||--o{ wrong_questions : "owns"
    users ||--o{ exam_records : "takes"
    users ||--o{ review_logs : "logs"
    users ||--o{ kb_documents : "uploads"

    question_banks ||--o{ questions : contains
    question_banks ||--o{ question_stats : aggregates
    questions ||--o{ practice_answers : answered_in
    questions ||--o{ wrong_questions : "wrong_entries"
    questions ||--o{ question_stats : stats
    questions ||--o{ exam_papers : "in_paper"

    practice_sessions ||--o{ practice_answers : has
    exams ||--o{ exam_papers : composed_of
    exams ||--o{ exam_records : generates
    exams ||--o{ ai_jobs : "predicted_by"

    kb_documents ||--o{ kb_chunks : split_into
    kb_chunks ||--o{ kb_vectors : embedded_by
```

| 实体 | 关键字段 | 设计意图 |
|---|---|---|
| `users` | username / password(bcrypt) / role | admin 与普通用户 |
| `question_banks` | name / subject / visibility(私有/共享) / tags | 题库维度 |
| `questions` | type(单选/多选/判断/填空/简答) / optionsJson / answer / analysis / difficulty / tags / aiGenerated | 题目统一模型，主观题与客观题并存 |
| `question_stats` | totalAttempts / correctCount / dailyJson / heatScore | **押题核心数据源**：按日命中频次 + 时间衰减热度 |
| `practice_sessions` / `practice_answers` | mode / score / isCorrect | 练习会话与作答明细 |
| `wrong_questions` | wrongCount / mastered / reviewCount / lapses / dueAt | 错题本 + 间隔重复状态机 |
| `review_logs` | rating(0-5) | 复习评分日志，远期可做个性化调度 |
| `exams` / `exam_papers` | configJson(题型组卷配置) / predicted | 考试与随机组卷 |
| `exam_records` | snapshotJson(试卷快照) / answersJson / score | 交卷后可完整还原试卷与作答 |
| `ai_configs` | provider / baseUrl / apiKey / model | 可插拔 AI 服务配置 |
| `ai_jobs` | type / status / resultJson | 远期异步 AI 任务（出题/押题） |
| `kb_documents` / `kb_chunks` / `kb_vectors` | content / seq / vectorJson | 知识库 → 分块 → 向量 三层，RAG 底座 |

## 3. 判分与热度逻辑

- **客观题自动判分**（`grade()`）：单选/判断比对、多选集合比对、填空按 `|` 分槽比对；简答返回 `null` 待人工/AI 判分。
- **热度模型**（`calcHeat()`）：`heat = Σ(当日命中数 × 0.85^天数龄) × 8`，越近期命中权重越高，0-100 分。
- 练习、考试、复习三处作答统一走 `recordOutcome()`：更新 `question_stats`（押题数据源）并同步错题本，避免逻辑散落。

## 4. 间隔重复（SM-2 简化版）

```
复习间隔：1 → 2 → 4 → 7 → 15 → 30 → 60 天
评分>=4：mastered 计数+1，间隔翻倍
评分=3 ：重置为基准间隔
评分<=2：lapses+1，reviewCount 回退，明日再看
连续 2 次评分>=4 → 标记已掌握（错题本不再出现）
```

## 5. AI 接入与知识库（RAG）演进路线

### 已实现（当前）

- **可插拔 AI 适配器**：`AIClient` 实现 OpenAI 兼容 `POST /chat/completions`，一个配置切换 DeepSeek / OpenAI / Ollama / 自定义。
- **AI 单题讲解**：携带题目/选项/用户作答/解析，生成针对性讲解。
- **AI 智能出题**：要求返回严格 JSON 的题目结构，校验后入库（`aiGenerated=1`）。
- **统计押题**：基于 `question_stats` 热度 + 知识点频次，输出热点题目 / 知识点热度榜，可一键生成 AI 押题卷（`exams.predicted=1`）。

### 远期增强（预留位置）

| 方向 | 现状 | 建议演进 |
|---|---|---|
| **预测模型押题** | 规则热度排序 | 采集足够数据后，用历史真题命中序列训练时序模型（如 Prophet/LSTM），`question_stats.heatScore` 由模型输出覆盖 |
| **知识库 RAG** | 关键词检索（BM25 简化） | 接入 Embedding：`kb_vectors.vectorJson` 已预留；可用 OpenAI embedding / 本地 bge-m3 / 云向量库（pgvector、Milvus、腾讯云向量数据库） |
| **AI 判简答** | 未判分 | 接入 `ai_jobs` 异步任务，大模型按参考答案+评分标准打分 |
| **AI 个性化学习** | 固定 SM-2 | 用 `review_logs` 训练个人遗忘曲线，动态调间隔 |
| **AI 组卷智能** | 随机抽题 | 根据知识点权重 + 用户薄弱点 + 押题热度加权组卷 |

## 6. 生产化建议

1. **迁移 PostgreSQL**（ADR-0002：SQLite 仅限本地开发/演示，生产不使用 MySQL）：安装 `pg`，在 `app.module.ts` 增加按环境加载的数据源，`type` 改为 `postgres` 并由 `.env` 提供连接参数。这不是“改一行 driver”即可完成——需同时验证类型差异（`datetime`/`text`/JSON 字段）、建立迁移脚本并完成已有数据搬迁。
2. **建立迁移体系并关闭自动建表**：`npm run migration:generate` 建立初始迁移（覆盖空库初始化与已有数据升级两条路径），生产强制 `synchronize: false`；迁移与实体变更同步交付。
3. **备份**：PostgreSQL 配置定期备份（pg_dump 定时任务或托管服务自动备份）；当前 SQLite 阶段仅有 `npm run backup` 手动脚本，无定时策略。
4. **密钥与安全**：生产更换 `JWT_SECRET`；`ai_configs.apiKey` 目前为明文列，生产前加密存储（AES-256）或改用服务端秘密存储。
5. **AI Key 安全**：当前 API Key 仅存库且不回传明文（`apiKeySet` 仅标记是否已设置），可进一步做管理员专属权限。
6. **部署**：`npm run build` 产出 `dist`，前端 `npm run build` 产出 `dist`，Nginx 反向代理 + HTTPS。
7. **分页与索引**：`practice_answers`、`review_logs` 增长快，生产建议按月归档并加索引。
