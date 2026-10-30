<template>
  <div class="page">
    <el-alert type="info" :closable="false" style="margin-bottom:14px"
      title="题目审核门（无免审）：所有来源（手工/导入/扫描入库/真题/AI 生成）的题目一律先审后用；待审与打回题不进入练习题池、正式组卷与押题。"
      description="AI 预审标记（明确错误/疑似问题）仅作参考，不作最终结论；通过后上传者按规则获得积分（每题终身一次）。" />

    <div class="flex gap" style="margin-bottom:14px">
      <div class="stat-card clickable" style="background:linear-gradient(135deg,#e6a23c,#ebb563);flex:1" @click="setStatus('pending')">
        <div class="label">待审核</div><div class="num">{{ queue.pendingCount }}</div><div class="sub">点击查看</div>
      </div>
      <div class="stat-card clickable" style="background:linear-gradient(135deg,#f56c6c,#f89898);flex:1" @click="setStatus('rejected')">
        <div class="label">已打回</div><div class="num">{{ queue.rejectedCount }}</div><div class="sub">点击查看</div>
      </div>
    </div>

    <div class="card">
      <div class="flex gap mb" style="flex-wrap:wrap;align-items:center">
        <el-select v-model="filter.status" style="width:130px" @change="load">
          <el-option label="全部未过审" value="" />
          <el-option label="待审核" value="pending" />
          <el-option label="已打回" value="rejected" />
          <el-option label="已过审" value="approved" />
        </el-select>
        <el-select v-model="filter.aiFlag" style="width:150px" @change="load">
          <el-option label="AI 预审：全部" value="" />
          <el-option label="AI·明确错误" value="confirmed_error" />
          <el-option label="AI·疑似问题" value="suspected_error" />
          <el-option label="无 AI 标记" value="none" />
        </el-select>
        <el-select v-model="filter.source" style="width:130px" @change="load">
          <el-option label="来源：全部" value="" />
          <el-option label="手工" value="manual" />
          <el-option label="导入" value="import" />
          <el-option label="真题" value="real-exam" />
          <el-option label="AI 生成" value="ai" />
        </el-select>
        <el-select v-model="filter.bankId" style="width:200px" clearable placeholder="题库：全部" @change="load">
          <el-option v-for="b in banks" :key="b.id" :label="b.name" :value="b.id" />
        </el-select>
        <div style="flex:1"></div>
        <el-button size="small" :disabled="!selected.length" :loading="preReviewing" @click="runPreReview">AI 预审选中（≤20）</el-button>
        <el-button size="small" type="primary" :disabled="!selected.length" @click="batchApprove">批量通过选中</el-button>
        <el-button size="small" @click="load">刷新</el-button>
      </div>

      <el-skeleton v-if="loading && !queue.items.length" :rows="3" animated />
      <DataTable
        v-else
        :data="queue.items"
        :text-cols="['bankName', 'type', 'source']"
        @selection-change="(r: any[]) => (selected = r)"
      >
        <template #empty><EmptyState description="暂无待审核题目" /></template>
        <el-table-column type="selection" width="42" :selectable="(row: any) => !row.verifiedAt" />
        <el-table-column prop="id" label="ID" width="64" sortable="custom" :sort-orders="TRI_SORT_ORDERS" />
        <el-table-column prop="bankName" label="题库" min-width="140" show-overflow-tooltip sortable="custom" :sort-orders="TRI_SORT_ORDERS" />
        <el-table-column label="题型" width="76" prop="type" sortable="custom" :sort-orders="TRI_SORT_ORDERS">
          <template #default="{ row }">{{ typeNames[row.type] || row.type }}</template>
        </el-table-column>
        <el-table-column label="题干" min-width="260" show-overflow-tooltip>
          <template #default="{ row }">
            <span>{{ row.content }}</span>
            <el-tag v-if="row.aiGenerated" size="small" type="warning" style="margin-left:6px">AI 生成</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="来源" width="80" prop="source" sortable="custom" :sort-orders="TRI_SORT_ORDERS">
          <template #default="{ row }">{{ sourceNames[row.source] || row.source }}</template>
        </el-table-column>
        <el-table-column label="AI 预审" width="120">
          <template #default="{ row }">
            <el-tooltip v-if="row.aiReviewFlag" :content="row.aiReviewReason || ''" placement="top">
              <el-tag size="small" :type="row.aiReviewFlag === 'confirmed_error' ? 'danger' : 'warning'">
                {{ row.aiReviewFlag === 'confirmed_error' ? '明确错误' : '疑似问题' }}
              </el-tag>
            </el-tooltip>
            <span v-else class="text-muted" style="font-size:12px">—</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="96">
          <template #default="{ row }">
            <el-tag v-if="row.rejectedAt" size="small" type="danger">已打回</el-tag>
            <el-tag v-else-if="row.verifiedAt" size="small" type="success">已过审</el-tag>
            <el-tag v-else size="small" type="warning">待审核</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="提交时间" width="160">
          <template #default="{ row }">{{ String(row.createdAt).replace('T', ' ').slice(0, 19) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="180" fixed="right">
          <template #default="{ row }">
            <el-button size="small" @click="openDetail(row)">查看</el-button>
            <el-button v-if="!row.verifiedAt" size="small" type="success" @click="approve(row)">通过</el-button>
            <el-button v-if="!row.rejectedAt" size="small" type="danger" @click="reject(row)">打回</el-button>
          </template>
        </el-table-column>
      </DataTable>

      <div class="between mt">
        <span class="text-muted" style="font-size:12px">共 {{ queue.total }} 条</span>
        <el-pagination layout="prev, pager, next" :page-size="queue.pageSize" :total="queue.total" :current-page="queue.page" @current-change="(p: number) => { filter.page = p; load(); }" />
      </div>
    </div>

    <el-dialog v-model="detail.visible" :title="`题目 #${detail.row?.id || ''} 详情`" width="680px">
      <template v-if="detail.row">
        <el-alert v-if="detail.row.rejectedAt" type="error" :closable="false" style="margin-bottom:10px"
          :title="`已打回：${detail.row.rejectReason || '（未填写理由）'}`" />
        <el-alert v-if="detail.row.aiReviewFlag" :closable="false" style="margin-bottom:10px"
          :type="detail.row.aiReviewFlag === 'confirmed_error' ? 'error' : 'warning'"
          :title="`AI 预审（仅供参考）：${detail.row.aiReviewFlag === 'confirmed_error' ? '明确错误' : '疑似问题'} —— ${detail.row.aiReviewReason || ''}`" />
        <div class="detail-block"><b>题型：</b>{{ typeNames[detail.row.type] || detail.row.type }}　<b>来源：</b>{{ sourceNames[detail.row.source] || detail.row.source }}　<b>题库：</b>{{ detail.row.bankName }}</div>
        <div class="detail-block"><b>题干：</b><div class="pre">{{ detail.row.content }}</div></div>
        <div v-if="detail.row.options?.length" class="detail-block"><b>选项：</b>
          <div v-for="o in detail.row.options" :key="o.key" class="pre">{{ o.key }}. {{ o.text }}</div>
        </div>
        <div class="detail-block"><b>参考答案：</b><span class="pre">{{ detail.row.answer }}</span></div>
        <div class="detail-block"><b>解析：</b><div class="pre">{{ detail.row.analysis || '（空）' }}</div></div>
      </template>
      <template #footer>
        <el-button v-if="detail.row && !detail.row.verifiedAt" type="success" @click="approve(detail.row)">通过</el-button>
        <el-button v-if="detail.row && !detail.row.rejectedAt" type="danger" @click="reject(detail.row)">打回</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue';
import api from '../api';
import { ElMessage, ElMessageBox } from 'element-plus';
import DataTable, { TRI_SORT_ORDERS } from '../components/DataTable.vue';
import EmptyState from '../components/EmptyState.vue';

const typeNames: Record<string, string> = { single: '单选', multiple: '多选', judge: '判断', fill: '填空', essay: '简答' };
const sourceNames: Record<string, string> = { manual: '手工', import: '导入', 'real-exam': '真题', ai: 'AI 生成' };

const queue = ref<any>({ total: 0, page: 1, pageSize: 20, pendingCount: 0, rejectedCount: 0, items: [] });
const banks = ref<any[]>([]);
const selected = ref<any[]>([]);
const loading = ref(false);
const preReviewing = ref(false);
const filter = reactive<any>({ status: '', aiFlag: '', source: '', bankId: null, page: 1 });
const detail = reactive<{ visible: boolean; row: any }>({ visible: false, row: null });

async function load() {
  loading.value = true;
  try {
    const params: any = { page: filter.page };
    if (filter.status) params.status = filter.status;
    if (filter.aiFlag) params.aiFlag = filter.aiFlag;
    if (filter.source) params.source = filter.source;
    if (filter.bankId) params.bankId = filter.bankId;
    queue.value = await api.get('/banks/review/queue', { params });
  } finally {
    loading.value = false;
  }
}

async function loadBanks() {
  try { banks.value = (await api.get('/banks')) as any[]; } catch { banks.value = []; }
}

function setStatus(s: string) { filter.status = s; filter.page = 1; load(); }

async function approve(row: any) {
  await api.patch(`/banks/questions/${row.id}`, { verified: true });
  ElMessage.success(`题目 #${row.id} 已通过`);
  detail.visible = false;
  load();
}

function reject(row: any) {
  ElMessageBox.prompt('打回理由将展示给提交者，用于定向修正（必填，≤500 字）', `打回题目 #${row.id}`, {
    confirmButtonText: '打回',
    cancelButtonText: '取消',
    inputType: 'textarea',
    inputValidator: (v: string) => (!!v && !!v.trim() ? true : '请填写打回理由'),
  }).then(async ({ value }) => {
    await api.post(`/banks/questions/${row.id}/reject`, { reason: value.trim() });
    ElMessage.success(`题目 #${row.id} 已打回`);
    detail.visible = false;
    load();
  }).catch(() => {});
}

async function batchApprove() {
  const rows = selected.value.filter((r: any) => !r.verifiedAt);
  if (!rows.length) { ElMessage.warning('选中题目均已过审'); return; }
  const byBank = new Map<number, number[]>();
  for (const r of rows) {
    if (!byBank.has(r.bankId)) byBank.set(r.bankId, []);
    byBank.get(r.bankId)!.push(r.id);
  }
  let verified = 0;
  for (const [bankId, ids] of byBank) {
    const res: any = await api.post(`/banks/${bankId}/questions/verify`, { ids });
    verified += res.verified || 0;
  }
  ElMessage.success(`已通过 ${verified} 道题`);
  load();
}

async function runPreReview() {
  const ids = selected.value.filter((r: any) => !r.verifiedAt).slice(0, 20).map((r: any) => r.id);
  if (!ids.length) { ElMessage.warning('请选择未过审的题目（AI 预审仅针对待审题）'); return; }
  preReviewing.value = true;
  try {
    const res: any = await api.post('/ai/review-questions', { questionIds: ids });
    if (res.error) ElMessage.warning(`AI 预审部分失败：${res.error}`);
    ElMessage.success(`AI 预审完成：${res.reviewed} 题已标记，其中 ${res.flagged} 题存在问题`);
    load();
  } finally {
    preReviewing.value = false;
  }
}

function openDetail(row: any) { detail.row = row; detail.visible = true; }

onMounted(() => { load(); loadBanks(); });
</script>

<style scoped>
.detail-block { margin-bottom: 10px; line-height: 1.7; }
.pre { white-space: pre-wrap; word-break: break-all; margin-top: 4px; }
</style>
