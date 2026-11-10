<template>
  <div class="page">
    <!-- 配置：岗位 → 题库；论文/案例作为架构师岗位下的专项题库入口 -->
    <div v-if="stage === 'config'" class="card" style="max-width:640px;margin:40px auto">
      <h3 style="margin-top:0">开始智能练习</h3>
      <el-form label-width="90px">
        <el-form-item label="岗位">
          <el-select v-model="cfg.post" style="width:100%" :loading="store.studyPostsLoading" placeholder="选择已添加的备考岗位" @change="onPostChange">
            <el-option v-for="post in posts" :key="post" :label="post" :value="post" />
          </el-select>
          <div class="text-muted">岗位清单与当前账号绑定，可在学习总览增删；当前选择会在刷新后保留</div>
        </el-form-item>
        <el-form-item label="题库">
          <el-select v-model="cfg.bankKey" style="width:100%" :disabled="!cfg.post" placeholder="选择该岗位下的题库">
            <el-option v-for="target in availableTargets" :key="target.key" :label="targetLabel(target)" :value="target.key" />
          </el-select>
          <div v-if="cfg.post && !availableTargets.length" class="text-muted">该岗位暂无可用题库</div>
          <div v-else-if="selectedTarget?.kind !== 'questions' && selectedTarget" class="text-muted">
            {{ selectedTarget.name }}沿用原有专项作答流程与历史记录
          </div>
        </el-form-item>
        <template v-if="selectedTarget?.kind === 'questions'">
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
        </template>
      </el-form>
      <el-alert v-if="store.studyPostsLoaded && !posts.length" title="当前账号还没有备考岗位" description="请先到学习总览添加岗位，再回来选择题库。" type="info" :closable="false" show-icon style="margin-bottom:16px" />
      <el-button v-if="!posts.length" style="width:100%;margin-bottom:12px" @click="$router.push('/dashboard')">去学习总览添加岗位</el-button>
      <el-button type="primary" size="large" style="width:100%" :loading="loading" :disabled="!selectedTarget" @click="start">
        {{ startText }}
      </el-button>
    </div>

    <!-- 普通题答题：沿用既有练习会话、判分与错题逻辑 -->
    <QuestionPlayer
      v-else-if="stage === 'play'"
      :questions="questions" mode="practice" :title="`${bankName}${cfg.domain ? ' · ' + cfg.domain : ''} · ${modeName(cfg.mode)}`"
      :recite-mode="cfg.mode === 'recite'" @submit="submit" @exit="stage = 'config'" />

    <!-- 论文/案例不再是独立页面，只作为智能练习内的专项工作区 -->
    <div v-else-if="stage === 'case' || stage === 'essay'" class="practice-special">
      <div class="special-toolbar">
        <el-button @click="stage = 'config'">返回题库选择</el-button>
        <span class="text-muted">{{ ARCHITECT_POST }} · {{ stage === 'case' ? '案例分析' : '论文' }}</span>
      </div>
      <CaseWorkspace v-if="stage === 'case'" />
      <EssayWorkspace v-else />
    </div>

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
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import api from '../api';
import { useUserStore } from '../store';
import QuestionPlayer from './QuestionPlayer.vue';
import AnswerFeedback from '../components/AnswerFeedback.vue';
import CaseWorkspace from '../components/CaseWorkspace.vue';
import EssayWorkspace from '../components/EssayWorkspace.vue';

interface Bank {
  id: number;
  name: string;
  subject: string;
  questionCount: number;
}
type TargetKind = 'questions' | 'case' | 'essay';
interface PracticeTarget {
  key: string;
  name: string;
  kind: TargetKind;
  bankId: number | null;
  questionCount: number | null;
}
interface DomainItem { domain: string; totalQuestions: number }
type PracticeMode = 'random' | 'sequential' | 'wrong' | 'recite';
type Stage = 'config' | 'play' | 'result' | 'case' | 'essay';

const ARCHITECT_POST = '系统架构设计师';
const SPECIAL_TARGETS: PracticeTarget[] = [
  { key: 'case', name: '案例分析', kind: 'case', bankId: null, questionCount: null },
  { key: 'essay', name: '论文', kind: 'essay', bankId: null, questionCount: null },
];
const route = useRoute();
const store = useUserStore();
const banks = ref<Bank[]>([]);
const domains = ref<DomainItem[]>([]);
const cfg = reactive<{ post: string; bankKey: string; mode: PracticeMode; count: number; types: string[]; domain: string | null }>({
  post: '', bankKey: '', mode: 'random', count: 20, types: [], domain: null,
});
const stage = ref<Stage>('config');
const loading = ref(false);
const questions = ref<any[]>([]);
const bankName = ref('');
const r = reactive<any>({ score: 0, correctCount: 0, totalCount: 0, result: [] });
const aiDlg = ref(false);
const aiText = ref('');
const sessionId = ref(0);

const modeName = (m: string) => ({ random: '随机练习', sequential: '顺序练习', wrong: '错题练习', recite: '背题模式' }[m] || m);
const posts = computed(() => store.studyPosts.map(item => item.subject));
const availableTargets = computed<PracticeTarget[]>(() => {
  const targets = banks.value.filter(bank => (bank.subject || '').trim() === cfg.post).map(bank => ({
    key: `bank:${bank.id}`, name: bank.name, kind: 'questions' as const, bankId: bank.id, questionCount: bank.questionCount,
  }));
  return cfg.post === ARCHITECT_POST ? [...targets, ...SPECIAL_TARGETS] : targets;
});
const selectedTarget = computed(() => availableTargets.value.find(target => target.key === cfg.bankKey) || null);
const targetLabel = (target: PracticeTarget) => target.kind === 'questions' ? `${target.name}（${target.questionCount || 0} 题）` : `${target.name}（专项练习）`;
const startText = computed(() => selectedTarget.value && selectedTarget.value.kind !== 'questions' ? `进入${selectedTarget.value.name}` : '开始练习');

function selectSoleTarget() {
  cfg.bankKey = availableTargets.value.length === 1 ? availableTargets.value[0].key : '';
}
function onPostChange(post: string) {
  store.setCurrentPost(post || null);
  selectSoleTarget();
  loadDomains();
}
async function loadDomains() {
  try {
    const params = cfg.post ? { subject: cfg.post } : {};
    domains.value = (await api.get('/stats/domains', { params })).domains || [];
  } catch { domains.value = []; }
}

async function start() {
  const target = selectedTarget.value;
  if (!target) return ElMessage.warning('请先选择岗位和题库');
  if (target.kind === 'case' || target.kind === 'essay') {
    stage.value = target.kind;
    return;
  }
  if (!target.bankId) return ElMessage.warning('请选择题库');
  loading.value = true;
  try {
    const res = await api.post('/practice/start', {
      bankId: target.bankId, mode: cfg.mode, count: cfg.count, types: cfg.types,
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
  const [bankRows] = await Promise.all([api.get('/banks'), store.loadStudyPosts()]);
  banks.value = bankRows;
  cfg.post = store.currentPost && posts.value.includes(store.currentPost) ? store.currentPost : '';
  const kind = typeof route.query.kind === 'string' ? route.query.kind : '';
  if ((kind === 'case' || kind === 'essay') && posts.value.includes(ARCHITECT_POST)) {
    cfg.post = ARCHITECT_POST;
    store.setCurrentPost(ARCHITECT_POST);
    cfg.bankKey = kind;
    stage.value = kind;
  } else {
    if (kind === 'case' || kind === 'essay') ElMessage.info('请先在当前账号的学习总览中添加系统架构设计师岗位');
    selectSoleTarget();
  }
  await loadDomains();
  // 从仪表盘“练此域”跳转而来时预填知识域
  if (typeof route.query.domain === 'string' && route.query.domain) {
    cfg.domain = route.query.domain;
    ElMessage.info(`已按知识域「${route.query.domain}」预填，请选择题库后开始`);
  }
});
</script>

<style scoped>
.result-item { border-bottom: 1px dashed #e4e7ed; padding: 10px 0; }
.special-toolbar { display: flex; align-items: center; gap: 12px; max-width: 1120px; margin: 0 auto; padding: 20px 20px 0; }
</style>
