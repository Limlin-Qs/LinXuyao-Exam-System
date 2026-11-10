<template>
  <div class="page">
    <!-- 配置 -->
    <div v-if="stage === 'config'" class="card" style="max-width:640px;margin:40px auto">
      <h3 style="margin-top:0">开始智能练习</h3>
      <el-form label-width="90px">
        <el-form-item label="题库">
          <el-select v-model="cfg.bankId" style="width:100%" placeholder="选择题库" @change="onBankChange">
            <el-option v-for="b in banks" :key="b.id" :label="`${b.name}（${b.questionCount} 题）`" :value="b.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="练习模式">
          <el-radio-group v-model="cfg.mode">
            <el-radio-button value="random">随机练习</el-radio-button>
            <el-radio-button value="sequential">顺序练习</el-radio-button>
            <el-radio-button value="wrong">错题练习</el-radio-button>
            <el-radio-button value="recite">背题模式</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="题型">
          <el-checkbox-group v-model="cfg.types">
            <el-checkbox value="single">单选</el-checkbox>
            <el-checkbox value="multiple">多选</el-checkbox>
            <el-checkbox value="judge">判断</el-checkbox>
            <el-checkbox value="fill">填空</el-checkbox>
            <el-checkbox value="essay">简答</el-checkbox>
          </el-checkbox-group>
          <div class="text-muted">不选表示全部题型</div>
        </el-form-item>
        <el-form-item label="知识域">
          <el-select v-model="cfg.domain" style="width:100%" clearable filterable placeholder="全部知识域（不筛选）">
            <el-option v-for="dm in domains" :key="dm.domain" :label="`${dm.domain}（${dm.totalQuestions} 题）`" :value="dm.domain" />
          </el-select>
          <div class="text-muted" v-if="cfg.domain">按题目首个标签筛选；若提示无可用题目，请确认所选题库包含该知识域</div>
        </el-form-item>
        <el-form-item label="题数">
          <el-slider v-model="cfg.count" :min="5" :max="50" show-input />
        </el-form-item>
      </el-form>
      <el-button type="primary" size="large" style="width:100%" :loading="loading" @click="start">开始练习</el-button>
    </div>

    <!-- 答题 -->
    <QuestionPlayer
      v-else-if="stage === 'play'"
      :questions="questions" mode="practice" :title="`${bankName}${cfg.domain ? ' · ' + cfg.domain : ''} · ${modeName(cfg.mode)}`"
      :recite-mode="cfg.mode === 'recite'" @submit="submit" @exit="stage = 'config'" />

    <!-- 结果 -->
    <div v-else-if="stage === 'result'" class="card" style="max-width:900px;margin:0 auto">
      <div class="between mb">
        <h3 style="margin:0">练习完成</h3>
        <el-button @click="stage = 'config'">再练一组</el-button>
      </div>
      <div class="flex gap mb">
        <el-result :icon="r.score >= 60 ? 'success' : 'error'" :title="`得分 ${r.score}`" :sub-title="`答对 ${r.correctCount} / ${r.totalCount} 题`" style="padding:10px 0" />
        <div style="flex:1;padding-top:8px">
          <div v-for="(it, i) in r.result" :key="i" class="result-item">
            <AnswerFeedback :content="it.content || `第 ${i + 1} 题`" :type="it.type" :options="it.options"
              :answer="it.correctAnswer" :analysis="it.analysis" :user-answer="it.userAnswer" :is-correct="it.isCorrect">
              <template #extra>
                <el-button size="small" text type="primary" @click="aiExplain(it)">AI 讲解</el-button>
              </template>
            </AnswerFeedback>
          </div>
        </div>
      </div>
    </div>

    <el-dialog v-model="aiDlg" title="AI 讲解" width="560px">
      <div class="q-content" style="white-space:pre-wrap">{{ aiText || '讲解生成中…' }}</div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import api from '../api';
import { useUserStore } from '../store';
import QuestionPlayer from './QuestionPlayer.vue';
import AnswerFeedback from '../components/AnswerFeedback.vue';

const route = useRoute();
const store = useUserStore();
const banks = ref<any[]>([]);
const domains = ref<any[]>([]);
const cfg = reactive<any>({ bankId: null, mode: 'random', count: 20, types: [], domain: null });
const stage = ref('config');
const loading = ref(false);
const questions = ref<any[]>([]);
const bankName = ref('');
const r = reactive<any>({ score: 0, correctCount: 0, totalCount: 0, result: [] });
const aiDlg = ref(false);
const aiText = ref('');
const sessionId = ref(0);

const modeName = (m: string) => ({ random: '随机练习', sequential: '顺序练习', wrong: '错题练习', recite: '背题模式' }[m] || m);

async function start() {
  if (!cfg.bankId) return ElMessage.warning('请选择题库');
  loading.value = true;
  try {
    const res = await api.post('/practice/start', {
      bankId: cfg.bankId, mode: cfg.mode, count: cfg.count, types: cfg.types,
      ...(cfg.domain ? { domain: cfg.domain } : {}),
    });
    questions.value = res.questions;
    bankName.value = res.session.bankName;
    sessionId.value = res.session.id;
    stage.value = 'play';
  } finally { loading.value = false; }
}
async function submit(p: { answers: any; usedSeconds: number; uncertain: number[] }) {
  const res = await api.post('/practice/submit', {
    sessionId: sessionId.value,
    answers: questions.value.map(q => ({ questionId: q.id, userAnswer: p.answers[q.id] || '' })),
    uncertain: p.uncertain || [],
  });
  Object.assign(r, res);
  stage.value = 'result';
}
async function aiExplain(it: any) {
  aiDlg.value = true;
  aiText.value = '讲解生成中…';
  try {
    const res = await api.post('/ai/explain', { questionId: it.questionId, userAnswer: it.userAnswer });
    aiText.value = res.explanation;
  } catch { aiDlg.value = false; }
}
onMounted(async () => {
  banks.value = await api.get('/banks');
  // 当前岗位（学习总览选择）下仅一套可见试题时预填；多套/不可见时不预填，由用户选卷
  if (store.currentPost) {
    const inPost = banks.value.filter((b: any) => (b.subject || '').trim() === store.currentPost);
    if (inPost.length === 1) cfg.bankId = inPost[0].id;
  }
  try { domains.value = (await api.get('/stats/domains')).domains || []; } catch { domains.value = []; }
  // 从仪表盘“练此域”跳转而来时预填知识域
  if (typeof route.query.domain === 'string' && route.query.domain) {
    cfg.domain = route.query.domain;
    ElMessage.info(`已按知识域「${route.query.domain}」预填，请选择题库后开始`);
  }
});

/** 练习页改选试卷时反向同步全局岗位（学习总览/组卷跟随），保持「当前岗位」单一口径 */
function onBankChange(id: number) {
  const bank = banks.value.find(b => b.id === id);
  if (bank) store.setCurrentPost((bank.subject || '').trim() || null);
}
</script>

<style scoped>
.result-item { border-bottom: 1px dashed #e4e7ed; padding: 10px 0; }
</style>
