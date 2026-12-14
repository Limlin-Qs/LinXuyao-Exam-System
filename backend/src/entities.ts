import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

/* ============ 用户 ============ */
@Entity('users')
export class User {
  @PrimaryGeneratedColumn() id: number;
  @Index({ unique: true }) @Column() username: string;
  @Column({ select: false }) password: string;
  @Column({ default: '' }) nickname: string;
  @Column({ default: 'user' }) role: string; // admin | user
  @Column({ default: 1 }) status: number;
  // 调优批次1/需求5：积分余额（发放规则见 points.ts POINT_RULES_V1）
  @Column({ default: 0 }) points: number;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

/* ============ 题库 / 题目 / 题目热度统计 ============ */
@Entity('question_banks')
export class QuestionBank {
  @PrimaryGeneratedColumn() id: number;
  @Column() name: string;
  @Column({ default: '' }) subject: string;
  @Column({ type: 'text', default: '' }) description: string;
  @Column({ default: 'private' }) visibility: string; // private | shared
  @Column({ nullable: true }) ownerId: number;
  @Column({ type: 'text', default: '[]' }) tags: string; // JSON 数组
  @Column({ default: 0 }) questionCount: number;
  // 调优批次1/需求5：兑换定价；>0 表示该私有题库开放积分兑换（0 = 不可兑换）
  @Column({ default: 0 }) exchangePoints: number;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

export const QuestionType = { SINGLE: 'single', MULTIPLE: 'multiple', JUDGE: 'judge', FILL: 'fill', ESSAY: 'essay' } as const;

@Entity('questions')
export class Question {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() bankId: number;
  @Column({ default: QuestionType.SINGLE }) type: string;
  @Column({ type: 'text' }) content: string;
  // JSON 数组: [{key:'A', text:'...'}]（选择题专用）
  @Column({ type: 'text', nullable: true }) optionsJson: string;
  // 单选/判断: 'A' / '正确'；多选: 'A,B,C'；填空多空用 '|' 分隔；简答为参考要点
  @Column({ type: 'text' }) answer: string;
  @Column({ type: 'text', nullable: true }) analysis: string;
  @Column({ default: 3 }) difficulty: number; // 1-5
  @Column({ type: 'text', default: '[]' }) tags: string; // JSON 数组
  @Column({ default: 'manual' }) source: string; // manual | import | ai
  @Column({ default: 0 }) aiGenerated: number; // 0/1
  // 调优批次1：贡献人/上传者（AI 补解析权限与积分发放对象；历史数据为空时回退题库 ownerId）
  @Column({ type: 'integer', nullable: true }) createdBy: number;
  // 调优批次1/需求4：解析由 AI 生成标识（「AI 生成·待核实」；人工改写解析后清除）
  @Column({ default: 0 }) analysisAiGenerated: number; // 0/1
  // TASK-006：AI 生成题人工确认时间（非空 = 已确认，可进正式卷；aiGenerated 标识保留不变）
  @Column({ type: 'datetime', nullable: true }) verifiedAt: Date;
  // 调优批次2/#11 审核门：打回时间与理由（rejectedAt 非空 = 已打回；提交者修改题目后清空回到待审核）
  @Column({ type: 'datetime', nullable: true }) rejectedAt: Date;
  @Column({ type: 'text', nullable: true }) rejectReason: string;
  // #11 AI 预审两级标记（仅参考，不作最终结论；confirmed_error=明确错误 suspected_error=疑似问题，无问题为空）
  @Column({ type: 'varchar', length: 32, nullable: true }) aiReviewFlag: string;
  @Column({ type: 'text', nullable: true }) aiReviewReason: string;
  @Column({ type: 'datetime', nullable: true }) aiReviewAt: Date;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

/** 题目热度统计 —— 远期"AI 预测押题"的核心数据源 */
@Entity('question_stats')
export class QuestionStat {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() questionId: number;
  @Index() @Column() bankId: number;
  @Column({ default: 0 }) totalAttempts: number;
  @Column({ default: 0 }) correctCount: number;
  // 按日命中频次: {"2026-08-01":3,"2026-08-02":5,...}
  @Column({ type: 'text', default: '{}' }) dailyJson: string;
  @Column({ default: 0 }) heatScore: number; // 0-100 预测热度
  @Column({ type: 'text', default: '{}' }) extraJson: string;
  @UpdateDateColumn() updatedAt: Date;
}

/* ============ 练习 ============ */
@Entity('practice_sessions')
export class PracticeSession {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() userId: number;
  @Index() @Column() bankId: number;
  @Column({ default: 'random' }) mode: string; // random | sequential | recite | wrong
  @Column({ type: 'text', default: '{}' }) settings: string;
  @Column({ nullable: true }) startedAt: Date;
  @Column({ nullable: true }) endedAt: Date;
  @Column({ default: 0 }) totalCount: number;
  @Column({ default: 0 }) correctCount: number;
  @Column({ default: 0 }) score: number;
  @CreateDateColumn() createdAt: Date;
}

@Entity('practice_answers')
export class PracticeAnswer {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() sessionId: number;
  @Column() questionId: number;
  @Column({ type: 'text', nullable: true }) userAnswer: string;
  @Column({ type: 'integer', nullable: true }) isCorrect: number; // 0/1, 简答为 null
  @Column({ nullable: true }) answeredAt: Date;
}

/* ============ 错题本 / 间隔重复（借鉴 SM-2 思想） ============ */
@Entity('wrong_questions')
export class WrongQuestion {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() userId: number;
  @Index() @Column() questionId: number;
  @Index() @Column() bankId: number;
  @Column({ default: 0 }) wrongCount: number;
  @Column({ default: 0 }) mastered: number; // 0 未掌握 / 1 已掌握
  @Column({ default: 0 }) reviewCount: number;
  @Column({ default: 0 }) lapses: number; // 掌握后再次答错次数
  @Column({ nullable: true }) firstWrongAt: Date;
  @Column({ nullable: true }) lastReviewAt: Date;
  @Column({ nullable: true }) dueAt: Date; // 下次复习到期时间（间隔重复）
}

@Entity('review_logs')
export class ReviewLog {
  @PrimaryGeneratedColumn() id: number;
  @Column() userId: number;
  @Column() questionId: number;
  @Column({ default: 0 }) rating: number; // 0-5（SM-2 评分）
  @Column({ nullable: true }) reviewedAt: Date;
}

/* ============ 考试 ============ */
@Entity('exams')
export class Exam {
  @PrimaryGeneratedColumn() id: number;
  @Column() name: string;
  @Index() @Column() bankId: number;
  @Column({ nullable: true }) creatorId: number;
  @Column({ default: 100 }) totalScore: number;
  @Column({ default: 60 }) passScore: number;
  @Column({ default: 60 }) durationMinutes: number;
  // 组卷配置: {"single":{"count":10,"score":5},...}
  @Column({ type: 'text', default: '{}' }) configJson: string;
  @Column({ default: 'draft' }) status: string; // draft | published | closed
  @Column({ nullable: true }) startAt: Date;
  @Column({ nullable: true }) endAt: Date;
  @Column({ default: 0 }) predicted: number; // 1 = AI 预测押题卷
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

@Entity('exam_papers')
export class ExamPaper {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() examId: number;
  @Column() questionId: number;
  @Column({ default: 1 }) score: number;
  @Column({ default: 0 }) sortOrder: number;
}

@Entity('exam_records')
export class ExamRecord {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() examId: number;
  @Index() @Column() userId: number;
  @Column({ type: 'text' }) snapshotJson: string; // 试卷快照（题目内容+分值，不含答案）
  @Column({ nullable: true }) startedAt: Date;
  @Column({ nullable: true }) submittedAt: Date;
  @Column({ default: 0 }) usedSeconds: number;
  @Column({ default: 0 }) score: number;
  @Column({ default: 0 }) correctCount: number;
  @Column({ default: 0 }) totalCount: number;
  @Column({ type: 'text', default: '{}' }) answersJson: string;
  @Column({ default: 0 }) predicted: number;
}

/* ============ AI 配置 / 任务 ============ */
@Entity('ai_configs')
export class AiConfig {
  @PrimaryGeneratedColumn() id: number;
  @Column({ default: 'deepseek' }) provider: string; // deepseek | openai | ollama | custom
  @Column({ default: '' }) baseUrl: string;
  @Column({ type: 'text', nullable: true }) apiKey: string;
  @Column({ default: 'deepseek-chat' }) model: string;
  @Column({ default: 1 }) enabled: number;
  @Column({ default: 1 }) isDefault: number;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

@Entity('ai_jobs')
export class AiJob {
  @PrimaryGeneratedColumn() id: number;
  @Column() type: string; // explain | generate | predict
  @Column({ default: 'pending' }) status: string; // pending | running | done | failed
  @Column({ type: 'text', default: '{}' }) paramsJson: string;
  @Column({ type: 'text', nullable: true }) resultJson: string;
  @Column({ nullable: true }) userId: number;
  @Column({ nullable: true }) createdAt: Date;
  @Column({ nullable: true }) finishedAt: Date;
}

/* ============ 知识库（远期 RAG 接入点） ============ */
@Entity('kb_documents')
export class KbDocument {
  @PrimaryGeneratedColumn() id: number;
  @Column() title: string;
  @Column({ default: 'txt' }) docType: string; // txt | md | pdf | docx
  @Column({ default: 0 }) size: number;
  @Column({ type: 'text', nullable: true }) content: string; // 提取后的纯文本
  @Column({ default: 'uploaded' }) status: string; // uploaded | parsed | chunked | embedded | failed
  @Column({ default: '' }) knowledgeDomain: string; // TASK-002: 知识域，如 "架构设计/架构风格"
  @Column({ nullable: true }) createdBy: number;
  @CreateDateColumn() createdAt: Date;
}

@Entity('kb_chunks')
export class KbChunk {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() documentId: number;
  @Column({ default: 0 }) seq: number;
  @Column({ type: 'text' }) content: string;
  @Column({ default: 0 }) tokenCount: number;
  @Column({ default: 0 }) embedded: number;
}

/** 向量存储：本地表兜底，生产可迁移 pgvector / 云向量库 */
@Entity('kb_vectors')
export class KbVector {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() chunkId: number;
  @Column({ default: '' }) model: string;
  @Column({ type: 'text' }) vectorJson: string;
  @CreateDateColumn() createdAt: Date;
}

/* ============ 案例分析训练 ============ */
@Entity('case_questions')
export class CaseQuestion {
  @PrimaryGeneratedColumn() id: number;
  @Column() title: string;
  @Column({ type: 'text' }) background: string; // 案例背景材料
  @Column({ default: '案例分析' }) subject: string; // 科目
  @Column({ default: '' }) knowledgeDomain: string; // 知识域
  @Column({ default: '' }) subType: string; // 案例类型（架构设计/数据库设计/系统安全等）
  // JSON 数组: [{index, question, maxScore, referencePoints:[]}]
  @Column({ type: 'text', default: '[]' }) subQuestionsJson: string;
  @Column({ default: 60 }) totalTimeMinutes: number; // 限时分钟
  @Column({ default: 3 }) difficulty: number; // 1-5
  @Column({ type: 'text', default: '[]' }) tags: string; // JSON 数组
  @Column({ default: 'manual' }) source: string; // manual | import | ai | real-exam
  @Column({ default: 0 }) aiGenerated: number; // 0/1
  // 真题/案例准入闸门：非空 = 已人工核实（与 Question.verifiedAt 同口径，见 common.isCaseExamPoolEligible）
  @Column({ type: 'datetime', nullable: true }) verifiedAt: Date;
  @Column({ nullable: true }) ownerId: number;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

@Entity('case_records')
export class CaseRecord {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() caseId: number;
  @Index() @Column() userId: number;
  // 不可变快照：开始时的完整案例+子问题+得分点
  @Column({ type: 'text', default: '{}' }) snapshotJson: string;
  // JSON: [{subQuestionIndex, userAnswer}]
  @Column({ type: 'text', default: '[]' }) answersJson: string;
  // JSON: [{subQuestionIndex, score, scoredPoints:[], missedTypes:[]}]
  @Column({ type: 'text', default: '[]' }) reviewJson: string;
  @Column({ type: 'text', nullable: true }) aiAnalysis: string; // AI 反馈（标注生成标识）
  @Column({ nullable: true }) startedAt: Date;
  @Column({ nullable: true }) submittedAt: Date;
  @Column({ default: 0 }) usedSeconds: number; // 服务端从 startedAt 计算
  @Column({ default: 0 }) totalScore: number;
  @Column({ default: 0 }) maxScore: number;
  @Column({ default: 'in_progress' }) status: string; // in_progress | submitted | reviewed
  @Column({ default: 1 }) attemptNumber: number; // 第几次作答
  @CreateDateColumn() createdAt: Date;
}

/* ============ 论文训练（TASK-013） ============ */
@Entity('essay_questions')
export class EssayQuestion {
  @PrimaryGeneratedColumn() id: number;
  @Column() title: string; // 论题标题，如“论数据分片技术及其应用”
  @Column({ default: '论文' }) subject: string; // 科目
  // 套题标识：同一年场次的多个论题共享 setKey，用于“四选一”分组展示
  @Index() @Column({ default: '' }) setKey: string; // 如 "2024-h2"
  @Column({ default: '' }) year: string; // "2024"
  @Column({ default: '' }) session: string; // h1 | h2
  @Column({ default: 0 }) orderIndex: number; // 该套内第几题 1..n
  @Column({ type: 'text', default: '' }) background: string; // 论题背景说明（题干引导段）
  // JSON 数组: ["概要叙述…", "详细论述…", "结合项目…"]（写作要求）
  @Column({ type: 'text', default: '[]' }) requirementsJson: string;
  // JSON 数组: [{label, content}]（参考提纲/备考提示，兼具采分导向作用）
  @Column({ type: 'text', default: '[]' }) outlineJson: string;
  @Column({ default: 75 }) maxScore: number; // 论文满分（通常 75 分）
  @Column({ default: 120 }) totalTimeMinutes: number; // 限时（分钟）
  @Column({ default: 3 }) difficulty: number; // 1-5
  @Column({ type: 'text', default: '[]' }) tags: string; // JSON 数组
  @Column({ default: 'manual' }) source: string; // manual | import | ai | real-exam
  @Column({ default: 0 }) aiGenerated: number; // 0/1
  // 准入闸门：非空 = 已人工核实（同 CaseQuestion/Question 口径）
  @Column({ type: 'datetime', nullable: true }) verifiedAt: Date;
  @Column({ nullable: true }) ownerId: number;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

@Entity('essay_records')
export class EssayRecord {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() questionId: number;
  @Index() @Column() userId: number;
  // 不可变快照：开始时的论题+写作要求+参考提纲（提交后按快照展示与自评）
  @Column({ type: 'text', default: '{}' }) snapshotJson: string;
  // 草稿正文：可反复保存，不算提交，供 AI 修改建议参考（AI 不覆盖原稿）
  @Column({ type: 'text', default: '' }) draft: string;
  // 提交正文：提交即冻结，不得再改；版本以一次提交为单位
  @Column({ type: 'text', default: '' }) content: string;
  @Column({ default: 0 }) wordCount: number;
  // JSON: [{index, covered, note}] 逐条写作要求自评（对应要求一/二/三）
  @Column({ type: 'text', default: '[]' }) selfCheckJson: string;
  @Column({ nullable: true }) selfScore: number; // 自评总分（可选）
  // AI 反馈（标注生成标识；与提交正文分开存储，不覆盖原稿）
  @Column({ type: 'text', nullable: true }) aiFeedback: string;
  @Column({ default: 'in_progress' }) status: string; // in_progress | submitted | reviewed
  @Column({ default: 1 }) attemptNumber: number; // 第几次作答
  @Column({ default: 1 }) version: number; // 提交版本号（提交时 = attemptNumber）
  @Column({ nullable: true }) startedAt: Date;
  @Column({ nullable: true }) submittedAt: Date;
  @Column({ nullable: true }) reviewedAt: Date;
  @Column({ default: 0 }) usedSeconds: number; // 服务端从 startedAt 计算
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

/* ============ 架构决策训练卡（TASK-009） ============ */
@Entity('decision_cards')
export class DecisionCard {
  @PrimaryGeneratedColumn() id: number;
  @Column() title: string;
  @Column({ type: 'text' }) scenario: string; // 场景/问题
  @Column({ type: 'text', default: '' }) constraints: string; // 关键约束
  @Column({ type: 'text', default: '' }) qualityAttributes: string; // 关键质量属性
  // JSON 数组: [{name, description}]（2-6 个候选方案）
  @Column({ type: 'text', default: '[]' }) candidatesJson: string;
  @Column({ default: 0 }) decisionIndex: number; // 最终决策对应候选下标
  @Column({ type: 'text' }) tradeoffs: string; // 理由/权衡
  @Column({ type: 'text', default: '' }) reference: string; // 参考结论来源（如 ADR-0001）
  @Column({ type: 'text' }) reevaluation: string; // 重新评估条件
  @Column({ type: 'text', default: '[]' }) tags: string; // JSON 数组，tags[0]=一级知识域（口径同题目/统计）
  @Column({ nullable: true }) relatedCaseId: number; // 关联案例题
  @Column({ type: 'text', nullable: true }) relatedMaterial: string; // 关联论文素材（文本，论文模块属 TASK-013）
  @Column({ default: 'manual' }) source: string; // adr | manual | import
  // TASK-009：人工确认闸门（非空=已确认可训练；草稿全文仅 owner 可见，用于人工核对）
  @Column({ type: 'datetime', nullable: true }) verifiedAt: Date;
  @Column() ownerId: number;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

@Entity('decision_card_attempts')
export class DecisionCardAttempt {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() cardId: number;
  @Index() @Column() userId: number;
  @Column({ default: 1 }) attemptNumber: number; // 同卡同人递增
  @Column({ default: 0 }) chosenIndex: number;
  @Column({ default: '' }) chosenName: string; // 所选候选名快照（防卡编辑后历史漂移）
  @Column({ type: 'text' }) reasoning: string; // 先作答理由（揭示参考结论前提交）
  // JSON: 遗漏类型数组（复盘时写入）
  @Column({ type: 'text', default: '[]' }) missedTypesJson: string;
  @Column({ type: 'text', nullable: true }) missedNotes: string;
  @Column({ type: 'datetime', nullable: true }) reviewedAt: Date;
  @CreateDateColumn() createdAt: Date;
}

/* ============ 调优批次 1（2026-10-19）：拿不准标记 / 积分 / 扫描入库 ============ */

/** 拿不准标记 + 待回看清单（需求2）：判分后答对也保留，已掌握（masteredAt）退出 SM-2 复习队列 */
@Entity('uncertain_marks')
export class UncertainMark {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() userId: number;
  // questionId/caseId+subIndex 二选一：练习/考试标记 Question 表题目；案例标记子问题
  @Index() @Column({ type: 'integer', nullable: true }) questionId: number;
  @Column({ type: 'integer', nullable: true }) caseId: number;
  @Column({ type: 'integer', nullable: true }) subIndex: number;
  @Column({ default: 'practice' }) source: string; // practice | exam | case
  @Column({ type: 'text', nullable: true }) userAnswer: string; // 标记时我的作答快照
  @Column({ type: 'integer', nullable: true }) isCorrect: number; // 0/1/null（案例不自动判分）
  // SM-2 简化调度（复用 common.nextIntervalDays/dueDate，与 review.ts 同口径）
  @Column({ default: 0 }) reviewCount: number;
  @Column({ default: 0 }) lapses: number;
  @Column({ nullable: true }) dueAt: Date;
  @Column({ nullable: true }) lastReviewAt: Date;
  @CreateDateColumn() createdAt: Date;
  @Column({ type: 'datetime', nullable: true }) masteredAt: Date;
}

/** 积分明细（需求5）；refType: question-verify | bank-exchange | entitlement（占位） */
@Entity('point_logs')
export class PointLog {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() userId: number;
  @Column() delta: number; // 正=获得，负=消耗
  @Column({ type: 'text', default: '' }) reason: string;
  @Column({ default: '' }) refType: string;
  @Column({ type: 'integer', nullable: true }) refId: number;
  @CreateDateColumn() createdAt: Date;
}

/** 积分兑换解锁记录（需求5）：(userId, bankId) 幂等 */
@Entity('bank_unlocks')
export class BankUnlock {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() userId: number;
  @Index() @Column() bankId: number;
  @Column({ default: 0 }) pointsSpent: number;
  @CreateDateColumn() createdAt: Date;
}

/** 扫描入库任务（需求1） */
@Entity('scan_jobs')
export class ScanJob {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() userId: number;
  @Column() bankId: number;
  @Column({ type: 'text', default: '' }) fileName: string;
  @Column({ default: 'pending' }) status: string; // pending | processing | done | failed
  @Column({ default: 0 }) totalPages: number;
  @Column({ default: 0 }) questionCount: number;
  @Column({ default: 0 }) importedCount: number;
  // 如「检测到灰度扫描件，请用彩色扫描（红笔错题标记无法识别，可人工勾选）」
  @Column({ type: 'text', nullable: true }) warning: string;
  @Column({ type: 'text', nullable: true }) error: string;
  @CreateDateColumn() createdAt: Date;
  @Column({ type: 'datetime', nullable: true }) finishedAt: Date;
}

/** 扫描识别条目：kind=question 题目候选 / kind=analysis 待挂接解析（需求1） */
@Entity('scan_job_items')
export class ScanJobItem {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() jobId: number;
  @Column({ default: 'question' }) kind: string; // question | analysis
  @Column({ type: 'text', default: '' }) questionNo: string;
  @Column({ type: 'text', default: '' }) rawText: string; // OCR 识别原文
  @Column({ type: 'text', default: '{}' }) structuredJson: string; // {type,content,options,answer,analysis,difficulty,tags}
  @Column({ default: 0 }) confidence: number; // 0-100，低置信度在预览页标出
  @Column({ default: 'pending' }) status: string; // pending | imported | manual | failed
  @Column({ default: 0 }) wrongMark: number; // 红笔圈中=1，入库时自动进错题本
  @Column({ type: 'integer', nullable: true }) linkedItemId: number; // analysis 条目人工指定归属的题目条目
  @Column({ type: 'integer', nullable: true }) questionId: number; // 入库后写回 Question.id
  @CreateDateColumn() createdAt: Date;
}

/** 账号级备考岗位：只保存学习入口，不关联或级联删除题库、论文、案例及作答历史 */
@Entity('study_posts')
@Index('IDX_study_posts_user_subject', ['userId', 'subject'], { unique: true })
export class StudyPost {
  @PrimaryGeneratedColumn() id: number;
  @Index() @Column() userId: number;
  @Column({ length: 50 }) subject: string;
  @CreateDateColumn() createdAt: Date;
}

/* ============ 学习计划（P07） ============ */
/** 学习计划：按周/月组织的备考计划，examDate 用作倒计时与进度基线
 *  索引用显式命名，与迁移 20261127100000 一致：synchronize 与迁移建出的是同一批索引，不会各建一套 */
@Entity('study_plans')
@Index('IDX_study_plans_userId', ['userId'])
export class StudyPlan {
  @PrimaryGeneratedColumn() id: number;
  @Column() userId: number;
  @Column({ length: 100 }) title: string;
  @Column({ length: 50, default: '' }) subject: string;
  @Column({ type: 'date', nullable: true }) examDate: string; // YYYY-MM-DD
  @Column({ length: 16, default: 'active' }) status: string; // active | archived
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

/** 计划任务：weekKey 为 ISO 周（如 2026-W49）；targetType/targetId 仅留作未来跳转，本期不联动 */
@Entity('study_tasks')
@Index('IDX_study_tasks_planId', ['planId'])
@Index('IDX_study_tasks_userId', ['userId'])
@Index('IDX_study_tasks_weekKey', ['weekKey'])
export class StudyTask {
  @PrimaryGeneratedColumn() id: number;
  @Column() planId: number;
  @Column() userId: number;
  @Column({ length: 200 }) title: string;
  @Column({ length: 20, default: '' }) phase: string; // P1/P2/P3 或自由文本
  @Column({ length: 10, default: '' }) weekKey: string; // 2026-W49
  @Column({ length: 10, default: '' }) subjectArea: string; // 案例 | 论文 | 综合
  @Column({ length: 16, default: 'none' }) targetType: string; // none | practice | review | essay | case | mock
  @Column({ type: 'integer', nullable: true }) targetId: number;
  @Column({ length: 10, default: 'todo' }) status: string; // todo | done | skipped
  @Column({ type: 'datetime', nullable: true }) doneAt: Date;
  @Column({ type: 'text', default: '' }) notes: string;
  @CreateDateColumn() createdAt: Date;
  @UpdateDateColumn() updatedAt: Date;
}

export const entities = [User, StudyPost, StudyPlan, StudyTask, QuestionBank, Question, QuestionStat, PracticeSession, PracticeAnswer, WrongQuestion, ReviewLog, Exam, ExamPaper, ExamRecord, AiConfig, AiJob, KbDocument, KbChunk, KbVector, CaseQuestion, CaseRecord, EssayQuestion, EssayRecord, DecisionCard, DecisionCardAttempt, UncertainMark, PointLog, BankUnlock, ScanJob, ScanJobItem];
