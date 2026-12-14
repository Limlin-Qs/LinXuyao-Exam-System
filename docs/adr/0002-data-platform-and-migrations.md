# ADR-0002：SQLite 限于开发，生产采用 PostgreSQL 与迁移

| 项 | 值 |
|---|---|
| 状态 | Accepted |
| 日期 | 2026-09-01（2026-09-02 复核；2026-12-09 核对实施说明） |
| 适用范围 | 数据库选型、迁移策略、`synchronize` 配置 |
| 被引用 | 根 `AGENTS.md` 工程约束（生产禁用 `synchronize: true`）、`backend/AGENTS.md`（实体变更必须提供迁移） |

## 背景

MVP 阶段使用 SQLite（better-sqlite3 driver）实现零配置本地开发，配合 TypeORM `synchronize: true` 自动建表，降低了初期迭代成本。但 SQLite 的并发写入锁、无网络访问能力、无细粒度权限控制和无成熟备份机制，不适合多用户在线场景。

`docs/ARCHITECTURE.md` 第 6 节曾将 MySQL 和 PostgreSQL 并列为生产选项。本 ADR 将生产数据库收敛为 PostgreSQL，以统一迁移工具链和驱动行为，避免多 driver 分叉维护。

## 决策

1. **SQLite 仅用于本地开发和演示**。生产环境采用 PostgreSQL，不使用 MySQL。
2. **生产环境禁止 `synchronize: true`**。所有表结构变更必须通过 TypeORM Migration 管理，覆盖空库初始化和已有数据升级两条路径。迁移体系建立后，开发和 CI 也应优先执行迁移，避免长期维护“开发自动同步、生产迁移”两套事实来源。
3. **迁移与代码同步交付**。实体字段变更时必须配套迁移脚本，交付说明中注明是否需要迁移或配置变化。
4. **数据备份策略**。生产环境需配置 PostgreSQL 的定期备份（如 pg_dump 定时任务或托管服务的自动备份），MVP 阶段不强制但上线前必须就位。

## 后果

- **正面**：PostgreSQL 提供行级锁、JSONB、全文检索和 pgvector 扩展，后续可原生支持向量检索（见 ADR-0005），无需独立向量数据库（在 ADR-0001 阈值内）。
- **负面**：需要维护迁移脚本，并为 SQLite 演示库与 PostgreSQL 生产库验证兼容性。
- **约束**：`docs/ARCHITECTURE.md` 第 1 节和第 6 节中提及 MySQL 的表述应与本 ADR 对齐，收敛为 PostgreSQL。

## 触发升级条件

| 升级方向 | 触发条件 |
|---|---|
| 从 SQLite 迁移到 PostgreSQL | 只要开始承载多用户在线、需要可靠备份的真实数据，或出现并发写入需求；不等待锁冲突发生后再迁移 |
| 启用 pgvector | 语义检索在固定评测集上相对当前词项检索有明确收益，且 PostgreSQL 运维条件已具备（详见 ADR-0005） |
| 引入独立向量数据库 | pgvector 在同一数据集和目标 SLO 下经基准测试仍不能满足需求（详见 ADR-0001） |

## 实施说明

> 2026-12-09 按当前代码核对，2026-12-14 更新迁移入口的实测结果；决策与升级条件未变。

### 当前状态（可由代码验证）

- `app.module.ts` 仍无环境分支，固定使用 `type: 'better-sqlite3'` 和 `synchronize: true`；`.env.example` 仅以注释预留 `DB_TYPE=postgres`，未安装 PostgreSQL driver。
- `entities.ts` 定义 30 张表实体，开发环境靠 `synchronize` 自动建表。
- 已有手写迁移目录 `backend/src/migrations/` 和执行入口 `npm run migrate:schema`（`migrate-schema.ts`），共 3 个迁移：`CreateStudyPosts`、`AssignArchitectSpecialSubjects`（数据归属调整）、`CreateStudyPlans`。迁移带 `up` / `down`，有空库升级、回滚、重复执行与保留存量数据的测试。覆盖范围限于 2026-11 之后的增量，其余 27 张表没有迁移。
- 开发库长期靠 `synchronize` 建表，表和同名索引可能先于迁移存在，直接建索引会让整个入口报 `index … already exists`（2026-12-14 在真实库副本上实跑时暴露）。现在迁移里的索引统一走 `migrations/sqlite-index.ts` 的「不存在才创建」，实体索引名与迁移保持一致以免出现两套重复索引；`migrations.spec.ts` 覆盖空库、synchronize 预建、存量库三种时序，并在真实库副本上实跑通过。
- 另有数据回填脚本 `migrate-review-gate.ts`（审核门存量回填），不属于迁移体系。
- 数据库文件由 `DB_FILE` 指定，缺省 `backend/data/exam.sqlite`，仅用于本地开发/演示。
- `seed.ts` 提供种子数据：admin / demo 的密码取自 `INIT_ADMIN_PASSWORD` / `INIT_DEMO_PASSWORD`，未设置时随机生成并一次性打印。
- 备份：`npm run backup` 使用 SQLite 在线备份 API，备份副本中 `ai_configs.apiKey` 置空，并生成含主要表行数的清单；`--check` 校验备份完整性、Key 脱敏与数据量。

### 现状差距

- **无生产数据源与全量迁移**：未安装 `pg`、无按环境加载的数据源，开发环境长期开启 `synchronize`。现有 3 个迁移只覆盖增量表，没有覆盖全部 30 张表的初始迁移，“开发自动同步、生产迁移”两套事实来源的问题仍存在。上生产前需要：①按环境加载的数据源配置，②覆盖空库初始化与存量升级两条路径的全量迁移，③生产强制 `synchronize: false`，④验证两条路径。
- **备份无定时策略**：SQLite 阶段只有手动脚本；迁移 PostgreSQL 后需配置定期备份。
- 项目说明已于 2026-10-10 统一为“SQLite 仅本地开发/演示，生产 PostgreSQL”（`README.md`、`docs/ARCHITECTURE.md`、`backend/.env.example`）。
