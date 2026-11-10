<template>
  <div class="page">
    <div class="between mb">
      <b>模拟考试</b>
      <el-button type="primary" @click="openCreate"><el-icon><Plus /></el-icon> 创建考试</el-button>
    </div>

    <!-- 答题/结果 -->
    <template v-if="playing">
      <QuestionPlayer v-if="playStage === 'play'"
        :questions="playQuestions" mode="exam" :title="playExam.name" :duration-minutes="playExam.durationMinutes"
        @submit="submitExam" @exit="playing = false" />
      <div v-else class="card" style="max-width:900px;margin:0 auto">
        <el-result :icon="playResult.passed ? 'success' : 'error'"
          :title="`${playResult.score} / ${playResult.totalScore} 分`"
          :sub-title="`答对 ${playResult.correctCount} / ${playResult.totalCount} 题 · ${playResult.passed ? '通过' : '未通过'}`">
          <template #extra>
            <el-button type="primary" @click="playing = false; load()">返回列表</el-button>
          </template>
        </el-result>
        <div v-for="(it, i) in playResult.result" :key="i" class="exam-result">
          <AnswerFeedback :content="it.content" :type="it.type" :options="it.options"
            :answer="it.correctAnswer" :analysis="it.analysis" :user-answer="it.userAnswer"
            :is-correct="it.isCorrect" :score="it.score" />
        </div>
      </div>
    </template>

    <template v-else>
      <div class="card mb">
        <el-table :data="exams" empty-text="暂无考试">
          <el-table-column prop="name" label="考试名称" min-width="200" />
          <el-table-column prop="bankName" label="题库" width="180" />
          <el-table-column label="题数/总分" width="120">
            <template #default="{ row }">{{ row.questionCount }} 题 / {{ row.totalScore }} 分</template>
          </el-table-column>
          <el-table-column prop="durationMinutes" label="时长(分)" width="90" />
          <el-table-column label="类型" width="100">
            <template #default="{ row }"><el-tag size="small" :type="row.predicted ? 'warning' : 'info'">{{ row.predicted ? 'AI押题' : '普通' }}</el-tag></template>
          </el-table-column>
          <el-table-column label="状态" width="90">
            <template #default="{ row }">
              <el-tag v-if="row.record" :type="row.record.score >= row.passScore ? 'success' : 'danger'">{{ row.record.score }}分</el-tag>
              <el-tag v-else type="primary" effect="plain">{{ row.status === 'draft' ? '草稿' : '可考' }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="180">
            <template #default="{ row }">
              <el-button v-if="row.status !== 'draft'" size="small" type="primary" @click="startExam(row)">{{ row.record ? '重考' : '开始考试' }}</el-button>
              <el-button v-if="store.isAdmin && row.status === 'draft'" size="small" type="success" plain @click="publish(row)">发布</el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <div class="card">
        <div class="mb"><b>我的考试记录</b></div>
        <DataTable :data="records" :highlight-cols="['score']" empty-text="暂无考试记录">
          <el-table-column prop="examName" label="考试" min-width="180" />
          <el-table-column label="得分" width="110" prop="score" sortable="custom" :sort-orders="TRI_SORT_ORDERS">
            <template #default="{ row }">
              <el-tag :type="row.score >= row.passScore ? 'success' : 'danger'">{{ row.score }} / {{ row.passScore || '-' }} 通过线</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="correctCount" label="答对/总数" width="100">
            <template #default="{ row }">{{ row.correctCount }} / {{ row.totalCount }}</template>
          </el-table-column>
          <el-table-column prop="usedSeconds" label="用时" width="90">
            <template #default="{ row }">{{ Math.floor(row.usedSeconds / 60) }}分{{ row.usedSeconds % 60 }}秒</template>
          </el-table-column>
          <el-table-column prop="submittedAt" label="交卷时间" width="180" />
          <el-table-column label="类型" width="90">
            <template #default="{ row }"><el-tag v-if="row.predicted" size="small" type="warning">AI押题</el-tag></template>
          </el-table-column>
        </DataTable>
      </div>
    </template>

    <!-- 创建考试 -->
    <el-dialog v-model="createDlg" title="创建考试" width="560px">
      <el-form label-width="90px">
        <el-form-item label="考试名称"><el-input v-model="createForm.name" /></el-form-item>
        <el-form-item label="题库">
          <el-select v-model="createForm.bankId" style="width:100%">
            <el-option v-for="b in banks" :key="b.id" :label="`${b.name}（${b.questionCount} 题）`" :value="b.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="时长(分)"><el-input-number v-model="createForm.durationMinutes" :min="5" :max="240" /></el-form-item>
        <el-form-item label="及格分"><el-input-number v-model="createForm.passScore" :min="0" :max="100" /></el-form-item>
        <el-form-item label="组卷配置">
          <div v-for="t in ['single','multiple','judge','fill','essay']" :key="t" class="flex gap" style="margin-bottom:8px;width:100%">
            <el-tag style="width:80px;justify-content:center">{{ typeName(t) }}</el-tag>
            <el-input-number v-model="createForm.config[t].count" :min="0" :max="50" size="small" />
            <span class="text-muted">道 ×</span>
            <el-input-number v-model="createForm.config[t].score" :min="1" :max="20" size="small" />
            <span class="text-muted">分</span>
          </div>
          <div class="text-muted">总分 {{ totalScore }} 分（按题型随机组卷）</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createDlg = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="createExam">创建</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';
import { useUserStore } from '../store';
import QuestionPlayer from './QuestionPlayer.vue';
import AnswerFeedback from '../components/AnswerFeedback.vue';
import DataTable, { TRI_SORT_ORDERS } from '../components/DataTable.vue';

const store = useUserStore();
const banks = ref<any[]>([]);
const exams = ref<any[]>([]);
const records = ref<any[]>([]);
const createDlg = ref(false);
const creating = ref(false);
const createForm = reactive<any>({
  name: '', bankId: null, durationMinutes: 60, passScore: 60,
  config: { single: { count: 10, score: 5 }, multiple: { count: 5, score: 4 }, judge: { count: 10, score: 3 }, fill: { count: 0, score: 5 }, essay: { count: 0, score: 10 } },
});

const playing = ref(false);
const playStage = ref('play');
const playExam = reactive<any>({ name: '', durationMinutes: 60 });
const playQuestions = ref<any[]>([]);
const playResult = reactive<any>({ score: 0, totalScore: 0, correctCount: 0, totalCount: 0, passed: false, result: [] });
let recordId = 0;

const typeName = (t: string) => ({ single: '单选', multiple: '多选', judge: '判断', fill: '填空', essay: '简答' }[t] || t);
const totalScore = computed(() => Object.values(createForm.config).reduce((s: number, sec: any) => s + (sec.count || 0) * (sec.score || 0), 0));

async function load() {
  exams.value = await api.get('/exams');
  records.value = await api.get('/exams/records/list');
}
function openCreate() { createDlg.value = true; }
async function createExam() {
  if (!createForm.name || !createForm.bankId) return ElMessage.warning('请填写名称并选择题库');
  creating.value = true;
  try {
    await api.post('/exams', { ...createForm });
    ElMessage.success('创建成功，发布后即可考试');
    createDlg.value = false;
    load();
  } finally { creating.value = false; }
}
async function publish(row: any) {
  await api.post(`/exams/${row.id}/publish`);
  ElMessage.success('已发布');
  load();
}
async function startExam(row: any) {
  const res = await api.post(`/exams/${row.id}/start`);
  recordId = res.recordId;
  Object.assign(playExam, { name: res.examName, durationMinutes: res.durationMinutes });
  playQuestions.value = res.questions;
  playStage.value = 'play';
  playing.value = true;
}
async function submitExam(p: { answers: any; usedSeconds: number; uncertain: number[] }) {
  const res = await api.post('/exams/submit', {
    recordId,
    usedSeconds: p.usedSeconds,
    answers: playQuestions.value.map(q => ({ questionId: q.questionId, userAnswer: p.answers[q.questionId] || '' })),
    uncertain: p.uncertain || [],
  });
  Object.assign(playResult, res);
  playStage.value = 'result';
}
onMounted(() => {
  load();
  api.get('/banks').then((b) => {
    banks.value = b;
    // 当前岗位（学习总览选择）下仅一套可见试题时预填组卷题库；用户在表单改选不反写全局（组卷是单次场景）
    if (store.currentPost && !createForm.bankId) {
      const inPost = banks.value.filter((x: any) => (x.subject || '').trim() === store.currentPost);
      if (inPost.length === 1) createForm.bankId = inPost[0].id;
    }
  });
});
</script>

<style scoped>
.exam-result { border-bottom: 1px dashed #e4e7ed; padding: 12px 0; }
</style>
