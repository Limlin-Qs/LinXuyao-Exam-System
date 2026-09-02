<template>
  <div class="page">
    <!-- 阶段1：案例列表 -->
    <div v-if="stage === 'list'" class="card" style="max-width:960px;margin:0 auto">
      <div class="between mb"><b>案例分析工作台</b><span class="text-muted">选择案例开始限时训练</span></div>
      <el-table :data="cases" empty-text="暂无案例题" v-loading="loading">
        <el-table-column prop="title" label="案例标题" min-width="200" />
        <el-table-column prop="knowledgeDomain" label="知识域" width="120" />
        <el-table-column label="限时" width="80"><template #default="{ row }">{{ row.totalTimeMinutes }}分</template></el-table-column>
        <el-table-column label="难度" width="80"><template #default="{ row }">★{{ row.difficulty }}</template></el-table-column>
        <el-table-column label="子问题" width="80"><template #default="{ row }">{{ row.subQuestionCount }}题</template></el-table-column>
        <el-table-column label="总分" width="80"><template #default="{ row }">{{ row.maxScore }}分</template></el-table-column>
        <el-table-column label="操作" width="120">
          <template #default="{ row }">
            <el-button size="small" type="primary" @click="startCase(row)">开始分析</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination v-if="total > pageSize" v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadCases" class="mt" />
    </div>

    <!-- 阶段2：限时作答 -->
    <div v-else-if="stage === 'work'" class="card" style="max-width:960px;margin:0 auto">
      <div class="between mb">
        <div class="flex gap">
          <el-button size="small" @click="exitWork">返回</el-button>
          <b>{{ cur.title }}</b>
        </div>
        <div class="flex gap">
          <el-tag :type="left < 300 ? 'danger' : 'primary'" effect="plain" size="large">{{ mm }}:{{ ss }}</el-tag>
          <el-button type="primary" :loading="submitting" @click="doSubmit(false)">提交分析</el-button>
        </div>
      </div>
      <div class="text-muted mb">第 {{ cur.attemptNumber }} 次作答 · 限时 {{ cur.totalTimeMinutes }} 分钟</div>
      <div class="case-bg q-content mb">{{ cur.background }}</div>
      <div v-for="sq in cur.subQuestions" :key="sq.index" class="sub-q mb">
        <div class="flex between mb">
          <b>问题 {{ sq.index }}（{{ sq.maxScore }} 分）</b>
          <el-tag size="small" type="info">{{ sq.maxScore }}分</el-tag>
        </div>
        <div class="q-content mb">{{ sq.question }}</div>
        <el-input v-model="answers[sq.index]" type="textarea" :rows="8" placeholder="输入你的分析……" />
      </div>
    </div>

    <!-- 阶段3：复盘 -->
    <div v-else-if="stage === 'review'" class="card" style="max-width:960px;margin:0 auto">
      <div class="between mb">
        <div class="flex gap">
          <el-button size="small" @click="stage = 'list'">返回列表</el-button>
          <b>{{ cur.title }}</b>
        </div>
        <el-button size="small" @click="loadCompare">查看历史</el-button>
      </div>
      <div class="text-muted mb">用时 {{ formatTime(usedSecondsResult) }} · 满分 {{ maxScoreResult }} 分</div>
      <el-tabs>
        <el-tab-pane label="得分点复盘">
          <div v-for="(sq, qi) in subQuestionsFull" :key="sq.index" class="review-item mb">
            <div class="flex between mb">
              <b>问题 {{ sq.index }}（{{ sq.maxScore }} 分）</b>
              <div class="flex gap">
                <span class="text-muted">得分</span>
                <el-input-number v-model="reviewForm[qi].score" :min="0" :max="sq.maxScore" size="small" />
              </div>
            </div>
            <div class="q-content mb">{{ sq.question }}</div>
            <div class="answer-box mb">
              <div class="text-muted" style="margin-bottom:4px"><b>我的作答：</b></div>
              <div class="q-content">{{ getAnswer(sq.index) || '（未作答）' }}</div>
            </div>
            <div style="margin-bottom:6px"><b>参考得分点（勾选命中的）：</b></div>
            <el-checkbox-group v-model="reviewForm[qi].scoredPoints">
              <div v-for="(point, pi) in sq.referencePoints" :key="pi" style="margin-bottom:4px">
                <el-checkbox :label="pi">{{ pi + 1 }}. {{ point }}</el-checkbox>
              </div>
            </el-checkbox-group>
            <div style="margin:8px 0 4px"><b>遗漏类型：</b></div>
            <el-checkbox-group v-model="reviewForm[qi].missedTypes">
              <el-checkbox v-for="t in MISSED_TYPES" :key="t" :label="t" style="margin-right:12px">{{ t }}</el-checkbox>
            </el-checkbox-group>
          </div>
          <el-button type="primary" :loading="reviewSaving" @click="saveReview" class="mt">保存复盘</el-button>
        </el-tab-pane>
        <el-tab-pane label="AI 辅助分析">
          <div v-if="aiResult" class="ai-analysis">
            <el-tag type="warning" size="small" class="mb">AI 辅助 · {{ aiResult.model }} · {{ aiResult.generatedAt?.slice(0, 16).replace('T', ' ') }}</el-tag>
            <div class="text-muted mb" style="font-size:12px">以下内容由 AI 生成，仅供参考，不作为最终成绩。</div>
            <div class="q-content mb">{{ aiResult.analysis?.summary || '' }}</div>
            <div v-for="sq in (aiResult.analysis?.subQuestions || [])" :key="sq.index" class="ai-sub mb">
              <b>问题 {{ sq.index }}（建议 {{ sq.suggestedScore }} 分）</b>
              <div v-if="sq.hitPoints?.length" class="mt">
                <span class="text-muted">命中：</span>
                <el-tag v-for="(p, i) in sq.hitPoints" :key="i" type="success" size="small" style="margin-right:4px;margin-bottom:4px">{{ p }}</el-tag>
              </div>
              <div v-if="sq.missedPoints?.length" class="mt">
                <span class="text-muted">遗漏：</span>
                <el-tag v-for="(p, i) in sq.missedPoints" :key="i" type="danger" size="small" style="margin-right:4px;margin-bottom:4px">{{ p }}</el-tag>
              </div>
              <div v-if="sq.suggestion" class="text-muted mt">{{ sq.suggestion }}</div>
            </div>
          </div>
          <div v-else>
            <el-button type="primary" :loading="aiLoading" @click="getAiAnalysis">获取 AI 分析</el-button>
            <div class="text-muted mt">AI 分析仅供参考，不作为最终成绩。需在 AI 助手页配置 API Key。</div>
          </div>
        </el-tab-pane>
      </el-tabs>
    </div>

    <!-- 阶段4：历史比较 -->
    <div v-else-if="stage === 'compare'" class="card" style="max-width:960px;margin:0 auto">
      <div class="between mb">
        <div class="flex gap"><el-button size="small" @click="stage = 'review'">返回</el-button><b>作答历史</b></div>
      </div>
      <el-table :data="compareRecords" empty-text="暂无作答记录">
        <el-table-column label="第N次" width="80"><template #default="{ row }">第 {{ row.attemptNumber }} 次</template></el-table-column>
        <el-table-column label="状态" width="100"><template #default="{ row }"><el-tag size="small" :type="row.status === 'reviewed' ? 'success' : 'info'">{{ statusText(row.status) }}</el-tag></template></el-table-column>
        <el-table-column label="得分" width="100"><template #default="{ row }">{{ row.totalScore }} / {{ row.maxScore }}</template></el-table-column>
        <el-table-column label="用时" width="100"><template #default="{ row }">{{ formatTime(row.usedSeconds) }}</template></el-table-column>
        <el-table-column label="提交时间" min-width="160"><template #default="{ row }">{{ row.submittedAt?.slice(0, 16).replace('T', ' ') || '-' }}</template></el-table-column>
        <el-table-column label="遗漏类型" min-width="200"><template #default="{ row }"><el-tag v-for="(t, i) in row.missedTypes" :key="i" size="small" type="warning" style="margin-right:4px;margin-bottom:4px">{{ t }}</el-tag><span v-if="!row.missedTypes?.length" class="text-muted">-</span></template></el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';

const MISSED_TYPES = ['知识不会', '约束遗漏', '质量属性遗漏', '方案无取舍', '表达不准确', '时间不足'];
const pageSize = 10;

const stage = ref<'list' | 'work' | 'review' | 'compare'>('list');
const loading = ref(false);
const submitting = ref(false);
const reviewSaving = ref(false);
const aiLoading = ref(false);

// 列表
const cases = ref<any[]>([]);
const total = ref(0);
const page = ref(1);

// 作答
const cur = ref<any>({});
let recordId = 0;
let caseId = 0;
const answers = ref<Record<number, string>>({});
const usedSeconds = ref(0);
let timer: any = null;
const totalTimeSeconds = computed(() => (cur.value.totalTimeMinutes || 45) * 60);
const left = computed(() => Math.max(0, totalTimeSeconds.value - usedSeconds.value));
const mm = computed(() => String(Math.floor(left.value / 60)).padStart(2, '0'));
const ss = computed(() => String(left.value % 60).padStart(2, '0'));

// 复盘
const subQuestionsFull = ref<any[]>([]);
const answersResult = ref<any[]>([]);
const reviewForm = ref<any[]>([]);
const maxScoreResult = ref(0);
const usedSecondsResult = ref(0);
const aiResult = ref<any>(null);

// 比较
const compareRecords = ref<any[]>([]);

onMounted(() => {
  timer = setInterval(() => usedSeconds.value++, 1000);
  loadCases();
});
onBeforeUnmount(() => clearInterval(timer));

watch(left, (v) => { if (v <= 0 && stage.value === 'work') doSubmit(true); });

async function loadCases() {
  loading.value = true;
  try {
    const r = await api.get('/cases', { params: { page: page.value, pageSize } });
    cases.value = r.items; total.value = r.total;
  } finally { loading.value = false; }
}

async function startCase(row: any) {
  caseId = row.id;
  const r = await api.post(`/cases/${row.id}/start`);
  recordId = r.recordId;
  cur.value = r;
  answers.value = {};
  for (const sq of r.subQuestions) answers.value[sq.index] = '';
  // 复用未提交记录时，按服务端 startedAt 续算已用时间，避免重进后计时器重置为满额
  const elapsed = r.startedAt ? Math.round((Date.now() - new Date(r.startedAt).getTime()) / 1000) : 0;
  usedSeconds.value = Math.max(0, elapsed);
  stage.value = 'work';
}

function exitWork() {
  ElMessageBox.confirm('退出后本次作答不会保存，确定退出吗？', '提示', { type: 'warning' })
    .then(() => { stage.value = 'list'; })
    .catch(() => {});
}

async function doSubmit(auto: boolean) {
  if (!auto) {
    try { await ElMessageBox.confirm('确定提交本次案例分析吗？', '提示', { type: 'warning' }); }
    catch { return; }
  }
  submitting.value = true;
  try {
    const r = await api.post(`/cases/records/${recordId}/submit`, {
      answers: cur.value.subQuestions.map((sq: any) => ({
        subQuestionIndex: sq.index, userAnswer: answers.value[sq.index] || '',
      })),
    });
    subQuestionsFull.value = r.subQuestions;
    answersResult.value = r.answers;
    maxScoreResult.value = r.maxScore;
    usedSecondsResult.value = r.usedSeconds;
    reviewForm.value = r.subQuestions.map((sq: any) => ({
      subQuestionIndex: sq.index, scoredPoints: [] as number[], score: 0, missedTypes: [] as string[],
    }));
    aiResult.value = null;
    stage.value = 'review';
    ElMessage.success('提交成功，请进行复盘');
  } finally { submitting.value = false; }
}

function getAnswer(idx: number): string {
  const a = answersResult.value.find((x: any) => x.subQuestionIndex === idx);
  return a?.userAnswer || '';
}

async function saveReview() {
  reviewSaving.value = true;
  try {
    const r = await api.post(`/cases/records/${recordId}/review`, { review: reviewForm.value });
    ElMessage.success(`复盘已保存，得分 ${r.totalScore} / ${r.maxScore}`);
  } finally { reviewSaving.value = false; }
}

async function getAiAnalysis() {
  aiLoading.value = true;
  try {
    const r = await api.post(`/cases/records/${recordId}/ai-analysis`);
    aiResult.value = r;
    ElMessage.success('AI 分析完成');
  } finally { aiLoading.value = false; }
}

async function loadCompare() {
  const r = await api.get(`/cases/${caseId}/records`);
  compareRecords.value = r.items;
  stage.value = 'compare';
}

function formatTime(sec: number): string {
  if (!sec) return '-';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}分${s}秒`;
}

function statusText(s: string): string {
  return ({ in_progress: '进行中', submitted: '已提交', reviewed: '已复盘' } as any)[s] || s;
}
</script>

<style scoped>
.case-bg { background: #f5f7fa; border: 1px solid #e4e7ed; border-radius: 8px; padding: 14px 16px; max-height: 320px; overflow-y: auto; }
.sub-q { border-top: 1px dashed #e4e7ed; padding-top: 14px; }
.review-item { border: 1px solid #ebeef5; border-radius: 8px; padding: 14px 16px; }
.answer-box { background: #f0f9eb; border: 1px solid #b3e19d; border-radius: 8px; padding: 12px 14px; }
.ai-sub { border-left: 3px solid #e6a23c; padding-left: 12px; }
</style>
