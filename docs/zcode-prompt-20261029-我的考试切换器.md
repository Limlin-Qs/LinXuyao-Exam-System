琳煦垚考试系统 · 开发提示词（2026-10-29 下午）我的考试切换器（TASK-023 最小批）                                        
                                                                                                                        
第 0 步：先提交上批遗留（必须最先做）                                                                                   
当前工作区有上一批「题库科目分组」的未提交改动（主文件 frontend/src/views/Banks.vue，可能还有 docs/ 提示词）。          
1. git status 确认范围；只提交相关文件，commit：feat: 题库页按科目分组与筛选（若 docs/ 提示词未跟踪，一并 add）；       
2. 特别说明：backend/src/import-fde-subjective.ts 是刚由另一方（Hermes）新增的数据脚本、已执行完毕，不属于本批功能改动——git status 里看到它未跟踪是正常的，不要动它、不要提交它，留给收尾方统一处理。                                         
                                                                                                                        
任务                                                                                                                    
「我的考试」全局切换器：用户选定当前备考考试（考试线），侧边栏备考区按线适配显示，案例分析/论文训练按线过滤。今晚用户要 用「智创研发评测」线备考明晚笔试。                                                                                      
                                                                                                                        
项目背景                                                                                                                
- 路径 D:\LinXuyao-Exam-System；前端 Vue3 + Element Plus + Pinia（frontend/src）；后端 NestJS + TypeORM + better-sqlite3（backend/src）。端口 4007/4107 不动。                                                                                  
- 数据现状（已由数据侧就位，直接用）：                                                                                  
  - question_banks.subject：「系统架构设计师」6库 / 「智创研发评测」1库（FDE客观题20）/「软件设计师」1库                
  - case_questions.subject：架构师33题 + 智创研发评测2题（FDE简答+案例，id 34/35，今日新入库）                          
  - essay_questions.subject：架构师24题（论文线只有架构师有内容）                                                       
- 备考区现状：Layout.vue 菜单分组写死，全部照软考架构师盖的；练习/模拟考试选题库时已天然按线走，不需动。                
- 菜单结构在 frontend/src/views/Layout.vue（groups 数组，O-003 分组折叠逻辑沿用）。                                     
                                                                                                                        
需求                                                                                                                    
                                                                                                                        
1. 「我的考试」全局状态（store.ts）                                                                                     
- useUserStore 新增 state：currentExam（string，当前考试线名，默认 系统架构设计师），持久化 localStorage（key=「lxy_current_exam」），提供 setter。                                                                                             
- 选项来源固定三选一：系统架构设计师 / 智创研发评测 / 软件设计师。不要做动态拉取，硬编码即可——考试线增减是低频事件，改代码成本可接受。                                                                                                        
                                                                                                                        
2. 侧边栏切换器（Layout.vue）                                                                                           
- 备考组标题行右侧加一个考试线切换控件（el-select 或下拉，小尺寸，放在组标题行内不新增行，避免破坏现有布局）。切换即全局生效并刷新当前页数据。                                                                                                  
- 备考区菜单按线适配：                                                                                                  
  - 「系统架构设计师」线：菜单维持现状8项全显。                                                                         
  - 「智创研发评测」线：案例分析、论文训练两项隐藏（该线无论文题，FDE主观题在案例分析模块），其余6项照常。              
  - 「软件设计师」线：案例分析、论文训练隐藏，其余照常。                                                                
  - 实现建议：菜单项加 exams?: string[] 可选字段标注适用线（缺省=全线显示），配 computed 过滤。                         
- 题库资产组、数据与设置组不按线过滤（题库管理是全局的，刚上线科目分组）。                                              
                                                                                                                        
3. 案例分析按线过滤（CaseWorkspace.vue + backend cases.ts）                                                             
- 列表接口 GET /cases 新增可选 query subject，service list() 加一行 if (subject) qb.andWhere('c.subject = :subject', { subject })（前端 CaseWorkspace.vue 首屏 api.get('/cases') 处带上 store 的 currentExam）。选中某条进入训练时不过滤（详情按 id 取，不受影响）。                                                                                                    
- 历史记录列表（GET /cases/records）加同样的 subject 过滤（join 或子查询到 case 的 subject，取实现简单者；若历史记录联查代价高，可以只过滤题列表、历史记录保持全量，标注取舍即可）。                                                            
- 明确不做：不改案例闸门（isCaseExamPoolEligible）、不改评分逻辑、不做新题型。                                          
                                                                                                                        
3b. 论文训练按线过滤（EssayWorkspace.vue + backend essays.ts）                                                          
- 同上：GET /essays/sets（listSets）加可选 subject 过滤；前端带上。智创研发评测线该菜单已隐藏，此改动为防将来其他线有论 文题，低成本对称加上。                                                                                                  
                                                                                                                        
4. Dashboard 学习总览按线过滤（可选加分项，时间不够可跳过）                                                             
- Dashboard 各统计若按题库取数，选题库处按 currentExam 过滤题库选项；若统计是全局的（不涉及题库维度），跳过并注明。     
                                                                                                                        
明确不做                                                                                                                
- 不做「我的考试」管理页（增删考试线、给考试线配图标颜色等）。                                                          
- 不做练习/模拟考试/错题本/复习/回看按线过滤（它们以题库为粒度，选题库时天然分线）。                                    
- 不动审核流、闸门、积分。                                                                                              
- 不做移动端、不做多用户并行备考计划。                                                                                  
- 不提交 backend/src/import-fde-subjective.ts（见第0步说明）。                                                          
                                                                                                                        
验收标准                                                                                                                
1. 侧边栏切到「智创研发评测」：案例分析、论文训练菜单消失，其余备考项正常；切回「系统架构设计师」8项全回来。刷新页面选择记忆保留。                                                                                                              
2. 「智创研发评测」线进案例分析：列表只有2道FDE主观题（三、简答题；四、场景案例分析题），能进入训练作答流程；切回架构师 线看到33道真题+2道AI/手工题。                                                                                           
3. 切换后刷新或切页，各页面数据不串线（案例列表、论文列表随线变化）。                                                   
4. 后端 npm run build + Windows cmd npx jest 全过（新增 subject 过滤的测试用例可加可不加，不强制）；前端 npm run build  通过。                                                                                                                  
5. 提交分两个 commit：第0步一个；本批一个 feat: 我的考试切换器——备考区按考试线适配。commit 内容不得包含 import-fde-subjective.ts。                  