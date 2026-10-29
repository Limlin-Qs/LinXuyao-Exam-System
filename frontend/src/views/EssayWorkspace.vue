<template>
  <div class="page">
    <!-- 阶段1：套题列表 -->
    <div v-if="stage === 'list'" class="card" style="max-width:1120px;margin:0 auto">
      <div class="between mb">
        <div><b>论文训练工作台</b><span class="text-muted" style="margin-left:12px">按考试场次选择论题，限时写作并逐条自评</span></div>
        <el-button @click="openHistory()">我的作答记录</el-button>
      </div>
      <el-alert type="info" :closable="false" class="mb"
        title="论文为主观题：系统只提供写作要求、参考提纲（提交后可见）和写作辅助，不给权威分数。AI 点评仅供参考，不覆盖你的原稿。" />
      <div v-loading="loading">
        <div v-for="set in sets" :key="set.setKey" class="set-block">
          <div class="set-head">
            <b>{{ set.label }}</b>
            <span class="text-muted">共 {{ set.topicCount }} 个论题，任选其一作答</span>
          </div>
          <div class="topic-grid">
            <div v-for="t in set.topics" :key="t.id" class="topic-card">
              <div class="topic-title">
                <el-tag v-if="t.source === 'real-exam'" size="small" :type="t.verified ? 'success' : 'warning'">
                  {{ t.verified ? '真题·已核实' : '真题·待核实' }}
                </el-tag>
                <span>{{ t.title }}</span>
              </div>
              <div class="topic-meta text-muted">
                限时 {{ t.totalTimeMinutes }} 分钟 · 满分 {{ t.maxScore }}
                <template v-if="t.latestRecord"> · <el-tag size="small" :type="statusTagType(t.latestRecord.status)">{{ statusText(t.latestRecord.status) }}</el-tag> 第 {{ t.latestRecord.attemptNumber }} 次</template>
              </div>
              <div class="topic-actions">
                <el-button v-if="t.attemptCount" size="small" @click="openHistory(t.id)">历史</el-button>
                <el-button size="small" type="primary" @click="startEssay(t)">开始写作</el-button>
              </div>
            </div>
          </div>
        </div>
        <el-empty v-if="!loading && !sets.length" description="暂无论文题（可先运行 npx ts-node src/import-real-exam-essays.ts）" />
      </div>
      <el-pagination v-if="total > pageSize" v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadSets" class="mt" />
    </div>

    <!-- 阶段2：写作 -->
    <div v-else-if="stage === 'work'" class="card" style="max-width:1000px;margin:0 auto">
      <div class="between mb">
        <div class="flex gap">
          <el-button size="small" @click="leaveWork">返回</el-button>
          <b>{{ cur.title }}</b>
        </div>
        <div class="flex gap">
          <el-tag :type="left <= 300 ? 'danger' : 'info'">剩余 {{ mm }}:{{ ss }}</el-tag>
          <span class="text-muted">已写 {{ draftWordCount }} 字</span>
        </div>
      </div>
      <div class="panel">
        <b>论题背景</b>
        <p class="pre">{{ cur.background || '（无背景说明）' }}</p>
      </div>
      <div class="panel">
        <b>写作要求</b>
        <ol class="req-list">
          <li v-for="(r, i) in cur.requirements" :key="i">{{ r }}</li>
        </ol>
      </div>
      <div class="panel">
        <div class="between mb">
          <b>正文（{{ draftWordCount }} 字 / 满分 {{ cur.maxScore }}）</b>
          <span class="text-muted">草稿自动保存；提交后正文冻结</span>
        </div>
        <el-input v-model="draft" type="textarea" :rows="18" placeholder="请按写作要求组织论文：项目背景 → 知识点论述 → 项目实践与效果。建议 2000 字以上。" />
      </div>
      <div class="flex gap" style="justify-content:flex-end">
        <el-button :loading="savingDraft" @click="saveDraft(true)">保存草稿</el-button>
        <el-button type="primary" :loading="submitting" @click="submitEssay">提交正文</el-button>
      </div>
    </div>

    <!-- 阶段3：自评与反馈 -->
    <div v-else-if="stage === 'review'" class="card" style="max-width:1000px;margin:0 auto" v-loading="reviewLoading">
      <div class="between mb">
        <div class="flex gap">
          <el-button size="small" @click="backFromReview">返回</el-button>
          <b>{{ detail?.title }}</b>
        </div>
        <div class="flex gap">
          <el-tag size="small" :type="statusTagType(detail?.status)">{{ statusText(detail?.status) }}</el-tag>
          <span class="text-muted">{{ detail?.wordCount }} 字 · 用时 {{ formatTime(detail?.usedSeconds || 0) }}</span>
        </div>
      </div>

      <el-collapse class="mb">
        <el-collapse-item title="我的正文">
          <div class="pre">{{ detail?.content || detail?.draft }}</div>
        </el-collapse-item>
        <el-collapse-item title="参考提纲（提交后可见）">
          <div v-if="detail?.outline?.length">
            <div v-for="(o, i) in detail.outline" :key="i" class="outline-item">
              <b>{{ o.label }}</b>
              <div class="pre">{{ o.content }}</div>
            </div>
          </div>
          <span v-else class="text-muted">本次论题未提供参考提纲。</span>
        </el-collapse-item>
      </el-collapse>

      <div class="panel">
        <div class="between mb">
          <b>逐条自评（对照写作要求，标记是否覆盖）</b>
          <span v-if="isReviewed" class="text-muted">已保存，不可重复覆盖</span>
        </div>
        <div v-for="(r, i) in detail?.requirements || []" :key="i" class="self-row">
          <el-checkbox v-model="selfCheck[i].covered" :disabled="isReviewed">要求 {{ i + 1 }}</el-checkbox>
          <span class="self-req">{{ r }}</span>
          <el-input v-model="selfCheck[i].note" size="small" placeholder="备注（可选）" :disabled="isReviewed" style="max-width:320px" />
        </div>
        <div class="flex gap mt" style="align-items:center">
          <span>自评总分</span>
          <el-input-number v-model="selfScore" :min="0" :max="detail?.maxScore || 75" :disabled="isReviewed" />
          <span class="text-muted">/ {{ detail?.maxScore || 75 }}（自评，非权威成绩）</span>
          <el-button type="primary" :disabled="isReviewed" :loading="savingReview" @click="saveSelfReview">保存自评</el-button>
        </div>
      </div>

      <div class="panel">
        <div class="between mb">
          <b>AI 点评</b>
          <el-button size="small" type="warning" :disabled="!!aiFeedback" :loading="aiLoading" @click="requestAi">请求 AI 点评</el-button>
        </div>
        <div v-if="aiFeedback">
          <el-alert type="warning" :closable="false" class="mb" :title="`AI 生成内容（模型：${aiFeedback.model || '未知'}，生成于 ${formatDate(aiFeedback.generatedAt)}），仅供参考，不改写你的正文。`" />
          <p class="pre">{{ aiFeedback.analysis?.summary }}</p>
          <div v-if="aiFeedback.analysis?.scores" class="score-grid">
            <div v-for="(v, k) in aiFeedback.analysis.scores" :key="k" class="score-item">
              <div class="text-muted">{{ scoreLabel(k as string) }}</div><b>{{ v }}</b>
            </div>
          </div>
          <div v-if="aiFeedback.analysis?.issues?.length" class="mt">
            <b>主要问题</b>
            <ul><li v-for="(x, i) in aiFeedback.analysis.issues" :key="i">{{ x }}</li></ul>
          </div>
          <div v-if="aiFeedback.analysis?.suggestions?.length" class="mt">
            <b>改进建议</b>
            <ul><li v-for="(x, i) in aiFeedback.analysis.suggestions" :key="i">{{ x }}</li></ul>
          </div>
          <p v-if="aiFeedback.analysis?.wordTimeAdvice" class="mt"><b>字数与用时：</b>{{ aiFeedback.analysis.wordTimeAdvice }}</p>
        </div>
        <span v-else class="text-muted">尚未请求 AI 点评。</span>
      </div>
    </div>

    <!-- 阶段4：历史记录 -->
    <div v-else-if="stage === 'history'" class="card" style="max-width:1120px;margin:0 auto">
      <div class="between mb">
        <div class="flex gap"><el-button size="small" @click="stage = 'list'">返回论文</el-button><b>我的作答记录</b></div>
        <el-select v-model="historyStatus" clearable placeholder="全部状态" style="width:140px" @change="resetHistory">
          <el-option label="进行中" value="in_progress" />
          <el-option label="已提交" value="submitted" />
          <el-option label="已自评" value="reviewed" />
        </el-select>
      </div>
      <el-table :data="records" empty-text="暂无作答记录" v-loading="historyLoading">
        <el-table-column prop="title" label="论题" min-width="240" />
        <el-table-column label="版本" width="80"><template #default="{ row }">第 {{ row.version }} 版</template></el-table-column>
        <el-table-column label="状态" width="100"><template #default="{ row }"><el-tag size="small" :type="statusTagType(row.status)">{{ statusText(row.status) }}</el-tag></template></el-table-column>
        <el-table-column label="字数" width="90"><template #default="{ row }">{{ row.wordCount }} 字</template></el-table-column>
        <el-table-column label="自评" width="100"><template #default="{ row }">{{ row.selfScore != null ? row.selfScore + '/' + (row.maxScore || 75) : '—' }}</template></el-table-column>
        <el-table-column label="用时" width="110"><template #default="{ row }">{{ formatTime(row.usedSeconds) }}</template></el-table-column>
        <el-table-column label="时间" min-width="160"><template #default="{ row }">{{ formatDate(row.submittedAt || row.createdAt) }}</template></el-table-column>
        <el-table-column label="操作" width="120">
          <template #default="{ row }">
            <el-button size="small" type="primary" link @click="openRecord(row.recordId)">查看详情</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination v-if="historyTotal > pageSize" v-model:current-page="historyPage" :page-size="pageSize" :total="historyTotal" layout="prev, pager, next" @current-change="loadHistory" class="mt" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';
import { useUserStore } from '../store';

const pageSize = 10;
const userStore = useUserStore();

type EssayStatus = 'in_progress' | 'submitted' | 'reviewed';

interface TopicItem {
  id: number; title: string; orderIndex: number;
  maxScore: number; totalTimeMinutes: number; difficulty: number;
  tags: string[]; source: string; verified: boolean; poolEligible: boolean;
  attemptCount: number;
  latestRecord: { recordId: number; attemptNumber: number; status: EssayStatus; wordCount: number; usedSeconds: number; submittedAt: string | null } | null;
}
interface SetItem { setKey: string; label: string; year: string; session: string; topicCount: number; topics: TopicItem[] }
interface OutlineItem { label: string; content: string }

const stage = ref<'list' | 'history' | 'work' | 'review'>('list');

// 列表
const sets = ref<SetItem[]>([]);
const total = ref(0);
const page = ref(1);
const loading = ref(false);

// 写作
const cur = ref<any>({});
const draft = ref('');
const recordId = ref(0);
const usedSeconds = ref(0);
let timer: any = null;
let lastSaved = '';
let timeUpWarned = false;
const savingDraft = ref(false);
const submitting = ref(false);
const totalTimeSeconds = computed(() => (cur.value.totalTimeMinutes || 120) * 60);
const left = computed(() => Math.max(0, totalTimeSeconds.value - usedSeconds.value));
const mm = computed(() => String(Math.floor(left.value / 60)).padStart(2, '0'));
const ss = computed(() => String(left.value % 60).padStart(2, '0'));
const draftWordCount = computed(() => (draft.value || '').replace(/\s+/g, '').length);

// 复盘
const detail = ref<any>(null);
const reviewLoading = ref(false);
const selfCheck = ref<Array<{ covered: boolean; note: string }>>([]);
const selfScore = ref(0);
const savingReview = ref(false);
const aiFeedback = ref<any>(null);
const aiLoading = ref(false);
const isReviewed = computed(() => detail.value?.status === 'reviewed');

// 历史
const records = ref<any[]>([]);
const historyTotal = ref(0);
const historyPage = ref(1);
const historyStatus = ref<EssayStatus | undefined>();
const historyLoading = ref(false);

const SCORE_LABELS: Record<string, string> = {
  relevance: '切题', structure: '结构', terminology: '架构术语',
  projectTruth: '项目真实性', tradeoff: '方案取舍', effect: '效果量化',
};
const scoreLabel = (k: string) => SCORE_LABELS[k] || k;
const statusText = (s?: EssayStatus) => (s === 'in_progress' ? '进行中' : s === 'reviewed' ? '已自评' : '已提交');
const statusTagType = (s?: EssayStatus) => (s === 'in_progress' ? 'info' : s === 'reviewed' ? 'success' : 'warning');
function formatTime(sec: number) { const m = Math.floor((sec || 0) / 60); const s = (sec || 0) % 60; return `${m}分${String(s).padStart(2, '0')}秒`; }
function formatDate(v?: string | null) { return v ? new Date(v).toLocaleString('zh-CN', { hour12: false }) : '—'; }

async function loadSets() {
  loading.value = true;
  try {
    // 「我的考试」按当前考试线过滤（TASK-023）：论文线当前仅架构师有题，过滤防将来其他线接入
    const r: any = await api.get('/essays/sets', { params: { page: page.value, pageSize, subject: userStore.currentExam } });
    sets.value = r.items; total.value = r.total;
  } finally { loading.value = false; }
}

async function startEssay(t: TopicItem) {
  if (t.attemptCount) {
    try {
      await ElMessageBox.confirm('该论题已有作答记录，将开始新的一次。继续？', '确认', { type: 'warning' });
    } catch { return; }
  }
  enterWork(await api.post(`/essays/${t.id}/start`));
}

/** 进入写作页：计时器按服务端 startedAt 续算，避免续接已开始记录时前端计时重置 */
function enterWork(r: any) {
  recordId.value = r.recordId;
  cur.value = r;
  draft.value = r.draft || '';
  lastSaved = draft.value;
  usedSeconds.value = r.startedAt ? Math.max(0, Math.round((Date.now() - new Date(r.startedAt).getTime()) / 1000)) : 0;
  timeUpWarned = false;
  stage.value = 'work';
}

function leaveWork() {
  const dirty = draft.value !== lastSaved;
  const msg = dirty ? '草稿尚未保存，确定离开？（可先点“保存草稿”）' : '确定离开写作页？';
  ElMessageBox.confirm(msg, '确认', { type: 'warning' }).then(() => { stage.value = 'list'; loadSets(); }).catch(() => {});
}

async function saveDraft(manual = false) {
  if (!recordId.value) return;
  savingDraft.value = true;
  try {
    const r: any = await api.post(`/essays/records/${recordId.value}/draft`, { draft: draft.value });
    lastSaved = draft.value;
    if (manual) ElMessage.success(`草稿已保存（${r.wordCount} 字）`);
  } finally { savingDraft.value = false; }
}

async function submitEssay() {
  if (!draft.value.trim()) { ElMessage.warning('正文不能为空'); return; }
  try {
    await ElMessageBox.confirm('提交后正文将冻结、不可再改。确定提交？', '确认提交', { type: 'warning' });
  } catch { return; }
  submitting.value = true;
  try {
    await api.post(`/essays/records/${recordId.value}/submit`, { content: draft.value });
    ElMessage.success('已提交');
    await openRecord(recordId.value);
  } finally { submitting.value = false; }
}

async function openRecord(id: number) {
  reviewLoading.value = true;
  try {
    const r: any = await api.get(`/essays/records/${id}`);
    detail.value = r;
    aiFeedback.value = r.aiFeedback || null;
    selfScore.value = r.selfScore ?? 0;
    const existing = new Map<number, any>((r.selfCheck || []).map((x: any) => [x.index, x]));
    selfCheck.value = (r.requirements || []).map((_: string, i: number) => {
      const ex = existing.get(i + 1);
      return { covered: ex ? !!ex.covered : false, note: ex?.note || '' };
    });
    stage.value = 'review';
  } finally { reviewLoading.value = false; }
}

async function saveSelfReview() {
  if (!detail.value?.recordId) return;
  savingReview.value = true;
  try {
    const payload = {
      selfCheck: selfCheck.value.map((x, i) => ({ index: i + 1, covered: x.covered, note: x.note || undefined })),
      selfScore: selfScore.value,
    };
    // 始终以当前查看的记录为准，避免复用写作页遗留的 recordId
    await api.post(`/essays/records/${detail.value.recordId}/self-review`, payload);
    ElMessage.success('自评已保存');
    await openRecord(detail.value.recordId);
  } finally { savingReview.value = false; }
}

async function requestAi() {
  aiLoading.value = true;
  try {
    aiFeedback.value = await api.post(`/essays/records/${detail.value.recordId}/ai-feedback`);
  } finally { aiLoading.value = false; }
}

async function backFromReview() {
  // 未提交记录：回到写作页续写（服务端幂等复用同一条 in_progress 记录）
  if (detail.value?.status === 'in_progress') {
    enterWork(await api.post(`/essays/${detail.value.questionId}/start`));
    return;
  }
  openHistory(detail.value?.questionId);
}

async function openHistory(questionId?: number) {
  historyStatus.value = undefined;
  historyPage.value = 1;
  stage.value = 'history';
  await loadHistory(questionId);
}

async function loadHistory(questionId?: number) {
  historyLoading.value = true;
  try {
    const params: any = { page: historyPage.value, pageSize };
    if (historyStatus.value) params.status = historyStatus.value;
    if (questionId) params.questionId = questionId;
    const r: any = await api.get('/essays/records', { params });
    records.value = r.items; historyTotal.value = r.total;
  } finally { historyLoading.value = false; }
}

function resetHistory() { historyPage.value = 1; loadHistory(); }

onMounted(async () => {
  timer = setInterval(() => {
    usedSeconds.value++;
    if (stage.value !== 'work') return;
    // 到时提醒（论文为主观题，不强制交卷；服务端仍如实记录用时）
    if (left.value === 0 && !timeUpWarned) {
      timeUpWarned = true;
      ElMessage.warning('已到建议用时。论文不强制交卷，请尽快完成并提交（服务端会如实记录用时）。');
    }
    // 自动保存草稿：写作中每 30 秒且内容有变化时保存
    if (recordId.value && usedSeconds.value % 30 === 0 && draft.value !== lastSaved) saveDraft();
  }, 1000);
  await loadSets();
});

onBeforeUnmount(() => { if (timer) clearInterval(timer); });
</script>

<style scoped>
.set-block { margin-bottom: 20px; }
.set-head { display: flex; align-items: baseline; gap: 12px; padding-bottom: 8px; border-bottom: 1px solid #ebeef5; margin-bottom: 12px; }
.topic-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px; }
.topic-card { border: 1px solid #ebeef5; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.topic-title { display: flex; gap: 8px; align-items: center; font-weight: 600; }
.topic-meta { font-size: 13px; }
.topic-actions { display: flex; gap: 8px; justify-content: flex-end; }
.panel { border: 1px solid #ebeef5; border-radius: 8px; padding: 14px; margin-bottom: 14px; }
.pre { white-space: pre-wrap; margin: 6px 0; line-height: 1.7; }
.req-list { margin: 6px 0 0; padding-left: 20px; line-height: 1.8; }
.outline-item { margin-bottom: 12px; }
.self-row { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
.self-req { flex: 1; min-width: 0; }
.score-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; margin: 10px 0; }
.score-item { border: 1px solid #ebeef5; border-radius: 6px; padding: 8px; text-align: center; }
</style>
