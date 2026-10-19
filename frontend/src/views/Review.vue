<template>
  <div class="page">
    <div class="card" style="max-width:760px;margin:0 auto">
      <div class="between mb">
        <b>智能复习（间隔重复）</b>
        <span class="text-muted">今日待复习：{{ dueCount }} 题</span>
      </div>

      <div v-if="!list.length" style="text-align:center;padding:40px 0">
        <div style="font-size:40px">🎉</div>
        <div class="text-muted mt">今日复习任务已完成，太棒了！</div>
        <el-button class="mt" type="primary" plain @click="$router.push('/practice')">去练习新题</el-button>
      </div>

      <div v-else>
        <div class="flex between mb">
          <el-tag>{{ typeName(cur.question?.type) }}</el-tag>
          <span class="text-muted">第 {{ idx + 1 }} / {{ list.length }} 题 · 已复习 {{ cur.reviewCount || 0 }} 次</span>
        </div>
        <div class="q-content mb">{{ cur.question?.content }}</div>

        <!-- 提交前：答案输入 + 评分按钮 -->
        <template v-if="!submitted">
          <div v-if="isChoice(cur.question?.type) && cur.question?.options?.length" class="mb">
            <div v-for="o in cur.question.options" :key="o.key"
              class="option-line"
              :class="{ sel: selKeys.includes(o.key) }"
              @click="toggleOption(o.key, cur.question.type)">
              <b>{{ o.key }}.</b> {{ o.text }}
            </div>
          </div>
          <el-input v-else v-model="userAnswer" type="textarea" :rows="4"
            :placeholder="cur.question?.type === 'fill' ? '多空用 | 分隔' : '输入你的答案…'" class="mb" />

          <div class="flex gap" style="justify-content:center;padding:10px 0">
            <el-button type="danger" :loading="submitting" @click="rate(1)">✗ 不认识</el-button>
            <el-button type="warning" :loading="submitting" @click="rate(3)">犹豫</el-button>
            <el-button type="success" :loading="submitting" @click="rate(5)">✓ 记住了</el-button>
          </div>
        </template>

        <!-- 提交后：显示答案 + 服务端判分结果 -->
        <template v-else>
          <div class="answer-box mb">
            <div class="flex gap">
              <span><b>正确答案：</b>{{ cur.question?.answer }}</span>
              <el-tag v-if="serverResult" size="small"
                :type="serverResult.isCorrect === true ? 'success' : serverResult.isCorrect === false ? 'danger' : 'info'">
                {{ serverResult.isCorrect === true ? '✓ 答对' : serverResult.isCorrect === false ? '✗ 答错' : '待评' }}
              </el-tag>
            </div>
            <div v-if="cur.question?.analysis" class="mt"><b>解析：</b>{{ cur.question?.analysis }}</div>
            <div v-if="serverResult?.message" class="text-muted mt">{{ serverResult.message }}</div>
          </div>
          <div class="flex gap" style="justify-content:center;padding:10px 0">
            <el-button type="primary" @click="next">下一题</el-button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';

const list = ref<any[]>([]);
const dueCount = ref(0);
const idx = ref(0);
const userAnswer = ref('');
const selKeys = ref<string[]>([]);
const submitted = ref(false);
const submitting = ref(false);
const serverResult = ref<any>(null);
const cur = computed(() => list.value[idx.value] || {});

const typeName = (t: string) => ({ single: '单选', multiple: '多选', judge: '判断', fill: '填空', essay: '简答' }[t] || t);
const isChoice = (t: string) => ['single', 'multiple', 'judge'].includes(t);

function toggleOption(key: string, type: string) {
  if (type === 'multiple') {
    const i = selKeys.value.indexOf(key);
    if (i >= 0) selKeys.value.splice(i, 1);
    else selKeys.value.push(key);
    userAnswer.value = [...selKeys.value].sort().join(',');
  } else {
    selKeys.value = [key];
    userAnswer.value = key;
  }
}

function resetState() {
  userAnswer.value = '';
  selKeys.value = [];
  submitted.value = false;
  serverResult.value = null;
}

async function load() {
  const r = await api.get('/review/due', { params: { count: 30 } });
  list.value = r;
  idx.value = 0;
  resetState();
  dueCount.value = r.length;
}

async function rate(rating: number) {
  submitting.value = true;
  try {
    const res = await api.post('/review/answer', { questionId: cur.value.questionId, userAnswer: userAnswer.value, rating });
    serverResult.value = res;
    submitted.value = true;
    ElMessage.success(rating >= 4 ? '太棒了！' : '没关系，明天再复习一次');
  } finally { submitting.value = false; }
}

function next() {
  resetState();
  if (idx.value < list.value.length - 1) { idx.value++; }
  else { ElMessage.success('本轮复习完成！'); load(); }
}

onMounted(load);
</script>

<style scoped>
.answer-box { background: #f0f9eb; border: 1px solid #b3e19d; border-radius: 8px; padding: 12px 14px; }
</style>
