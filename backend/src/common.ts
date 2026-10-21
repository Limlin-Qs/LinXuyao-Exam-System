import { createParamDecorator, ExecutionContext, Injectable, CanActivate, SetMetadata, UnauthorizedException, BadGatewayException, BadRequestException, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import { Question, WrongQuestion, QuestionStat } from './entities';

/* ---------- 当前登录用户 ---------- */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest();
  return req.user;
});

/* ---------- JWT 登录守卫 ---------- */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}

/* ---------- 角色守卫 ---------- */
export const Roles = (...roles: string[]) => SetMetadata('roles', roles);
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.get<string[]>('roles', ctx.getHandler());
    if (!roles || roles.length === 0) return true;
    const { user } = ctx.switchToHttp().getRequest();
    return !!user && roles.includes(user.role);
  }
}

/* ---------- JWT 策略 ---------- */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(cfg: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: cfg.get('JWT_SECRET', 'linxunyao-dev-secret-please-change'),
    });
  }
  async validate(payload: any) {
    if (!payload || !payload.sub) throw new UnauthorizedException();
    return { id: payload.sub, username: payload.username, role: payload.role };
  }
}

/* ---------- 工具 ---------- */
export const toArr = (s: any): any[] => {
  try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};
export const toJson = (s: any, def: any) => {
  try {
    const v = JSON.parse(s ?? 'null');
    return v ?? def;
  } catch { return def; }
};
export const norm = (s: string) => (s || '').trim().replace(/\s+/g, ' ').toLowerCase();

/* ---------- 组卷/押题统一题池口径 ----------
 * 规则（调优批次2/#11 审核门，2026-10-20 收口）：
 *   - 所有题目（手工/导入/扫描/AI 生成，含管理员上传）一律经人工审核，verifiedAt 非空（已过审）才可进正式卷
 *   - 打回（rejectedAt 非空）与待审核题不进练习题池与组卷/押题题池
 *   - 真题（source=real-exam）官方不公布答案，答案未经人工核对不得当作标准答案使用
 * 历史数据由 migrate-review-gate.ts 回填（非 AI 非真题存量题视为已过审）。
 */
export const REAL_EXAM_SOURCE = 'real-exam';

/** 判断题目是否可进入正式组卷/押题口径（exams.ts 组卷、ai.ts 押题、practice.ts 练习题池共用，避免口径分叉） */
export const isExamPoolEligible = (q: { verifiedAt?: Date | null }): boolean => !!q.verifiedAt;

/**
 * 案例题/论文题准入闸门（供 cases.ts / essays.ts 共用）：
 *   - 非 AI 题：可进入案例/论文训练池
 *   - AI 生成题：verifiedAt 非空（已人工确认）才可进入
 *   - 真题（source=real-exam）：答案未经人工核实（verifiedAt 为空）不得进入正式训练池
 * 注意（#11 审核门，2026-10-20）：题目（Question）已收口为 verifiedAt-only 严格口径；
 * 案例题/论文题沿用本口径与各自的批量核实入口，未纳入统一审核门（如需统一另立批次）。
 */
export const isCaseExamPoolEligible = (c: { aiGenerated?: number | boolean | null; verifiedAt?: Date | null; source?: string | null }): boolean =>
  !!c.verifiedAt || (!c.aiGenerated && c.source !== REAL_EXAM_SOURCE);

/** 客观题自动判分；简答返回 null（需人工/AI 判分） */
export function grade(question: Question, userAnswer: string): boolean | null {
  if (userAnswer == null || String(userAnswer).trim() === '') return question.type === 'essay' ? null : false;
  const ua = String(userAnswer);
  switch (question.type) {
    case 'single':
    case 'judge':
      return norm(ua) === norm(question.answer);
    case 'multiple': {
      const a = norm(ua).split(',').filter(Boolean).sort().join(',');
      const b = norm(question.answer).split(',').filter(Boolean).sort().join(',');
      return a === b;
    }
    case 'fill': {
      const slots = String(question.answer).split('|').map(norm);
      const given = ua.split('|').map(norm);
      return slots.length === given.length && slots.every((s, i) => given[i] === s);
    }
    case 'essay':
      return null;
    default:
      return false;
  }
}

/* ---------- 间隔重复（SM-2 简化版） ---------- */
const INTERVALS = [1, 2, 4, 7, 15, 30, 60];
export function nextIntervalDays(reviewCount: number, rating: number): number {
  const base = INTERVALS[Math.min(reviewCount, INTERVALS.length - 1)] || 30;
  if (rating >= 4) return base * 2;
  if (rating === 3) return base;
  return 1; // 评分为 0-2 视为没掌握，明天再看
}
export function dueDate(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** 计算热度：按天加权（近期命中权重高），用于押题排序 */
export function calcHeat(daily: Record<string, number>): number {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  let heat = 0;
  for (const [day, count] of Object.entries(daily || {})) {
    const age = Math.floor((now.getTime() - new Date(day).getTime()) / 86400000);
    if (age >= 0) heat += count * Math.pow(0.85, age);
  }
  return Math.min(100, Math.round(heat * 8));
}

/**
 * 答题结果统一落库（须在调用方的事务内执行）：
 * 1) 更新 question_stats（总作答/正确数/按日频次/热度）——押题数据源
 * 2) 答错进入错题本；掌握状态重置（updateWrong=false 时跳过，用于复习流程自有 SM-2 调度）
 */
export async function recordOutcome(
  manager: EntityManager,
  userId: number,
  bankId: number,
  question: Question,
  isCorrect: boolean | null,
  updateWrong: boolean = true,
) {
  const today = new Date().toISOString().slice(0, 10);
  const statRepo = manager.getRepository(QuestionStat);
  let st = await statRepo.findOneBy({ questionId: question.id });
  if (!st) st = statRepo.create({ questionId: question.id, bankId });
  st.totalAttempts = (st.totalAttempts || 0) + 1;
  if (isCorrect === true) st.correctCount = (st.correctCount || 0) + 1;
  const daily = toJson(st.dailyJson, {});
  daily[today] = (daily[today] || 0) + 1;
  st.dailyJson = JSON.stringify(daily);
  st.heatScore = calcHeat(daily);
  await statRepo.save(st);

  if (updateWrong && isCorrect === false) {
    const wrongRepo = manager.getRepository(WrongQuestion);
    let w = await wrongRepo.findOneBy({ userId, questionId: question.id });
    if (!w) w = wrongRepo.create({ userId, questionId: question.id, bankId, firstWrongAt: new Date(), wrongCount: 0, reviewCount: 0, lapses: 0 });
    w.wrongCount = (w.wrongCount || 0) + 1;
    w.mastered = 0;
    w.lastReviewAt = new Date();
    w.dueAt = new Date(); // 新错题立即进入复习队列
    await wrongRepo.save(w);
  }
}

/* ---------- AI 统一适配器（OpenAI 兼容协议） ---------- */
export interface ChatMsg { role: 'system' | 'user' | 'assistant'; content: string; }

/**
 * #12 AI 配置收敛：唯一配置源是 backend/.env（AI_API_KEY 必填，AI_BASE_URL / AI_MODEL 可选）。
 * 数据库 ai_configs 不再作为覆盖路径，前端只读展示状态。
 */
export function aiEnvConfig() {
  const apiKey = process.env.AI_API_KEY || '';
  return {
    baseUrl: process.env.AI_BASE_URL || 'https://api.deepseek.com',
    model: process.env.AI_MODEL || 'deepseek-chat',
    apiKey,
    // 脱敏尾号：只暴露最后 4 位，用于状态展示与报错诊断对齐
    apiKeyTail: apiKey ? `••••${apiKey.slice(-4)}` : '',
  };
}

export function envAiClient(): AIClient {
  const c = aiEnvConfig();
  if (!c.apiKey) throw new BadRequestException('AI 未配置：请在 backend/.env 设置 AI_API_KEY（可选 AI_BASE_URL / AI_MODEL）并重启后端');
  return new AIClient(c);
}

export class AIClient {
  private static readonly logger = new Logger('AIClient');

  constructor(private opts: { baseUrl: string; apiKey?: string; model: string }) {}

  private endpoint() { return this.opts.baseUrl.replace(/\/+$/, '') + '/chat/completions'; }

  /** 报错诊断信息：模型 @ 服务 + key 尾号（脱敏，不回显完整密钥与上游正文） */
  private diag() {
    let host = this.opts.baseUrl;
    try { host = new URL(this.opts.baseUrl).host; } catch { /* 非法地址时原样展示 */ }
    const tail = this.opts.apiKey ? `••••${this.opts.apiKey.slice(-4)}` : '未配置';
    return `${this.opts.model} @ ${host}（key ${tail}）`;
  }

  async chat(messages: ChatMsg[], opts: { temperature?: number; maxTokens?: number; json?: boolean } = {}): Promise<string> {
    const body: any = { model: this.opts.model, messages, temperature: opts.temperature ?? 0.7, max_tokens: opts.maxTokens ?? 2048 };
    if (opts.json) body.response_format = { type: 'json_object' };
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.opts.apiKey) headers.Authorization = `Bearer ${this.opts.apiKey}`;
    let res: Response;
    try {
      res = await fetch(this.endpoint(), { method: 'POST', headers, body: JSON.stringify(body) });
    } catch {
      AIClient.logger.warn(`AI 服务连接失败 ${this.diag()}`);
      throw new BadGatewayException(`AI 服务连接失败：${this.diag()}，请检查 AI_BASE_URL 与网络`);
    }
    if (!res.ok) {
      // 上游响应正文不写入日志或错误信息（可能含敏感内容），只保留状态码
      AIClient.logger.warn(`AI 调用失败 HTTP ${res.status} ${this.diag()}`);
      const hint = res.status === 401 || res.status === 403
        ? `鉴权失败，请检查 .env 中 AI_API_KEY 是否正确（当前 ${this.diag()}）`
        : res.status === 404
          ? `服务地址或模型不存在，请检查 AI_BASE_URL / AI_MODEL（当前 ${this.diag()}）`
          : res.status === 429 ? '触发上游限流，请稍后重试' : '上游服务异常，请稍后重试';
      throw new BadGatewayException(`AI 调用失败（HTTP ${res.status}）：${hint}`);
    }
    let data: any;
    try {
      data = await res.json();
    } catch {
      AIClient.logger.warn(`AI 响应解析失败 HTTP ${res.status}`);
      throw new BadGatewayException('AI 服务返回了无法解析的响应，请稍后重试');
    }
    return data?.choices?.[0]?.message?.content ?? '';
  }

  async chatJSON(messages: ChatMsg[], opts: { temperature?: number; maxTokens?: number } = {}): Promise<any> {
    const text = await this.chat(messages, { ...opts, json: true });
    try { return JSON.parse(text); } catch {
      // 不回显模型原文，避免生成内容进入普通日志
      AIClient.logger.warn('AI 未返回合法 JSON');
      throw new BadGatewayException('AI 未返回合法 JSON，请稍后重试');
    }
  }
}
