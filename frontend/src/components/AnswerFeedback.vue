<template>
  <!-- 判分反馈三件套（练习/考试结果、复习判分、练习逐题回看共用）：
       题干（可省）→ 选项文本/作答文本（我的作答标红、正确答案标绿）→ 解析 -->
  <div class="answer-feedback">
    <div v-if="content || score != null || showVerdict" class="flex gap">
      <el-tag v-if="showVerdict" size="small" :type="verdictType">{{ verdictText }}</el-tag>
      <span v-if="content" class="q-content af-content">{{ content }}</span>
      <el-tag v-if="score != null" size="small" style="margin-left:auto">{{ score }}分</el-tag>
      <slot name="extra" />
    </div>

    <!-- 选择/判断题：全部选项文本 + 角标 -->
    <div v-if="isChoice">
      <div v-for="o in displayOptions" :key="o.key" class="option-line af-option"
        :class="{ 'sel-wrong': mineKeys.includes(o.key) && !rightKeys.includes(o.key), 'sel-right': rightKeys.includes(o.key) }">
        <span class="af-option-text"><b>{{ o.key }}.</b> {{ o.text }}</span>
        <span class="af-badges">
          <el-tag v-if="mineKeys.includes(o.key) && !rightKeys.includes(o.key)" size="small" type="danger" effect="plain">我的作答</el-tag>
          <el-tag v-else-if="mineKeys.includes(o.key)" size="small" type="success" effect="plain">我的作答 · 选对</el-tag>
          <el-tag v-if="rightKeys.includes(o.key)" size="small" type="success" effect="dark">正确答案</el-tag>
        </span>
      </div>
    </div>

    <!-- 非选择题：我的答案文本 + 正确答案文本 -->
    <div v-else class="af-texts">
      <div class="af-text-row">
        <el-tag size="small" type="danger" effect="plain">我的作答</el-tag>
        <span class="af-text" :style="userAnswer ? 'color:#f56c6c' : ''">{{ userAnswer || '（未作答）' }}</span>
      </div>
      <div class="af-text-row">
        <el-tag size="small" type="success" effect="plain">正确答案</el-tag>
        <span class="af-text" style="color:#67c23a">{{ answer || '—' }}</span>
      </div>
    </div>

    <div v-if="analysis" class="text-muted af-analysis">解析：{{ analysis }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  content?: string;
  type?: string;
  options?: Array<{ key: string; text: string }>;
  answer?: string;
  analysis?: string;
  userAnswer?: string;
  /** true/1 对，false/0 错，null 待判；不传则不显示对错角标 */
  isCorrect?: boolean | number | null;
  score?: number;
}>();

const isChoice = computed(() => ['single', 'multiple', 'judge'].includes(props.type || ''));
// 判断题无选项数组，按作答页同口径展开为 正确/错误 两项
const displayOptions = computed(() => props.type === 'judge' && !props.options?.length
  ? [{ key: '正确', text: '正确' }, { key: '错误', text: '错误' }]
  : props.options || []);
const keysOf = (s?: string) => (s || '').split(',').map(x => x.trim()).filter(Boolean);
const mineKeys = computed(() => keysOf(props.userAnswer));
const rightKeys = computed(() => keysOf(props.answer));

const showVerdict = computed(() => props.isCorrect !== undefined);
const verdictType = computed(() => (props.isCorrect === true || props.isCorrect === 1) ? 'success' : (props.isCorrect === false || props.isCorrect === 0) ? 'danger' : 'info');
const verdictText = computed(() => (props.isCorrect === true || props.isCorrect === 1) ? '✓ 答对' : (props.isCorrect === false || props.isCorrect === 0) ? '✗ 答错' : '待判');
</script>

<style scoped>
/* 反馈区选项仅作展示：去掉全局 option-line 的指针/悬停交互 */
.answer-feedback .option-line { cursor: default; }
.answer-feedback .option-line:hover { border-color: #e4e7ed; background: transparent; }
.af-content { flex: 1; font-size: 14px; }
.af-option { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 8px; }
.af-option-text { line-height: 1.6; }
.af-badges { display: flex; gap: 6px; flex-shrink: 0; }
.af-texts { margin-top: 8px; display: flex; flex-direction: column; gap: 8px; }
.af-text-row { display: flex; gap: 10px; align-items: flex-start; }
.af-text { white-space: pre-wrap; line-height: 1.6; flex: 1; }
.af-analysis { margin-top: 8px; font-size: 13px; }
</style>
