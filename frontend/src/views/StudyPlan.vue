<template>
  <div class="page">
    <!-- 三态：加载中 -->
    <div v-if="pageLoading" class="card" style="height:280px" v-loading="true" element-loading-text="正在加载学习计划..."></div>

    <!-- 三态：请求失败 -->
    <div v-else-if="pageError" class="card">
      <el-alert type="error" title="学习计划加载失败" :description="pageError" :closable="false" show-icon />
      <div style="margin-top:14px">
        <el-button type="primary" :loading="pageLoading" @click="loadPlans">重试</el-button>
      </div>
    </div>

    <!-- 三态：空数据（无计划时的引导空态） -->
    <div v-else-if="!plans.length" class="card">
      <EmptyState
        description="还没有学习计划。创建一份按周组织的备考计划，把你的半年规划拆成每周任务。"
        action-text="创建学习计划"
        @action="openPlanDialog()"
      />
    </div>

    <template v-else>
      <!-- 当前计划卡：倒计时 + 总进度 + 分科目完成率 -->
      <div class="card" style="margin-bottom:14px" v-loading="progressLoading">
        <div class="between mb">
          <div class="flex gap" style="min-width:0">
            <el-select :model-value="currentPlanId" style="width:240px" @change="onPlanChange">
              <el-option v-for="p in plans" :key="p.id" :label="p.title + (p.status === 'archived' ? '（已归档）' : '')" :value="p.id" />
            </el-select>
            <el-tag v-if="plan?.subject" effect="plain">{{ plan.subject }}</el-tag>
            <el-tag v-if="plan?.status === 'archived'" type="info" effect="plain">已归档</el-tag>
          </div>
          <div class="flex gap" style="flex-shrink:0">
            <el-button size="small" @click="openPlanDialog(plan)">编辑</el-button>
            <el-button v-if="plan?.status === 'active'" size="small" @click="archivePlan">归档</el-button>
            <el-button size="small" type="danger" plain @click="deletePlan">删除</el-button>
            <el-button type="primary" size="small" @click="openTaskDialog">添加任务</el-button>
          </div>
        </div>

        <div class="plan-meta mb">
          <span v-if="plan?.examDate">
            考试日期 <b>{{ plan.examDate }}</b>
            <el-tag :type="daysTagType" size="small" style="margin-left:8px">{{ countdownText }}</el-tag>
          </span>
          <span v-else class="text-muted">未设置考试日期（编辑计划可补，用于倒计时与进度基线）</span>
          <span class="text-muted">
            总进度 {{ progress.done }}/{{ progress.total }}（{{ progress.rate }}%）
            <template v-if="progress.skipped"> · 已跳过 {{ progress.skipped }}</template>
          </span>
        </div>
        <el-progress :percentage="progress.rate" :stroke-width="14" :show-text="false" />

        <div v-if="progress.bySubjectArea.length" class="area-bars">
          <div v-for="a in progress.bySubjectArea" :key="a.subjectArea" class="area-bar-row">
            <el-tag :type="areaTagType(a.subjectArea)" size="small" effect="plain" style="width:52px;justify-content:center">{{ a.subjectArea }}</el-tag>
            <div class="bar-track"><div class="bar" :style="{ width: a.rate + '%', background: a.rate >= 80 ? '#67c23a' : a.rate >= 40 ? '#e6a23c' : '#409eff' }"></div></div>
            <span class="text-muted" style="width:70px;text-align:right">{{ a.done }}/{{ a.total }}（{{ a.rate }}%）</span>
          </div>
        </div>
      </div>

      <!-- 周任务清单 -->
      <div class="card">
        <div class="between mb">
          <div class="flex gap">
            <el-button-group>
              <el-button size="small" @click="shiftWeek(-1)">‹ 上周</el-button>
              <el-button size="small" :type="isCurrentWeek ? 'primary' : 'default'" @click="goCurrentWeek">本周</el-button>
              <el-button size="small" @click="shiftWeek(1)">下周 ›</el-button>
            </el-button-group>
            <b>{{ week }}</b>
            <span class="text-muted">{{ weekRangeLabel(week) }}</span>
            <span class="text-muted" v-if="!tasksLoading">本周 {{ weekTasks.length }} 项 · 已完成 {{ weekDoneCount }}</span>
          </div>
          <el-button size="small" type="primary" plain @click="openTaskDialog">添加任务</el-button>
        </div>

        <div v-loading="tasksLoading" style="min-height:120px">
          <EmptyState
            v-if="!tasksLoading && !weekTasks.length"
            description="本周暂无任务，可以逐条添加，或用批量粘贴一次导入一周安排。"
            :image-size="60"
            action-text="添加任务"
            @action="openTaskDialog"
          />
          <div v-for="t in weekTasks" :key="t.id" class="task-row" :class="{ 'task-done': t.status === 'done', 'task-skipped': t.status === 'skipped' }">
            <el-checkbox
              :model-value="t.status === 'done'"
              :disabled="taskBusyId === t.id"
              @change="(v) => toggleDone(t, !!v)"
            />
            <span class="task-title" :title="t.title">{{ t.title }}</span>
            <el-tag v-if="t.subjectArea" :type="areaTagType(t.subjectArea)" size="small" effect="plain">{{ t.subjectArea }}</el-tag>
            <el-tag v-if="t.phase" type="info" size="small" effect="plain">{{ t.phase }}</el-tag>
            <el-tag v-if="t.status === 'skipped'" type="info" size="small" effect="plain">已跳过</el-tag>
            <span v-if="t.doneAt" class="text-muted task-doneat">完成于 {{ fmtDoneAt(t.doneAt) }}</span>
            <div class="task-ops">
              <el-button v-if="t.status !== 'done'" link size="small" :disabled="taskBusyId === t.id" @click="toggleSkipped(t)">
                {{ t.status === 'skipped' ? '恢复' : '跳过' }}
              </el-button>
              <el-button link size="small" type="danger" :disabled="taskBusyId === t.id" @click="deleteTask(t)">删除</el-button>
            </div>
            <el-input
              v-model="t.notes"
              size="small"
              class="task-notes"
              placeholder="备注 / 自评分（失焦保存）"
              :disabled="taskBusyId === t.id"
              @blur="saveNotes(t)"
            />
          </div>
        </div>
      </div>
    </template>

    <!-- 计划创建/编辑 -->
    <el-dialog v-model="planDlg" :title="planForm.id ? '编辑计划' : '创建学习计划'" width="460px" @closed="resetPlanForm">
      <el-form label-width="90px">
        <el-form-item label="计划标题" required>
          <el-input v-model="planForm.title" maxlength="100" show-word-limit placeholder="如：软考架构师三战" />
        </el-form-item>
        <el-form-item label="备考科目">
          <el-input v-model="planForm.subject" maxlength="50" placeholder="如：系统架构设计师" />
        </el-form-item>
        <el-form-item label="考试日期">
          <el-date-picker v-model="planForm.examDate" type="date" value-format="YYYY-MM-DD" placeholder="用于倒计时与进度基线" style="width:100%" clearable />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="planDlg = false">取消</el-button>
        <el-button type="primary" :loading="planSaving" @click="savePlan">保存</el-button>
      </template>
    </el-dialog>

    <!-- 任务添加：单条 / 批量粘贴 -->
    <el-dialog v-model="taskDlg" title="添加任务" width="560px" @closed="resetTaskForm">
      <el-form label-width="90px">
        <el-form-item label="录入模式">
          <el-radio-group v-model="taskForm.mode">
            <el-radio-button value="single">单条</el-radio-button>
            <el-radio-button value="batch">批量粘贴</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="taskForm.mode === 'single'" label="任务标题" required>
          <el-input v-model="taskForm.title" maxlength="200" show-word-limit placeholder="如：案例：2023下真题 90min 动手写" />
        </el-form-item>
        <el-form-item v-else label="任务清单">
          <el-input
            v-model="taskForm.batchText"
            type="textarea"
            :rows="8"
            placeholder="一行一条任务。行首带「案例：/论文：/综合：」可自动识别科目，如：&#10;案例：2019下真题 90min 严格计时动手写&#10;论文：成稿①改机考打字复写（2500字/2h 计时）&#10;综合：错题章节碎片刷题 ×2（各30min）"
          />
          <div class="text-muted" style="font-size:12px">识别到 {{ batchLines.length }} 条任务</div>
        </el-form-item>
        <el-form-item label="所属周">
          <el-date-picker v-model="taskForm.date" type="date" placeholder="选择该周内任意一天" style="width:100%" :clearable="false" />
          <div class="text-muted" style="font-size:12px">将加入 {{ taskWeekKey }}（{{ weekRangeLabel(taskWeekKey) }}）</div>
        </el-form-item>
        <el-form-item label="科目">
          <el-radio-group v-model="taskForm.subjectArea">
            <el-radio-button v-for="a in SUBJECT_AREAS" :key="a" :value="a">{{ a }}</el-radio-button>
          </el-radio-group>
          <div v-if="taskForm.mode === 'batch'" class="text-muted" style="font-size:12px;width:100%">行首前缀会覆盖此处选择</div>
        </el-form-item>
        <el-form-item label="阶段">
          <el-select v-model="taskForm.phase" allow-create filterable default-first-option style="width:100%" placeholder="P1 / P2 / P3 或自定义阶段">
            <el-option v-for="ph in PHASES" :key="ph" :label="ph" :value="ph" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="taskForm.mode === 'single'" label="备注">
          <el-input v-model="taskForm.notes" maxlength="1000" placeholder="如：严格计时，对评分标准自评" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="taskDlg = false">取消</el-button>
        <el-button type="primary" :loading="taskSaving" @click="saveTasks">添加</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';
import EmptyState from '../components/EmptyState.vue';
import { isoWeekKey, weekMonday, weekRangeLabel } from '../utils/week';

const SUBJECT_AREAS = ['综合', '案例', '论文'] as const;
const PHASES = ['P1', 'P2', 'P3'];
const AREA_PREFIX_RE = /^(案例|论文|综合)[:：]\s*/;

/* ---------- 页面状态（三态：loading / error / empty） ---------- */
const plans = ref<any[]>([]);
const currentPlanId = ref<number | null>(null);
const pageLoading = ref(true);
const pageError = ref('');

const plan = computed(() => plans.value.find(p => p.id === currentPlanId.value) || null);
const progress = reactive({ total: 0, done: 0, skipped: 0, rate: 0, bySubjectArea: [] as any[], examDate: null as string | null, daysToExam: null as number | null });
const progressLoading = ref(false);

/* ---------- 周任务 ---------- */
const week = ref(isoWeekKey());
const weekTasks = ref<any[]>([]);
const tasksLoading = ref(false);
const taskBusyId = ref(0);
const weekDoneCount = computed(() => weekTasks.value.filter(t => t.status === 'done').length);
const isCurrentWeek = computed(() => week.value === isoWeekKey());

async function loadPlans(keepId?: number) {
  pageLoading.value = !plans.value.length;
  try {
    const res: any = await api.get('/study-plans');
    plans.value = res.items || [];
    pageError.value = '';
    const target = keepId && plans.value.some(p => p.id === keepId)
      ? keepId
      : (plans.value.find(p => p.status === 'active') || plans.value[0])?.id || null;
    currentPlanId.value = target;
    if (target != null) await reloadPlanData();
  } catch (e: any) {
    pageError.value = e?.response?.data?.message || e?.message || '请求失败';
  } finally {
    pageLoading.value = false;
  }
}

async function reloadPlanData() {
  if (currentPlanId.value == null) return;
  progressLoading.value = true;
  tasksLoading.value = true;
  try {
    const [p, t]: any[] = await Promise.all([
      api.get(`/study-plans/${currentPlanId.value}/progress`),
      api.get(`/study-plans/${currentPlanId.value}/tasks`, { params: { weekKey: week.value } }),
    ]);
    Object.assign(progress, p);
    weekTasks.value = t.items || [];
  } finally {
    progressLoading.value = false;
    tasksLoading.value = false;
  }
}

function onPlanChange(id: number) {
  currentPlanId.value = id;
  reloadPlanData();
}

function shiftWeek(delta: number) {
  const monday = weekMonday(week.value);
  if (Number.isNaN(monday.getTime())) return;
  monday.setDate(monday.getDate() + delta * 7);
  week.value = isoWeekKey(monday);
  loadWeekTasks();
}

function goCurrentWeek() {
  week.value = isoWeekKey();
  loadWeekTasks();
}

  async function loadWeekTasks() {
    if (currentPlanId.value == null) return;
    tasksLoading.value = true;
    try {
      const res: any = await api.get(`/study-plans/${currentPlanId.value}/tasks`, { params: { weekKey: week.value } });
      // notesSnapshot：失焦保存时与当前值比较，值没变不发请求（等价 change 的“有修改才保存”语义）
      weekTasks.value = (res.items || []).map(t => ({ ...t, notesSnapshot: t.notes || '' }));
    } finally {
      tasksLoading.value = false;
    }
  }

/* ---------- 计划表单 ---------- */
const planDlg = ref(false);
const planSaving = ref(false);
const planForm = reactive<{ id?: number; title: string; subject: string; examDate: string | null }>({ title: '', subject: '', examDate: null });

function openPlanDialog(target?: any) {
  planForm.id = target?.id;
  planForm.title = target?.title || '';
  planForm.subject = target?.subject || '';
  planForm.examDate = target?.examDate || null;
  planDlg.value = true;
}

function resetPlanForm() {
  planForm.id = undefined;
  planForm.title = '';
  planForm.subject = '';
  planForm.examDate = null;
}

async function savePlan() {
  const title = planForm.title.trim();
  if (!title) return ElMessage.warning('请输入计划标题');
  planSaving.value = true;
  try {
    if (planForm.id) {
      await api.patch(`/study-plans/${planForm.id}`, { title, subject: planForm.subject.trim(), examDate: planForm.examDate || null });
      ElMessage.success('计划已更新');
    } else {
      const created: any = await api.post('/study-plans', { title, subject: planForm.subject.trim(), examDate: planForm.examDate || undefined });
      currentPlanId.value = created.id;
      ElMessage.success('计划已创建');
    }
    planDlg.value = false;
    await loadPlans(planForm.id || currentPlanId.value || undefined);
  } finally {
    planSaving.value = false;
  }
}

async function archivePlan() {
  if (!plan.value) return;
  try {
    await ElMessageBox.confirm(`归档「${plan.value.title}」后它将不再出现在 Dashboard 周摘要中，任务数据保留，可随时恢复。`, '归档计划', { type: 'warning', confirmButtonText: '归档', cancelButtonText: '取消' });
  } catch { return; }
  await api.patch(`/study-plans/${plan.value.id}`, { status: 'archived' });
  ElMessage.success('已归档');
  await loadPlans(plan.value.id);
}

async function deletePlan() {
  if (!plan.value) return;
  try {
    await ElMessageBox.confirm(`删除「${plan.value.title}」将连同其全部任务一并删除，且不可恢复。`, '删除计划', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' });
  } catch { return; }
  await api.delete(`/study-plans/${plan.value.id}`);
  ElMessage.success('计划已删除');
  await loadPlans();
}

/* ---------- 任务表单（单条 / 批量粘贴） ---------- */
const taskDlg = ref(false);
const taskSaving = ref(false);
const taskForm = reactive<{ mode: 'single' | 'batch'; title: string; batchText: string; date: Date; subjectArea: string; phase: string; notes: string }>({
  mode: 'single',
  title: '',
  batchText: '',
  date: new Date(),
  subjectArea: '综合',
  phase: 'P1',
  notes: '',
});

const taskWeekKey = computed(() => isoWeekKey(taskForm.date));
const batchLines = computed(() => parseBatchLines(taskForm.batchText));

/** 行首「案例：/论文：/综合：」前缀识别科目，其余为标题 */
function parseBatchLines(text: string) {
  return (text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const m = AREA_PREFIX_RE.exec(line);
    return m ? { title: line.slice(m[0].length), subjectArea: m[1] } : { title: line, subjectArea: '' };
  }).filter(l => l.title);
}

function openTaskDialog() {
  const monday = weekMonday(week.value);
  taskForm.date = Number.isNaN(monday.getTime()) ? new Date() : monday;
  taskDlg.value = true;
}

function resetTaskForm() {
  taskForm.mode = 'single';
  taskForm.title = '';
  taskForm.batchText = '';
  taskForm.subjectArea = '综合';
  taskForm.phase = 'P1';
  taskForm.notes = '';
}

async function saveTasks() {
  if (currentPlanId.value == null) return;
  const weekKey = taskWeekKey.value;
  let items: any[];
  if (taskForm.mode === 'single') {
    const title = taskForm.title.trim();
    if (!title) return ElMessage.warning('请输入任务标题');
    items = [{ title, weekKey, subjectArea: taskForm.subjectArea, phase: taskForm.phase, notes: taskForm.notes.trim() }];
  } else {
    items = batchLines.value.map(l => ({
      title: l.title,
      weekKey,
      subjectArea: l.subjectArea || taskForm.subjectArea,
      phase: taskForm.phase,
    }));
    if (!items.length) return ElMessage.warning('请按「一行一条任务」粘贴内容');
  }
  taskSaving.value = true;
  try {
    const res: any = await api.post(`/study-plans/${currentPlanId.value}/tasks`, items);
    ElMessage.success(`已添加 ${res.created} 条任务`);
    taskDlg.value = false;
    if (weekKey === week.value) await loadWeekTasks();
    await refreshProgress();
  } finally {
    taskSaving.value = false;
  }
}

/* ---------- 任务行操作 ---------- */
async function toggleDone(task: any, checked: boolean) {
  await patchTask(task, { status: checked ? 'done' : 'todo' });
}

async function toggleSkipped(task: any) {
  await patchTask(task, { status: task.status === 'skipped' ? 'todo' : 'skipped' });
}

async function saveNotes(task: any) {
  const value = (task.notes || '').trim();
  if (value === (task.notesSnapshot || '')) return; // 未修改不请求
  await patchTask(task, { notes: value }, { silent: true });
  task.notesSnapshot = value;
}

async function patchTask(task: any, payload: Record<string, unknown>, opts: { silent?: boolean } = {}) {
  if (currentPlanId.value == null) return;
  taskBusyId.value = task.id;
  try {
    const updated: any = await api.patch(`/study-plans/${currentPlanId.value}/tasks/${task.id}`, payload);
    Object.assign(task, updated);
    if (!opts.silent) ElMessage.success('已保存');
    await refreshProgress();
  } finally {
    taskBusyId.value = 0;
  }
}

async function deleteTask(task: any) {
  if (currentPlanId.value == null) return;
  try {
    await ElMessageBox.confirm(`确定删除任务「${task.title}」吗？`, '删除任务', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' });
  } catch { return; }
  taskBusyId.value = task.id;
  try {
    await api.delete(`/study-plans/${currentPlanId.value}/tasks/${task.id}`);
    weekTasks.value = weekTasks.value.filter(t => t.id !== task.id);
    ElMessage.success('任务已删除');
    await refreshProgress();
  } finally {
    taskBusyId.value = 0;
  }
}

async function refreshProgress() {
  if (currentPlanId.value == null) return;
  try {
    const p: any = await api.get(`/study-plans/${currentPlanId.value}/progress`);
    Object.assign(progress, p);
  } catch { /* 进度刷新失败不打断任务操作，下次进入页面会重载 */ }
}

/* ---------- 展示辅助 ---------- */
const countdownText = computed(() => {
  const d = progress.daysToExam;
  if (d == null) return '';
  if (d < 0) return `已过 ${-d} 天`;
  if (d === 0) return '今天考试';
  return `还有 ${d} 天`;
});
const daysTagType = computed(() => {
  const d = progress.daysToExam;
  if (d == null) return 'info';
  if (d <= 30) return 'danger';
  if (d <= 90) return 'warning';
  return 'success';
});
const areaTagType = (area: string) => (({ 案例: 'danger', 论文: 'warning', 综合: 'success' } as Record<string, string>)[area] || 'info');
const fmtDoneAt = (v: string) => String(v).slice(5, 16).replace('T', ' ');

onMounted(() => loadPlans());
</script>

<style scoped>
.plan-meta { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.area-bars { margin-top: 16px; display: grid; gap: 8px; }
.area-bar-row { display: flex; align-items: center; gap: 10px; }
.bar-track { flex: 1; height: 8px; border-radius: 4px; background: #f0f2f5; overflow: hidden; }
.bar { height: 100%; border-radius: 4px; transition: width 0.3s; }
.task-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 10px 4px; border-bottom: 1px dashed var(--el-border-color-lighter); }
.task-row:last-child { border-bottom: none; }
.task-title { font-size: 14px; min-width: 200px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.task-done .task-title { color: var(--el-text-color-secondary); text-decoration: line-through; }
.task-skipped .task-title { color: var(--el-text-color-secondary); }
.task-doneat { font-size: 12px; }
.task-ops { margin-left: auto; flex-shrink: 0; }
.task-notes { width: 300px; flex-shrink: 0; }
.task-row .el-checkbox { margin-right: 2px; }
@media (max-width: 900px) { .task-notes { width: 100%; } }
</style>
