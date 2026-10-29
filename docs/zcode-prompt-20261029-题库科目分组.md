# 琳煦垚考试系统 · 开发提示词（2026-10-29）题库页按科目分组

## 第 0 步：先提交上轮遗留改动（必须最先做）
当前工作区有上轮 FDE 卷入库的未提交改动（3 个已跟踪文件：`OPTIMIZATION_LOG.md`、`backend/src/import-real-exams.ts`、`backend/src/main.ts`）。
1. `git status` 确认改动范围就是这三个文件 + docs/ 下若干未跟踪文件；
2. 只提交这三个文件：`git add OPTIMIZATION_LOG.md backend/src/import-real-exams.ts backend/src/main.ts` + `git commit -m "feat: FDE评测卷入库（SETS_FDE分流+json限额50MB）"`；
3. docs/ 下未跟踪文件（exam_papers/、批次A提示词等）**不要提交、不要删除**。

## 任务
题库列表页按科目（subject）分组展示 + 科目筛选 + 科目输入防重：系统现在同时承载软考架构师和公司选调评测两类考试，平铺列表已难区分，启用科目维度的展示层分类。

## 项目背景
- 路径 `D:\LinXuyao-Exam-System`；后端 NestJS + TypeScript + SQLite（`backend/src`）；前端 Vue 3 + Element Plus + Vite（`frontend/src`）。
- 端口：后端 `:4007`（`/api`），前端 `:4107`（vite 代理转发到 4007）——保持不动，不要改回框架默认端口。
- **本批只动前端，主战场 `frontend/src/views/Banks.vue` 一个文件**；后端零改动。
- 数据现状：`question_banks.subject` 现有值——「系统架构设计师」6 库、「智创研发评测」1 库（选调类）、「软件设计师」1 库（8 月演示数据）；subject 存在空串可能。
- `/banks` 列表接口返回字段已含 `subject / questionCount / tags / stats.heatSum`，分组用现有返回即可，不加新请求、不加后端参数。
- 构建在 Windows cmd 跑：`cmd.exe /c "cd /d D:\LinXuyao-Exam-System\frontend && npm run build"`。本批不动后端，不要求跑 jest；若意外改了 backend/ 下文件，须 Windows cmd `npx jest` 全过（WSL 下报 "Preset ts-jest not found" 是环境问题，别去改 jest.config）。
- 样式沿用 Element Plus 现有页面风格；el-select 的 filterable/allow-create 写法参照同页「标签」字段。若 4107 dev 服务已在跑，Vite 热更新后刷新页面即可验证，不必重启。

## 需求

### 1. 题库列表按科目分组（Banks.vue 模板改造）
- `load()` 拿到列表后按 `b.subject` 分组渲染：每组一个组头 + 一段现有卡片 el-row（卡片结构、span=8、样式全部沿用，不重画卡片）。
- 组头内容：`科目名 · N 库 · M 题`（N=组内题库数，M=组内 questionCount 求和——对整组求和，不是当前可见卡片数）。
- 组间顺序：按各组内最新 updatedAt 倒序（最活跃的科目在前）；组内保持现有 updatedAt 倒序不动。
- subject 为空串/空的库归入「未分类」组，排最后；没有空科目库时不出现该组。
- 组头用小节标题 + 分隔（el-divider 或等价留白），与卡片视觉层次分明；不引入新依赖。

### 2. 科目筛选下拉
- 顶部搜索区（现有搜索框旁）加一个 el-select：clearable，placeholder「按科目筛选」，选项=当前列表 subject 去重（computed 动态取，不写死）。
- 选中某科目只显示该组（组头也只显示该组）；清空恢复全部。
- 与现有搜索框联动：q 与 subject 同时生效，前端过滤即可。

### 3. 新建/编辑题库对话框：科目字段防重
- 「科目」从 el-input 改为 el-select：filterable + allow-create + default-first-option，选项=现有科目去重；可输入新科目，但下拉可选已有值，防止手滑造出「软考」/「软考中级」这类重名变体。
- 保存逻辑不动。

## 明确不做
- 后端接口、表结构、迁移零改动（分组纯前端完成）。
- 不删「软件设计师-考点演练」演示库、不改任何库的 subject 数据值（数据侧调整由人工另行处理，不进本批）。
- 不动 Points.vue 等其他页面对 subject 的展示。
- 不做科目管理页（科目增删改）、不做按科目的权限/组卷逻辑、不做移动端适配。

## 验收标准
1. 打开 http://localhost:4107 题库页：按科目分成数组（当前应为 3 组），组头显示「科目名 · N 库 · M 题」；架构师组 6 库共 408 题、智创研发评测 1 库 20 题、软件设计师 1 库 19 题（以页面实际为准，数量应与库中一致）。
2. 科目下拉筛选生效：选中只显示该组，清空恢复全部；与搜索框可叠加。
3. 新建题库对话框：科目能从下拉选已有值，也能输入新科目并保存成功。
4. `git diff` 确认本批未改 backend/ 下任何文件；前端 Windows cmd `npm run build` 通过。
5. 提交分两个 commit：第 0 步一个；本批一个 `feat: 题库页按科目分组与筛选`。
