<template>
  <div class="page">
    <div class="between mb">
      <div class="flex gap">
        <b>错题本</b>
        <el-radio-group v-model="mastered" size="small" @change="load">
          <el-radio-button value="">全部</el-radio-button>
          <el-radio-button value="0">未掌握</el-radio-button>
          <el-radio-button value="1">已掌握</el-radio-button>
        </el-radio-group>
      </div>
      <el-button type="primary" plain @click="$router.push('/review')">去智能复习 →</el-button>
    </div>

    <div class="card">
      <EmptyState v-if="!items.length" description="还没有错题" action-text="去练习" @action="$router.push('/practice')" />
      <div v-for="w in items" :key="w.id" class="wrong-item">
        <div class="between">
          <div class="flex gap">
            <el-tag size="small">{{ typeName(w.question?.type) }}</el-tag>
            <span class="q-content">{{ w.question?.content }}</span>
          </div>
          <div class="flex gap" style="flex-shrink:0">
            <el-tag v-if="w.mastered" type="success" size="small">已掌握</el-tag>
            <el-tag v-else type="danger" size="small">错 {{ w.wrongCount }} 次</el-tag>
          </div>
        </div>

        <!-- 提交前：答案输入 -->
        <template v-if="!w.submitted">
          <div v-if="isChoice(w.question?.type) && w.question?.options?.length" class="mt">
            <div v-for="o in w.question.options" :key="o.key"
              class="option-line"
              :class="{ sel: (w.selKeys || []).includes(o.key) }"
              @click="toggleOption(w, o.key, w.question.type)">
              <b>{{ o.key }}.</b> {{ o.text }}
            </div>
          </div>
          <el-input v-else v-model="w.userAnswer" type="textarea" :rows="3"
            :placeholder="w.question?.type === 'fill' ? '多空用 | 分隔' : '输入你的答案…'" class="mt" />
          <div class="flex gap mt" style="justify-content:flex-end">
            <el-button size="small" type="primary" :loading="w.loading" @click="submitAnswer(w)">提交答案</el-button>
          </div>
        </template>

        <!-- 提交后：显示答案 + 判分结果 -->
        <template v-else>
          <div class="answer-box mt">
            <div class="flex gap">
              <span><b>正确答案：</b>{{ w.question?.answer }}</span>
              <el-tag v-if="w.result" size="small"
                :type="w.result.isCorrect === true ? 'success' : w.result.isCorrect === false ? 'danger' : 'info'">
                {{ w.result.isCorrect === true ? '✓ 答对' : w.result.isCorrect === false ? '✗ 答错' : '待评' }}
              </el-tag>
            </div>
            <div v-if="w.question?.analysis" class="mt"><b>解析：</b>{{ w.question?.analysis }}</div>
          </div>
        </template>
      </div>
      <el-pagination v-if="total > pageSize" v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" style="margin-top:14px" @current-change="load" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';
import EmptyState from '../components/EmptyState.vue';

const items = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 10;
const mastered = ref('');

const typeName = (t: string) => ({ single: '单选', multiple: '多选', judge: '判断', fill: '填空', essay: '简答' }[t] || t);
const isChoice = (t: string) => ['single', 'multiple', 'judge'].includes(t);

function toggleOption(w: any, key: string, type: string) {
  if (!w.selKeys) w.selKeys = [];
  if (type === 'multiple') {
    const i = w.selKeys.indexOf(key);
    if (i >= 0) w.selKeys.splice(i, 1);
    else w.selKeys.push(key);
    w.userAnswer = [...w.selKeys].sort().join(',');
  } else {
    w.selKeys = [key];
    w.userAnswer = key;
  }
}

async function load() {
  const r = await api.get('/review/wrong', { params: { page: page.value, pageSize, mastered: mastered.value || undefined } });
  // 为每个错题项添加交互状态
  items.value = r.items.map((w: any) => ({
    ...w,
    userAnswer: '',
    selKeys: [] as string[],
    submitted: false,
    loading: false,
    result: null as any,
  }));
  total.value = r.total;
}

async function submitAnswer(w: any) {
  w.loading = true;
  try {
    const res = await api.post('/review/answer', { questionId: w.questionId, userAnswer: w.userAnswer || '', rating: 3 });
    w.result = res;
    w.submitted = true;
    ElMessage.success(res.isCorrect === true ? '答对了！进入下一轮复习间隔' : res.isCorrect === false ? '答错了，继续复习' : '已提交，待评');
  } finally { w.loading = false; }
}

onMounted(load);
</script>

<style scoped>
.wrong-item { border-bottom: 1px dashed #e4e7ed; padding: 14px 0; }
.answer-box { background: #f0f9eb; border: 1px solid #b3e19d; border-radius: 8px; padding: 10px 14px; font-size: 14px; }
</style>
