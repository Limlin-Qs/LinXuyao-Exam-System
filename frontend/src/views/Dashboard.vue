<template>
  <div class="page">
    <div class="flex gap" style="margin-bottom:14px">
      <div class="stat-card" style="background:linear-gradient(135deg,#409eff,#36a3f7);flex:1">
        <div class="label">练习场次</div><div class="num">{{ s.practiceSessions }}</div><div class="icon">📝</div>
      </div>
      <div class="stat-card" style="background:linear-gradient(135deg,#67c23a,#85ce61);flex:1">
        <div class="label">综合正确率</div><div class="num">{{ s.correctRate }}%</div><div class="icon">🎯</div>
      </div>
      <div class="stat-card" style="background:linear-gradient(135deg,#e6a23c,#ebb563);flex:1">
        <div class="label">待复习错题</div><div class="num">{{ s.dueCount }}</div><div class="icon">⏰</div>
      </div>
      <div class="stat-card" style="background:linear-gradient(135deg,#909399,#b1b3b8);flex:1">
        <div class="label">考试均分</div><div class="num">{{ s.avgExamScore }}</div><div class="icon">🏆</div>
      </div>
    </div>

    <div class="flex gap" style="margin-bottom:14px">
      <div class="card" style="flex:1">
        <div class="between mb"><b>快捷入口</b></div>
        <el-space wrap>
          <el-button type="primary" @click="$router.push('/practice')">开始练习</el-button>
          <el-button type="success" @click="$router.push('/review')" v-if="s.dueCount > 0">今日复习（{{ s.dueCount }}）</el-button>
          <el-button type="warning" @click="$router.push('/exams')">模拟考试</el-button>
          <el-button type="info" plain @click="$router.push('/banks')">管理题库</el-button>
          <el-button type="primary" plain @click="$router.push('/ai')">AI 押题分析</el-button>
        </el-space>
      </div>
      <div class="card" style="flex:1">
        <div class="mb"><b>题库规模</b></div>
        <div class="flex gap">
          <el-statistic title="题库数量" :value="s.banks" />
          <el-statistic title="题目总数" :value="s.questions" />
          <el-statistic title="已掌握错题" :value="s.masteredCount" />
        </div>
      </div>
    </div>

    <div class="card">
      <div class="mb"><b>最近练习</b></div>
      <el-table :data="s.recent" empty-text="还没有练习记录，去题库练几道吧！">
        <el-table-column prop="bankName" label="题库" />
        <el-table-column label="模式" width="100">
          <template #default="{ row }">{{ modeName(row.mode) }}</template>
        </el-table-column>
        <el-table-column prop="totalCount" label="题数" width="80" />
        <el-table-column prop="correctCount" label="答对" width="80" />
        <el-table-column label="得分" width="100">
          <template #default="{ row }"><el-tag :type="row.score >= 60 ? 'success' : 'danger'">{{ row.score }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="createdAt" label="时间" width="180" />
      </el-table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive } from 'vue';
import api from '../api';

const s = reactive({ practiceSessions: 0, correctRate: 0, dueCount: 0, avgExamScore: 0, banks: 0, questions: 0, masteredCount: 0, recent: [] as any[] });
const modeName = (m: string) => ({ random: '随机练习', sequential: '顺序练习', recite: '背题模式', wrong: '错题练习' }[m] || m);

onMounted(async () => Object.assign(s, await api.get('/stats/dashboard')));
</script>
