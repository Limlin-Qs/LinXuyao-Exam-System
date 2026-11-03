/**
 * TASK-023 最小批：FDE 主观题入库 + 存量案例/论文 subject 掰正
 *
 * 1) FDE 简答题(Q3, 20分) + 场景案例分析题(Q4, 40分) 作为 2 道 case_questions 入库：
 *    subject='智创研发评测'、source='real-exam'、aiGenerated=0、verifiedAt=NULL（官方卷含评分要点，
 *    待人工快审后落 verifiedAt；闸门口径与 2026-10-28 客观题 20 题快审一致）。
 *    官方评分要点逐分对齐放 referencePoints；tags 带「FDE」「2026」「选调评测」。
 * 2) 存量掰正：case_questions 33 题 '案例分析'→'系统架构设计师'；essay_questions 24 题 '论文'→'系统架构设计师'。
 *    （subject 语义从「题型」升格为「考试线」，与 question_banks.subject 对齐；tags 里的'案例分析'/'论文'
 *    题型标签保留不动，题型信息不丢。）
 *
 * 幂等：按 title+subject 查重，重复执行安全。
 * 用法（Windows cmd，backend/ 下）：npx ts-node src/import-fde-subjective.ts
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { existsSync, readFileSync } from 'fs';
import { entities, CaseQuestion, EssayQuestion } from './entities';

function loadEnv(file = '.env') {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv();

const DB = process.env.DB_FILE || 'data/exam.sqlite';

const SUBJECT = '智创研发评测';
const TAGS = ['FDE', '选调评测', '智创研发评测', '2026', '真题·待核实'];

interface Sub { index: number; question: string; maxScore: number; referencePoints: string[]; }

const FDE_CASES: { title: string; background: string; subs: Sub[]; tags: string[]; minutes: number }[] = [
  {
    title: '智创中心2026·FDE评测·三、简答题（岗位理解与结合，20分）',
    background: '结合你的岗位工作或报名岗位，谈谈你对FDE职责的理解，以及你将如何做好FDE研发工作或为FDE团队提供保障支持。（官方卷 V2.0-1021 第三大题，开放性试题，结合岗位实际、言之有理即可给分）',
    subs: [
      {
        index: 1,
        question: '你如何理解FDE的岗位职责？FDE的核心工作包括哪些方面？（8分）',
        maxScore: 8,
        referencePoints: [
          '【官方评分要点】答出以下要点中任意4点及以上，每点2分：',
          '①需求对接与场景梳理：深入业务一线，理解业务部门真实需求，识别适合智能化的场景；',
          '②业务规则沉淀：将业务规则、回答口径整理为FDE文档（Markdown业务规则文档），作为智能体构建的基础；',
          '③智能体搭建与调优：完成知识库建设、系统提示词配置、工具（插件）接入，并对智能体效果进行测试与调优；',
          '④交付与迭代：支持试运行与上线，收集用户反馈，持续优化知识库与配置；',
          '⑤沟通协作：作为业务与技术之间的桥梁，做好需求、进度与问题的双向传递。',
        ],
      },
      {
        index: 2,
        question: '结合自身岗位或报名岗位，谈谈你将如何做好FDE研发工作，或如何为FDE团队提供保障支持？（12分）',
        maxScore: 12,
        referencePoints: [
          '【官方评分要点】按以下维度评分：',
          '①结合自身岗位/报名岗位实际，有具体场景与具体做法，而非空泛表态（6分）；',
          '②措施具体可操作：FDE研发方向（如FDE文档编写、平台搭建、提示词设计、测试调优、效果评估）或保障支持方向（如数据与文档准备、环境与权限保障、需求与进度管理、培训宣贯、运营反馈收集）任选其一展开（4分）；',
          '③条理清晰、逻辑完整（2分）。',
        ],
      },
    ],
    tags: TAGS,
    minutes: 25,
  },
  {
    title: '智创中心2026·FDE评测·四、场景案例分析题（智能体方案设计，40分）',
    background: '请结合自身岗位或报名岗位，从日常工作中选择一个适合用大模型智能体改造的具体业务场景（如制度/业务知识问答、工单与业务申请处理、报告与文案生成、专业咨询助手等，场景自选、不限专业），完成智能体方案设计（笔答即可，无需上机操作）。（官方卷 V2.0-1021 第四大题，开放性试题，不限专业，结合自身岗位或报名岗位作答、言之有理即可给分）',
    subs: [
      {
        index: 1,
        question: '场景与需求分析：简述该场景的业务背景、目标用户与当前痛点，并说明该场景为什么适合用大模型智能体解决。（8分）',
        maxScore: 8,
        referencePoints: [
          '【官方评分要点】①场景来自岗位实际、描述具体明确（2分）；',
          '②目标用户与痛点清晰（2分）；',
          '③适合用智能体解决的理由充分，如知识密集、重复问答多、规则明确、需对接系统获取实时数据等（4分）。',
        ],
      },
      {
        index: 2,
        question: '方案设计：给出该智能体的整体方案，须包含：①核心能力设计，说明任务规划、工具调用、记忆管理在本场景中的作用；②知识库建设思路，包括文档来源、解析切块、向量化入库及更新维护；③系统提示词设计要点，包括角色设定、能力边界、回答口径。（18分）',
        maxScore: 18,
        referencePoints: [
          '【官方评分要点】①核心能力（6分）：任务规划——把复杂请求拆解为可执行步骤（2分）；工具调用——对接业务系统接口实现查询、办理等（2分）；记忆管理——在多轮对话中保持上下文与任务状态（2分）；',
          '②知识库建设（6分）：文档来源明确（2分）；解析、切块、向量化入库流程合理（2分）；有更新维护机制（2分）；',
          '③提示词设计（6分）：角色设定清晰（2分）；能力边界明确——能答什么、不能答什么（2分）；回答口径与输出规范（2分）。',
        ],
      },
      {
        index: 3,
        question: '落地与测试：描述该智能体的主要对话/处理流程（意图识别→知识库检索→工具调用→答案生成）；说明知识库未命中、工具调用失败时的兜底处理策略；并设计不少于2个测试用例（须覆盖正常知识问答、知识库外问题、需调用工具的问题三类），写出每个用例的预期结果。（14分）',
        maxScore: 14,
        referencePoints: [
          '【官方评分要点】①流程覆盖四个环节且顺序正确（5分）；',
          '②两类异常均有兜底策略，如引导用户补充问法、提示转人工、友好报错并记录日志（5分）；',
          '③测试用例不少于2个、覆盖三类场景、预期结果明确（4分）。',
          '【备考参考】完整作答范本（通用版+运作命令生成智能体真实项目版）见 docs/exam_papers/exam_v2_主观题参考答案*.md。',
        ],
      },
    ],
    tags: TAGS,
    minutes: 45,
  },
];

async function main() {
  const ds = new DataSource({ type: 'better-sqlite3' as const, database: DB, entities, synchronize: false });
  await ds.initialize();
  const caseRepo = ds.getRepository(CaseQuestion);

  // 1) FDE 主观题入库（幂等：title+subject 查重）
  for (const c of FDE_CASES) {
    const existing = await caseRepo.findOneBy({ title: c.title, subject: SUBJECT });
    if (existing) { console.log(`跳过(已存在): ${c.title}`); continue; }
    const saved = await caseRepo.save(caseRepo.create({
      title: c.title,
      background: c.background,
      subject: SUBJECT,
      knowledgeDomain: '',
      subType: '',
      subQuestionsJson: JSON.stringify(c.subs),
      totalTimeMinutes: c.minutes,
      difficulty: 3,
      tags: JSON.stringify(c.tags),
      source: 'real-exam',
      aiGenerated: 0,
      verifiedAt: null as any,
    }));
    console.log(`入库: ${saved.title} (id=${saved.id})`);
  }

  // 2) 存量掰正：题型值 → 考试线值
  const c1 = await caseRepo.update({ subject: '案例分析' }, { subject: '系统架构设计师' });
  console.log(`case_questions '案例分析'→'系统架构设计师': ${c1.affected ?? 0} 行`);
  const essayRepo = ds.getRepository(EssayQuestion);
  const e1 = await essayRepo.update({ subject: '论文' }, { subject: '系统架构设计师' });
  console.log(`essay_questions '论文'→'系统架构设计师': ${e1.affected ?? 0} 行`);

  // 核对
  const cDist = await caseRepo.createQueryBuilder('c').select('c.subject', 's').addSelect('COUNT(*)', 'n').groupBy('c.subject').getRawMany();
  console.log('case_questions subject 分布:', JSON.stringify(cDist));
  const eDist = await essayRepo.createQueryBuilder('e').select('e.subject', 's').addSelect('COUNT(*)', 'n').groupBy('e.subject').getRawMany();
  console.log('essay_questions subject 分布:', JSON.stringify(eDist));
  await ds.destroy();
}

main().catch(e => { console.error(e); process.exit(1); });
