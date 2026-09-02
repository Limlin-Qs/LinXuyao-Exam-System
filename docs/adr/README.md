# Architecture Decision Records

ADR 用来记录会长期影响系统的决策及其取舍，不代替需求、接口文档或任务清单。

## 状态

- `Proposed`：正在讨论，尚不能作为约束。
- `Accepted`：当前有效，实施可分阶段完成；文中会注明现状差距。
- `Superseded`：已被新 ADR 替代，保留历史原因。
- `Deprecated`：不再推荐，但尚未由单一决策替代。

## 编号与模板

文件名使用 `NNNN-short-title.md`。新 ADR 从下一个编号递增，不重排历史编号。建议结构：标题、状态、日期、背景、决策、后果、触发升级条件、实施说明。

修改已经 Accepted 的根本方向时，新建 ADR 并标注替代关系；仅补充事实、指标或实施进度可以直接更新原 ADR。

## 当前索引

| ADR | 决策 | 状态 |
|---|---|---|
| [0001](0001-modular-monolith.md) | 保持模块化单体并以指标触发拆分 | Accepted |
| [0002](0002-data-platform-and-migrations.md) | SQLite 限于开发，生产采用 PostgreSQL 与迁移 | Accepted |
| [0003](0003-resource-ownership-and-privacy.md) | 资源所有权、共享和私域数据模型 | Accepted |
| [0004](0004-learning-events-and-reproducible-analytics.md) | 追加式学习事件与可复现派生指标 | Accepted |
| [0005](0005-ai-rag-and-prediction-boundary.md) | AI/RAG/押题的安全边界与演进门槛 | Accepted |

