<template>
  <div class="page">
    <el-tabs v-model="tab">
      <!-- 需求3：练习记录（复用 /practice/history + /practice/sessions/:id，按用户隔离） -->
      <el-tab-pane label="练习记录" name="records">
        <div class="card">
          <DataTable :data="records" :highlight-cols="['accuracy']" @row-click="(row: any) => openRecord(row)" style="cursor:pointer">
            <template #empty>
              <EmptyState description="暂无回看记录" action-text="去练习" @action="$router.push('/practice')" />
            </template>
            <el-table-column prop="bankName" label="题库" min-width="160" />
            <el-table-column label="练习类型" width="120">
              <template #default="{ row }">{{ modeName(row.mode) }}</template>
            </el-table-column>
            <el-table-column label="题数" width="90">
              <template #default="{ row }">{{ row.correctCount }} / {{ row.totalCount }} 对</template>
            </el-table-column>
            <el-table-column label="正确率" width="100" prop="accuracy" sortable="custom" :sort-orders="TRI_SORT_ORDERS">
              <template #default="{ row }">
                <el-tag size="small" :type="rateTag(row)">{{ row.totalCount ? Math.round((row.correctCount / row.totalCount) * 100) : 0 }}%</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="用时" width="100" prop="usedSeconds" sortable="custom" :sort-orders="TRI_SORT_ORDERS">
              <template #default="{ row }">{{ formatTime(row.usedSeconds) }}</template>
            </el-table-column>
            <el-table-column label="时间" width="170">
              <template #default="{ row }">{{ formatDate(row.startedAt) }}</template>
            </el-table-column>
            <el-table-column label="操作" width="110">
              <template #default="{ row }">
                <el-button size="small" type="primary" plain @click.stop="openRecord(row)">逐题回看</el-button>
              </template>
            </el-table-column>
          </DataTable>
          <div class="text-muted mt" style="font-size:12px">仅显示你本人的练习记录（服务端按用户隔离），最多保留最近 50 场。</div>
        </div>
      </el-tab-pane>

      <!-- 需求2：待回看（拿不准标记清单） -->
      <el-tab-pane :label="`待回看${unTotal ? `（${unTotal}）` : ''}`" name="uncertain">
        <div class="card">
          <div class="between mb">
            <div class="flex gap">
              <el-radio-group v-model="unMastered" size="small" @change="loadUncertain">
                <el-radio-button value="0">未掌握</el-radio-button>
                <el-radio-button value="1">已掌握</el-radio-button>
                <el-radio-button value="">全部</el-radio-button>
              </el-radio-group>
              <el-select v-model="unSource" size="small" clearable placeholder="全部来源" style="width:130px" @change="loadUncertain">
                <el-option label="练习" value="practice" /><el-option label="考试" value="exam" /><el-option label="案例" value="case" />
              </el-select>
            </div>
            <span class="text-muted" style="font-size:12px">拿不准的题即使答对也会保留；标记「已掌握」后退出复习队列</span>
          </div>

          <el-table :data="uncertain" empty-text="暂无拿不准的题，作答时点「标记拿不准」即可加入">
            <el-table-column label="题目 / 子问题" min-width="320">
              <template #default="{ row }">
                <template v-if="row.kind === 'question'">
                  <div class="flex gap">
                    <el-tag size="small" :type="typeTag(row.question?.type)">{{ typeName(row.question?.type) }}</el-tag>
                    <span class="uq-content">{{ row.question?.content || '（题目已删除）' }}</span>
                  </div>
                </template>
                <template v-else>
                  <div class="flex gap">
                    <el-tag size="small" type="warning">案例</el-tag>
                    <span class="uq-content">{{ row.case?.question || '（案例已删除）' }}</span>
                  </div>
                </template>
              </template>
            </el-table-column>
            <el-table-column label="我的作答" min-width="160">
              <template #default="{ row }"><span class="text-muted">{{ short(row.userAnswer) }}</span></template>
            </el-table-column>
            <el-table-column label="正确答案 / 得分点" min-width="160">
              <template #default="{ row }">
                <template v-if="row.kind === 'question'">
                  <b style="color:#67c23a">{{ row.question?.answer }}</b>
                  <div v-if="row.question?.analysis" class="text-muted analysis-line">解析：{{ row.question.analysis }}</div>
                </template>
                <template v-else>
                  <div v-for="(p, i) in (row.case?.referencePoints || [])" :key="i" class="text-muted analysis-line">· {{ p }}</div>
                </template>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="110">
              <template #default="{ row }">
                <el-tag v-if="row.masteredAt" size="small" type="success">已掌握</el-tag>
                <el-tag v-else size="small" type="warning">待回看</el-tag>
                <div class="text-muted" style="font-size:12px" v-if="row.dueAt">回看：{{ formatDate(row.dueAt) }}</div>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="170">
              <template #default="{ row }">
                <template v-if="!row.masteredAt">
                  <el-button size="small" type="success" plain @click="master(row)">已掌握</el-button>
                  <el-popconfirm title="取消该拿不准标记？" @confirm="unmark(row)">
                    <template #reference><el-button size="small" type="danger" plain>取消标记</el-button></template>
                  </el-popconfirm>
                </template>
                <el-button v-else size="small" type="warning" plain @click="remind(row)">重回队列</el-button>
              </template>
            </el-table-column>
          </el-table>
          <div class="flex" style="justify-content:flex-end;margin-top:12px">
            <el-pagination v-model:current-page="unPage" :page-size="20" :total="unTotal" layout="total, prev, pager, next" @current-change="loadUncertain" />
          </div>
        </div>
      </el-tab-pane>
    </el-tabs>

    <!-- 练习逐题回看 -->
    <el-dialog v-model="detailDlg" :title="`练习回看 · ${detailSession.bankName || ''}`" width="720px" top="4vh">
      <div class="text-muted mb">
        {{ modeName(detailSession.mode) }} · {{ detailSession.correctCount }} / {{ detailSession.totalCount }} 对 ·
        得分 {{ detailSession.score }} · 用时 {{ formatTime(detailUsedSeconds) }} · {{ formatDate(detailSession.startedAt) }}
      </div>
      <div v-for="(it, i) in detailResult" :key="i" class="detail-item">
        <AnswerFeedback :content="it.question?.content || `第 ${i + 1} 题（已删除）`" :type="it.question?.type"
          :options="it.question?.options" :answer="it.question?.answer" :analysis="it.question?.analysis"
          :user-answer="it.userAnswer" :is-correct="it.isCorrect" />
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import api from '../api';
import AnswerFeedback from '../components/AnswerFeedback.vue';
import DataTable, { TRI_SORT_ORDERS } from '../components/DataTable.vue';
import EmptyState from '../components/EmptyState.vue';

const route = useRoute();
// #8 首页「待回看」直达：/lookback?tab=uncertain 激活待回看标签页（同页 query 变化也要响应）
const tab = ref(route.query.tab === 'uncertain' ? 'uncertain' : 'records');
watch(() => route.query.tab, v => { tab.value = v === 'uncertain' ? 'uncertain' : 'records'; });

/* 练习记录 */
const records = ref<any[]>([]);
const detailDlg = ref(false);
const detailSession = reactive<any>({});
const detailResult = ref<any[]>([]);
const detailUsedSeconds = ref(0);
const modeName = (m: string) => ({ random: '随机练习', sequential: '顺序练习', recite: '背题模式', wrong: '错题练习' }[m] || m);
const typeName = (t?: string) => ({ single: '单选', multiple: '多选', judge: '判断', fill: '填空', essay: '简答' }[t || ''] || t || '题目');
const typeTag = (t?: string) => ({ single: 'primary', multiple: 'warning', judge: 'success', fill: 'info', essay: 'danger' }[t || ''] || 'info');
const rateTag = (row: any) => (row.totalCount && row.correctCount / row.totalCount >= 0.6 ? 'success' : 'danger');
const short = (s: string) => (s ? (s.length > 60 ? s.slice(0, 60) + '…' : s) : '（未作答）');
const formatDate = (d: any) => (d ? String(d).replace('T', ' ').slice(0, 16) : '-');
const formatTime = (sec: number) => `${Math.floor((sec || 0) / 60)}分${(sec || 0) % 60}秒`;

async function loadRecords() {
  const r = await api.get('/practice/history');
  // accuracy 为排序/高亮用的派生字段（totalCount 为 0 记 NaN → 排最后、不参与高亮）
  records.value = r.map((x: any) => ({ ...x, accuracy: x.totalCount ? x.correctCount / x.totalCount : NaN }));
}
async function openRecord(row: any) {
  const r = await api.get(`/practice/sessions/${row.id}`);
  Object.assign(detailSession, r.session);
  detailResult.value = r.result;
  detailUsedSeconds.value = row.usedSeconds || 0;
  detailDlg.value = true;
}

/* 待回看 */
const uncertain = ref<any[]>([]);
const unTotal = ref(0);
const unPage = ref(1);
const unMastered = ref('0');
const unSource = ref('');

async function loadUncertain() {
  const r = await api.get('/uncertain/list', {
    params: {
      page: unPage.value, pageSize: 20,
      mastered: unMastered.value || undefined,
      source: unSource.value || undefined,
    },
  });
  uncertain.value = r.items;
  unTotal.value = r.total;
}
async function master(row: any) {
  await api.post(`/uncertain/${row.id}/mastered`);
  ElMessage.success('已标记掌握，退出复习队列');
  loadUncertain();
}
async function unmark(row: any) {
  await api.delete(`/uncertain/${row.id}`);
  ElMessage.success('已取消标记');
  loadUncertain();
}
async function remind(row: any) {
  // 已掌握项重新标记（服务端会重回队列并清空 masteredAt）
  await api.post('/uncertain/mark', {
    source: row.source || 'practice',
    questionId: row.questionId, caseId: row.caseId, subIndex: row.subIndex,
  });
  ElMessage.success('已重回待回看队列');
  loadUncertain();
}

onMounted(() => { loadRecords(); loadUncertain(); });
</script>

<style scoped>
.uq-content { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 380px; }
.analysis-line { font-size: 12px; margin-top: 2px; }
.detail-item { border-bottom: 1px dashed #e4e7ed; padding: 10px 0; }
</style>
