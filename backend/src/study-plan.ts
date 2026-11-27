/**
 * P07：学习计划
 *
 * 设计要点：
 *  - 计划（StudyPlan）+ 周任务（StudyTask）按用户隔离；所有读写均以 id + userId 双重限定。
 *  - weekKey 为 ISO-8601 周键（如 2026-W49），按服务器本地时区计算，用于按周分组展示。
 *  - 任务支持单条与批量（body 传数组逐条校验后创建）；批量与删计划为多表/多行写入，走事务。
 *  - targetType/targetId 仅留作未来跳转与统计联动，本期不校验引用、不实现联动。
 *  - 归档（status=archived）只影响列表与周摘要选中的计划，不删除任何任务数据。
 */
import { Module, Controller, Get, Post, Patch, Delete, Body, Param, Query, Injectable, UseGuards, NotFoundException, BadRequestException, ParseIntPipe } from '@nestjs/common';
import { TypeOrmModule, InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { IsString, IsOptional, IsInt, Min, Length, IsIn, Matches, validate } from 'class-validator';
import { Transform, plainToInstance } from 'class-transformer';
import { StudyPlan, StudyTask } from './entities';
import { JwtAuthGuard, CurrentUser } from './common';

/* ---------- 常量与周工具 ---------- */
export const SUBJECT_AREAS = ['案例', '论文', '综合'] as const;
export const TASK_STATUSES = ['todo', 'done', 'skipped'] as const;
const WEEK_KEY_RE = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BATCH_TASKS = 50;

/** ISO-8601 周键（如 2026-W49）：取本地日期所在周，周一为一周起点 */
export function isoWeekKey(input: Date = new Date()): string {
  const d = new Date(Date.UTC(input.getFullYear(), input.getMonth(), input.getDate()));
  const day = d.getUTCDay() || 7; // 周日=7
  d.setUTCDate(d.getUTCDate() + 4 - day); // 定位到本周四，保证落在本 ISO 年内
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** 距目标日期天数（按本地时区、零点对零点；今天=0，已过为负） */
function daysUntil(dateStr: string): number {
  const target = new Date(`${dateStr}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

/* ---------- DTO ---------- */
export class CreatePlanDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(1, 100) title!: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(0, 50) subject?: string;
  @IsOptional() @Matches(DATE_RE, { message: '考试日期格式应为 YYYY-MM-DD' })
  examDate?: string;
}

export class UpdatePlanDto {
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(1, 100) title?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(0, 50) subject?: string;
  // PATCH 传 null 表示清除考试日期（IsOptional 跳过 null，只校验非空值）
  @IsOptional() @Matches(DATE_RE, { message: '考试日期格式应为 YYYY-MM-DD' })
  examDate?: string | null;
  @IsOptional() @IsIn(['active', 'archived']) status?: string;
}

export class CreateTaskDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(1, 200) title!: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(0, 20) phase?: string;
  @IsOptional() @Matches(WEEK_KEY_RE, { message: '周格式应为 YYYY-Www（如 2026-W49）' })
  weekKey?: string;
  @IsOptional() @IsIn(SUBJECT_AREAS) subjectArea?: string;
  @IsOptional() @IsIn(['none', 'practice', 'review', 'essay', 'case', 'mock']) targetType?: string;
  @IsOptional() @IsInt() @Min(1) targetId?: number;
  @IsOptional() @IsString() @Length(0, 1000) notes?: string;
}

export class UpdateTaskDto {
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(1, 200) title?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Length(0, 20) phase?: string;
  @IsOptional() @Matches(WEEK_KEY_RE, { message: '周格式应为 YYYY-Www（如 2026-W49）' })
  weekKey?: string;
  @IsOptional() @IsIn(SUBJECT_AREAS) subjectArea?: string;
  @IsOptional() @IsString() @Length(0, 1000) notes?: string;
  @IsOptional() @IsIn(TASK_STATUSES) status?: string;
}

/* ---------- Service ---------- */
@Injectable()
export class StudyPlanService {
  constructor(
    @InjectRepository(StudyPlan) private plans: Repository<StudyPlan>,
    @InjectRepository(StudyTask) private tasks: Repository<StudyTask>,
    @InjectDataSource() private dataSource: DataSource,
  ) {}

  /** 计划归属校验：不存在或非本人一律 404，不区分“不存在”与“无权” */
  private async assertPlan(planId: number, userId: number): Promise<StudyPlan> {
    const plan = await this.plans.findOneBy({ id: planId, userId });
    if (!plan) throw new NotFoundException('学习计划不存在');
    return plan;
  }

  /** 逐分量回读校验真实日历日期（V8 对 2027-02-30 这类 ISO 串会回滚成 3 月，不能用 NaN 判断） */
  private assertValidDate(value: string) {
    const [y, m, d] = value.split('-').map(Number);
    const probe = new Date(y, m - 1, d);
    if (!y || probe.getFullYear() !== y || probe.getMonth() !== m - 1 || probe.getDate() !== d) {
      throw new BadRequestException('考试日期不是有效日期');
    }
  }

  private planView(p: StudyPlan, taskCount = 0, doneCount = 0) {
    return {
      id: p.id, title: p.title, subject: p.subject, examDate: p.examDate,
      status: p.status, taskCount, doneCount, createdAt: p.createdAt, updatedAt: p.updatedAt,
    };
  }

  private taskView(t: StudyTask) {
    return {
      id: t.id, planId: t.planId, title: t.title, phase: t.phase, weekKey: t.weekKey,
      subjectArea: t.subjectArea, targetType: t.targetType, targetId: t.targetId,
      status: t.status, doneAt: t.doneAt, notes: t.notes, createdAt: t.createdAt,
    };
  }

  async list(userId: number) {
    const plans = await this.plans.find({ where: { userId }, order: { status: 'ASC', id: 'DESC' } });
    if (!plans.length) return { items: [] };
    const counts = await this.tasks.createQueryBuilder('t')
      .select('t.planId', 'planId')
      .addSelect('COUNT(*)', 'total')
      .addSelect(`SUM(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END)`, 'done')
      .where('t.userId = :userId', { userId })
      .groupBy('t.planId')
      .getRawMany();
    const countMap = new Map(counts.map(c => [Number(c.planId), { total: Number(c.total), done: Number(c.done) }]));
    return {
      items: plans.map(p => {
        const c = countMap.get(p.id) || { total: 0, done: 0 };
        return this.planView(p, c.total, c.done);
      }),
    };
  }

  async create(userId: number, dto: CreatePlanDto) {
    if (dto.examDate) this.assertValidDate(dto.examDate);
    const plan = await this.plans.save(this.plans.create({
      userId,
      title: dto.title,
      subject: dto.subject || '',
      examDate: dto.examDate || null,
    }));
    return this.planView(plan);
  }

  async detail(planId: number, userId: number) {
    const plan = await this.assertPlan(planId, userId);
    const tasks = await this.tasks.find({ where: { planId, userId }, order: { weekKey: 'ASC', id: 'ASC' } });
    return { ...this.planView(plan), tasks: tasks.map(this.taskView) };
  }

  async update(planId: number, userId: number, dto: UpdatePlanDto) {
    const plan = await this.assertPlan(planId, userId);
    if (dto.examDate) this.assertValidDate(dto.examDate);
    if (dto.title !== undefined) plan.title = dto.title;
    if (dto.subject !== undefined) plan.subject = dto.subject || '';
    if (dto.examDate !== undefined) plan.examDate = dto.examDate || null;
    if (dto.status !== undefined) plan.status = dto.status;
    await this.plans.save(plan);
    return { id: plan.id };
  }

  /** 删计划连同其任务，事务保证不留半成品 */
  async remove(planId: number, userId: number) {
    await this.assertPlan(planId, userId);
    await this.dataSource.transaction(async (em) => {
      await em.getRepository(StudyTask).delete({ planId, userId });
      await em.getRepository(StudyPlan).delete({ id: planId, userId });
    });
    return { ok: true };
  }

  async listTasks(planId: number, userId: number, weekKey?: string) {
    await this.assertPlan(planId, userId);
    const where: { planId: number; userId: number; weekKey?: string } = { planId, userId };
    if (weekKey) where.weekKey = weekKey;
    const tasks = await this.tasks.find({ where, order: { id: 'ASC' } });
    return { items: tasks.map(this.taskView) };
  }

  /** 加任务：body 为单对象或数组；逐条 DTO 校验后事务内创建 */
  async addTasks(planId: number, userId: number, rawItems: unknown[]) {
    await this.assertPlan(planId, userId);
    if (!rawItems.length) throw new BadRequestException('未提供任务内容');
    if (rawItems.length > MAX_BATCH_TASKS) throw new BadRequestException(`单次最多添加 ${MAX_BATCH_TASKS} 条任务`);
    const dtos: CreateTaskDto[] = [];
    for (const [index, item] of rawItems.entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new BadRequestException(`第 ${index + 1} 条任务格式不正确`);
      const dto = plainToInstance(CreateTaskDto, item);
      const errors = await validate(dto, { whitelist: true });
      if (errors.length) {
        const msgs = errors.flatMap(e => Object.values(e.constraints || {})).join('；');
        throw new BadRequestException(`第 ${index + 1} 条任务不合法：${msgs}`);
      }
      dtos.push(dto);
    }
    const saved = await this.dataSource.transaction(async (em) => {
      const repo = em.getRepository(StudyTask);
      const entities = dtos.map(dto => repo.create({
        planId, userId,
        title: dto.title,
        phase: dto.phase || '',
        weekKey: dto.weekKey || '',
        subjectArea: dto.subjectArea || '',
        targetType: dto.targetType || 'none',
        targetId: dto.targetId ?? null,
        notes: dto.notes || '',
      }));
      return repo.save(entities);
    });
    return { created: saved.length, items: saved.map(this.taskView) };
  }

  async updateTask(planId: number, taskId: number, userId: number, dto: UpdateTaskDto) {
    const task = await this.tasks.findOneBy({ id: taskId, planId, userId });
    if (!task) throw new NotFoundException('任务不存在');
    if (dto.title !== undefined) task.title = dto.title;
    if (dto.phase !== undefined) task.phase = dto.phase || '';
    if (dto.weekKey !== undefined) task.weekKey = dto.weekKey;
    if (dto.subjectArea !== undefined) task.subjectArea = dto.subjectArea;
    if (dto.notes !== undefined) task.notes = dto.notes || '';
    if (dto.status !== undefined) {
      task.status = dto.status;
      // 完成时间取首次完成时刻：done→done（如仅改备注）不重置，回退到 todo/skipped 清空
      task.doneAt = dto.status === 'done' ? (task.doneAt || new Date()) : null;
    }
    await this.tasks.save(task);
    return this.taskView(task);
  }

  async removeTask(planId: number, taskId: number, userId: number) {
    const task = await this.tasks.findOneBy({ id: taskId, planId, userId });
    if (!task) throw new NotFoundException('任务不存在');
    await this.tasks.remove(task);
    return { ok: true };
  }

  /** 进度汇总：总任务/已完成/按科目完成率/距考试天数 */
  async progress(planId: number, userId: number) {
    const plan = await this.assertPlan(planId, userId);
    const tasks = await this.tasks.find({ where: { planId, userId } });
    const total = tasks.length;
    const done = tasks.filter(t => t.status === 'done').length;
    const skipped = tasks.filter(t => t.status === 'skipped').length;
    const bySubjectArea = SUBJECT_AREAS.map(area => {
      const areaTasks = tasks.filter(t => t.subjectArea === area);
      const areaDone = areaTasks.filter(t => t.status === 'done').length;
      return {
        subjectArea: area, total: areaTasks.length, done: areaDone,
        rate: areaTasks.length ? Math.round((areaDone / areaTasks.length) * 100) : 0,
      };
    }).filter(a => a.total > 0);
    return {
      total, done, skipped,
      rate: total ? Math.round((done / total) * 100) : 0,
      bySubjectArea,
      examDate: plan.examDate,
      daysToExam: plan.examDate ? daysUntil(plan.examDate) : null,
    };
  }

  /** Dashboard 周摘要：取最近更新的 active 计划与当前 ISO 周的任务数（无计划时 plan 为 null） */
  async weekSummary(userId: number) {
    const plan = await this.plans.findOne({ where: { userId, status: 'active' }, order: { updatedAt: 'DESC', id: 'DESC' } });
    const weekKey = isoWeekKey();
    if (!plan) return { plan: null, weekKey, total: 0, done: 0 };
    const tasks = await this.tasks.find({ where: { planId: plan.id, userId, weekKey } });
    const done = tasks.filter(t => t.status === 'done').length;
    return {
      plan: { id: plan.id, title: plan.title, examDate: plan.examDate },
      weekKey, total: tasks.length, done,
    };
  }
}

/* ---------- Controller ---------- */
@UseGuards(JwtAuthGuard)
@Controller('study-plans')
export class StudyPlanController {
  constructor(private svc: StudyPlanService) {}

  @Get() list(@CurrentUser() u: any) { return this.svc.list(u.id); }
  @Post() create(@CurrentUser() u: any, @Body() dto: CreatePlanDto) { return this.svc.create(u.id, dto); }
  // 静态路由必须声明在动态 :id 之前
  @Get('week-summary') weekSummary(@CurrentUser() u: any) { return this.svc.weekSummary(u.id); }

  @Get(':id') detail(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.detail(id, u.id); }
  @Patch(':id') update(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePlanDto) { return this.svc.update(id, u.id, dto); }
  @Delete(':id') remove(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.remove(id, u.id); }
  @Get(':id/progress') progress(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number) { return this.svc.progress(id, u.id); }
  @Get(':id/tasks') tasks(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Query('weekKey') weekKey?: string) { return this.svc.listTasks(id, u.id, weekKey); }
  // body 支持单对象或数组（批量逐条创建），由服务内 DTO 校验兜底
  @Post(':id/tasks') addTasks(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Body() body: unknown) {
    return this.svc.addTasks(id, u.id, Array.isArray(body) ? body : [body]);
  }
  @Patch(':id/tasks/:taskId') updateTask(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Param('taskId', ParseIntPipe) taskId: number, @Body() dto: UpdateTaskDto) { return this.svc.updateTask(id, taskId, u.id, dto); }
  @Delete(':id/tasks/:taskId') removeTask(@CurrentUser() u: any, @Param('id', ParseIntPipe) id: number, @Param('taskId', ParseIntPipe) taskId: number) { return this.svc.removeTask(id, taskId, u.id); }
}

/* ---------- Module ---------- */
@Module({
  imports: [TypeOrmModule.forFeature([StudyPlan, StudyTask])],
  controllers: [StudyPlanController],
  providers: [StudyPlanService],
})
export class StudyPlanModule {}
