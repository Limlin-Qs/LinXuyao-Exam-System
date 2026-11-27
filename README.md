# 琳煦垚考试测评系统

> 以「短期提分」为核心目标的在线考试测评系统：刷题练习、模拟考试、错题本、间隔重复复习、AI 出题讲解、知识库检索，并为「AI 预测押题」预留了完整的数据与架构底座。

## 技术栈与架构

```
前端  Vue 3 + Vite + Element Plus + Pinia + Vue Router
后端  NestJS (TypeScript) + TypeORM + JWT 认证
数据  SQLite（仅本地开发/演示）→ 生产迁移 PostgreSQL（见 ADR-0002）
AI    可插拔适配器（OpenAI 兼容协议）：DeepSeek / OpenAI / Ollama / 自定义
```

架构设计、ER 数据模型、AI 与知识库（RAG）接入及押题演进路线见 **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**。

## 快速开始

```bash
# 1. 后端（默认端口 3000）
cd backend
npm install
npm run seed        # 首次运行：初始化演示账号 / 示例题库 / 示例考试
npm run start:dev   # 启动服务

# 2. 前端（默认端口 5173，已配置 /api 代理到后端）
cd frontend
npm install
npm run dev
```

打开 http://localhost:4107 即可使用。

## 内置账号

| 账号 | 密码 | 角色 |
|---|---|---|
| admin | 由 `INIT_ADMIN_PASSWORD` 环境变量设置（backend/.env） | 管理员 |
| demo | 由 `INIT_DEMO_PASSWORD` 环境变量设置（backend/.env） | 普通用户 |

> 安全说明：系统不再内置任何默认密码。首次运行种子脚本时若未设置环境变量，会随机生成密码并一次性打印（请存入密码管理器）；重新运行种子脚本会按环境变量轮换存量账号密码。

## 功能一览

| 模块 | 说明 |
|---|---|
| 学习计划 | 按周组织的备考计划与任务清单，考试倒计时、勾选完成进度，总览页显示本周任务摘要 |
| 智能练习 | 随机 / 顺序 / 错题练习 / 背题模式，按题型筛选，交卷即时判分与解析 |
| 模拟考试 | 按题型配置自动组卷、计时、交卷评分、历史记录 |
| 错题本 | 自动收录错题，记录错误次数与掌握状态 |
| 智能复习 | 间隔重复调度（SM-2 简化版），到期自动提醒 |
| AI 助手 | 配置 OpenAI 兼容服务；单题 AI 讲解、AI 智能出题、押题热度分析 |
| 知识库 | 上传 txt/md/csv/json 资料，自动分块、关键词检索（向量化检索为扩展点） |
| 数据统计 | 学习总览、题目热度榜、知识点热度，为押题提供数据源 |

## AI 使用提示

AI 能力默认未开启，需要先在「AI 助手」页配置服务：

- **DeepSeek**：Base URL `https://api.deepseek.com`，模型 `deepseek-chat`，在 [platform.deepseek.com](https://platform.deepseek.com) 获取 API Key
- **Ollama 本地**：Base URL `http://localhost:11434/v1`，模型如 `qwen2.5:7b`，无需 Key
- **OpenAI**：Base URL `https://api.openai.com/v1`

## 许可证

本项目基于 MIT 许可证（见 [LICENSE](LICENSE)），可自由二次开发与商用。

> 说明：本项目的**架构与数据模型设计**借鉴了 MIT/Apache 许可的开源项目思路（如在线考试系统的后端分层、题库数据模型），未使用任何 GPL/AGPL 项目的代码，规避了传染性许可风险。
