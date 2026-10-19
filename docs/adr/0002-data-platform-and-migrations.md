# ADR-0002：SQLite 限于开发，生产采用 PostgreSQL 与迁移

| 项 | 值 |
|---|---|
| 状态 | Accepted |
| 日期 | 2026-09-01（2026-09-02 复核） |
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

### 当前状态（可由代码验证）

- `backend/src/app.module.ts` 仍无环境分支，固定使用 `type: 'better-sqlite3'` 和 `synchronize: true`；注释虽称开发期实现，但代码本身尚不能形成安全的生产配置。
- `entities.ts` 定义 16 张表实体，`app.module.ts` 调用 `synchronize` 自动建表。
- 数据库文件为 `backend/data/exam.sqlite`，仅用于本地开发/演示。
- `seed.ts` 提供种子数据初始化。

### 现状差距

- **无生产数据源与迁移脚本**：当前完全依赖 `synchronize: true`，`package.json` 也未安装 PostgreSQL driver 或提供 migration 命令。上生产前需要：①增加按环境加载的数据源配置，②建立初始迁移，③生产强制 `synchronize: false`，④验证空库和已有数据升级两条路径。
- **项目说明仍相互矛盾**：✅ 已于 2026-10-10 收敛——`README.md`、`docs/ARCHITECTURE.md`（第 1 节架构图、第 6 节生产化建议）和 `backend/.env.example` 统一为“SQLite 仅本地开发/演示，生产 PostgreSQL”，删除 MySQL 并列与示例，并把“切换 driver 即可”改为包含类型差异验证、迁移脚本、数据搬迁和备份的真实步骤。剩余差距仍是数据源代码与迁移脚本本身（见上一条）。
- **无备份机制**：SQLite 阶段无备份策略，迁移到 PostgreSQL 后需补建。
