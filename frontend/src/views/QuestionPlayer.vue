<template>
  <div class="card" style="max-width:900px;margin:0 auto">
    <div class="between mb">
      <div class="flex gap">
        <el-button size="small" @click="$emit('exit')">返回</el-button>
        <b>{{ title }}</b>
        <el-tag v-if="mode === 'exam'" type="danger" effect="dark">{{ mm }}:{{ ss }}</el-tag>
        <el-tag v-else type="primary" effect="plain">{{ answeredCount }}/{{ questions.length }} 已答</el-tag>
      </div>
      <el-button v-if="mode === 'exam'" type="primary" @click="doSubmit">交卷</el-button>
      <el-button v-else type="primary" :disabled="!reciteMode && answeredCount < questions.length" @click="doSubmit">提交</el-button>
    </div>

    <el-progress v-if="mode === 'exam'" :percentage="progress" :stroke-width="6" :show-text="false" class="mb" />

    <div v-if="mode === 'exam'" class="q-grid mb">
      <div v-for="(qt, i) in questions" :key="qid(qt)" class="q-cell" :class="{ done: answers[qid(qt)] != null && answers[qid(qt)] !== '', cur: i === idx, uq: uncertain[qid(qt)] }" @click="idx = i">{{ i + 1 }}</div>
    </div>

    <div v-if="questions.length" :key="qid(current)">
      <div class="text-muted mb flex between">
        <div>
          {{ idx + 1 }} / {{ questions.length }} · {{ typeName(current.type) }}
          <span v-if="current.score">（{{ current.score }} 分）</span>
        </div>
        <el-tooltip content="拿不准的题会进入「待回看」清单，判分后答对也保留；可随时取消标记" placement="left">
          <el-button size="small" :type="uncertain[qid(current)] ? 'warning' : 'default'"
            :plain="!uncertain[qid(current)]" @click="toggleUncertain">
            {{ uncertain[qid(current)] ? '✓ 已标拿不准' : '标记拿不准' }}
          </el-button>
        </el-tooltip>
      </div>
      <div class="q-content">{{ current.content }}</div>

      <!-- 选择题 -->
      <div v-if="['single','multiple'].includes(current.type)">
        <div v-for="o in current.options" :key="o.key" class="option-line"
          :class="{ sel: isSelected(o.key), 'sel-wrong': feedback && isWrong(o.key), 'sel-right': feedback && isRight(o.key) }"
          @click="toggle(o.key)">
          <b>{{ o.key }}.</b> {{ o.text }}
        </div>
      </div>
      <!-- 判断题 -->
      <div v-else-if="current.type === 'judge'">
        <div v-for="o in [{ key: '正确', text: '正确' }, { key: '错误', text: '错误' }]" :key="o.key" class="option-line"
          :class="{ sel: answers[qid(current)] === o.key, 'sel-wrong': feedback && answers[qid(current)] === o.key && o.key !== current.answer, 'sel-right': feedback && o.key === current.answer }"
          @click="setAnswer(o.key)">
          {{ o.text }}
        </div>
      </div>
      <!-- 填空题 -->
      <div v-else-if="current.type === 'fill'" class="mt">
        <el-input v-model="answers[qid(current)]" placeholder="填写答案，多空用 | 分隔" size="large" />
      </div>
      <!-- 简答题 -->
      <div v-else class="mt">
        <el-input v-model="answers[qid(current)]" type="textarea" :rows="4" placeholder="作答内容（简答由人工/AI 判分）" />
      </div>

      <!-- 背题模式/反馈时显示答案 -->
      <div v-if="feedback || reciteMode" class="answer-box mt">
        <div><b>正确答案：</b>{{ current.answer }}</div>
        <div v-if="current.analysis" class="mt"><b>解析：</b>{{ current.analysis }}</div>
      </div>
    </div>

    <div class="flex mt" style="justify-content:space-between">
      <el-button :disabled="idx === 0" @click="idx--">上一题</el-button>
      <el-button type="primary" v-if="mode !== 'exam'" :disabled="idx === questions.length - 1" @click="next">下一题</el-button>
      <el-button v-else :disabled="idx === questions.length - 1" @click="idx++">下一题</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessageBox } from 'element-plus';

const props = defineProps<{
  questions: any[];
  mode: 'practice' | 'exam';
  title?: string;
  durationMinutes?: number;
  feedback?: boolean; // 练习模式交卷后是否带答案回显
  reciteMode?: boolean;
}>();
const emit = defineEmits<{ (e: 'submit', v: { answers: any; usedSeconds: number; uncertain: number[] }): void; (e: 'exit'): void }>();

const idx = ref(0);
const answers = ref<any>({});
const uncertain = ref<Record<number, boolean>>({});
const usedSeconds = ref(0);
let timer: any = null;

const current = computed(() => props.questions[idx.value] || {});
// 练习/考试返回的题目字段不同（id / questionId），统一取题号
const qid = (q: any) => q.id ?? q.questionId;
const answeredCount = computed(() => props.questions.filter(q => answers.value[qid(q)] != null && answers.value[qid(q)] !== '').length);
const progress = computed(() => (props.questions.length ? Math.round((answeredCount.value / props.questions.length) * 100) : 0));
const mm = computed(() => String(Math.floor((left.value) / 60)).padStart(2, '0'));
const ss = computed(() => String(left.value % 60).padStart(2, '0'));
const left = computed(() => Math.max(0, (props.durationMinutes || 0) * 60 - usedSeconds.value));

const typeName = (t: string) => ({ single: '单选题', multiple: '多选题', judge: '判断题', fill: '填空题', essay: '简答题' }[t] || t);
// 注意：current 是 computed ref，script 中必须取 .value（模板中才自动解包），否则题号键会变成 undefined
const isSelected = (k: string) => {
  const c = current.value;
  const a = answers.value[qid(c)] || '';
  return c.type === 'multiple' ? a.split(',').includes(k) : a === k;
};
const isWrong = (k: string) => current.value.type === 'single' && isSelected(k) && answers.value[qid(current.value)] !== current.value.answer;
const isRight = (k: string) => (current.value.type === 'single' || current.value.type === 'judge') && k === current.value.answer;

function toggle(k: string) {
  const c = current.value;
  const key = qid(c);
  if (c.type === 'multiple') {
    const arr = (answers.value[key] || '').split(',').filter(Boolean);
    const i = arr.indexOf(k);
    i >= 0 ? arr.splice(i, 1) : arr.push(k);
    answers.value[key] = arr.sort().join(',');
  } else {
    answers.value[key] = k;
  }
}
function setAnswer(v: string) { answers.value[qid(current.value)] = v; }
function toggleUncertain() {
  const key = qid(current.value);
  uncertain.value[key] = !uncertain.value[key]; // 可随时取消；答对后由判分流程保留标记
}
function next() { if (idx.value < props.questions.length - 1) idx.value++; }

const uncertainIds = () => Object.keys(uncertain.value).filter(k => uncertain.value[Number(k)]).map(Number);

async function doSubmit() {
  await ElMessageBox.confirm(props.mode === 'exam' ? '确定要交卷吗？' : '确定提交本次练习吗？', '提示', { type: 'warning' });
  emit('submit', { answers: answers.value, usedSeconds: usedSeconds.value, uncertain: uncertainIds() });
}

watch(left, (v) => { if (props.mode === 'exam' && (props.durationMinutes || 0) > 0 && v <= 0) emit('submit', { answers: answers.value, usedSeconds: usedSeconds.value, uncertain: uncertainIds() }); });

onMounted(() => { timer = setInterval(() => usedSeconds.value++, 1000); });
onBeforeUnmount(() => clearInterval(timer));
</script>

<style scoped>
.q-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.q-cell { width: 34px; height: 34px; border-radius: 6px; background: #f2f3f5; display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 13px; border: 1px solid #e4e7ed; position: relative; }
.q-cell.done { background: #ecf5ff; border-color: #409eff; color: #409eff; }
.q-cell.cur { background: #409eff; color: #fff; }
.q-cell.uq { border-color: #e6a23c; box-shadow: inset 0 0 0 1px #e6a23c; }
.q-cell.uq::after { content: ''; width: 6px; height: 6px; border-radius: 50%; background: #e6a23c; position: absolute; top: 2px; right: 2px; }
.answer-box { background: #f0f9eb; border: 1px solid #b3e19d; border-radius: 8px; padding: 12px 14px; }
</style>
