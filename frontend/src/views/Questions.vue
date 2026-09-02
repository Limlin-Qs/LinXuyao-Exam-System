<template>
  <div class="page">
    <div class="between mb">
      <div class="flex gap">
        <el-button @click="$router.back()"><el-icon><Back /></el-icon> 返回</el-button>
        <b>{{ bankName }}</b>
        <el-select v-model="filters.type" placeholder="全部题型" clearable style="width:120px" @change="page = 1; load()">
          <el-option label="单选" value="single" /><el-option label="多选" value="multiple" /><el-option label="判断" value="judge" /><el-option label="填空" value="fill" /><el-option label="简答" value="essay" />
        </el-select>
        <el-select v-model="statusFilter" placeholder="全部状态" clearable style="width:130px" @change="page = 1; load()">
          <el-option label="AI·待确认" value="pending" /><el-option label="AI·已确认" value="verified" /><el-option label="非 AI 题" value="nonai" />
        </el-select>
      </div>
      <div class="flex gap">
        <span v-if="statsLoaded" class="tag-tip">待确认 {{ pendingCount }} · 已确认 {{ verifiedCount }} · 可组卷单选 {{ examReadySingle }}</span>
        <el-button type="warning" plain :disabled="!pendingCount" @click="openReview">快审待确认（{{ pendingCount }}）</el-button>
        <el-button type="primary" plain @click="importDlg = true">批量导入</el-button>
        <el-button type="primary" @click="openQ()"><el-icon><Plus /></el-icon> 新增题目</el-button>
      </div>
    </div>

    <div v-if="selection.length" class="flex gap mb" style="padding:8px 12px;background:var(--el-fill-color-light);border-radius:6px">
      已选 {{ selection.length }} 道题
      <el-button size="small" type="success" @click="batchVerify">批量确认（仅对待确认 AI 题生效）</el-button>
      <el-button size="small" @click="selection = []">取消选择</el-button>
    </div>

    <div class="card">
      <el-table :data="items" empty-text="暂无题目" @selection-change="(s: any[]) => (selection = s)">
        <el-table-column type="selection" width="42" :selectable="(row: any) => !!row.aiGenerated && !row.verifiedAt" />
        <el-table-column label="题型" width="70">
          <template #default="{ row }"><el-tag size="small" :type="typeTag(row.type)">{{ typeName(row.type) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="题干" min-width="320">
          <template #default="{ row }">
            <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:420px">{{ row.content }}</div>
            <div><span v-for="t in row.tags" :key="t" class="tag-tip">{{ t }}</span></div>
          </template>
        </el-table-column>
        <el-table-column label="难度" width="110">
          <template #default="{ row }"><el-rate :model-value="row.difficulty" disabled size="small" /></template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag v-if="row.aiGenerated && !row.verifiedAt" size="small" type="warning">AI·待确认</el-tag>
            <el-tag v-else-if="row.aiGenerated" size="small" type="success">AI·已确认</el-tag>
            <el-tag v-else size="small" type="info" effect="plain">{{ row.source === 'import' ? '导入' : '手动' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="200" fixed="right">
          <template #default="{ row }">
            <el-button v-if="row.aiGenerated && !row.verifiedAt" size="small" type="success" plain @click="confirmQ(row)">确认</el-button>
            <el-button size="small" @click="openQ(row)">编辑</el-button>
            <el-popconfirm title="确定删除该题？" @confirm="delQ(row)">
              <template #reference><el-button size="small" type="danger" plain>删除</el-button></template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </el-table>
      <div class="flex" style="justify-content:flex-end;margin-top:12px">
        <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="total, prev, pager, next" @current-change="load" />
      </div>
    </div>

    <!-- 新增/编辑题目 -->
    <el-dialog v-model="qDlg" :title="qform.id ? '编辑题目' : '新增题目'" width="640px" top="4vh">
      <el-form label-width="70px">
        <el-form-item label="题型">
          <el-select v-model="qform.type" style="width:200px">
            <el-option label="单选题" value="single" /><el-option label="多选题" value="multiple" /><el-option label="判断题" value="judge" /><el-option label="填空题" value="fill" /><el-option label="简答题" value="essay" />
          </el-select>
        </el-form-item>
        <el-form-item label="题干"><el-input v-model="qform.content" type="textarea" :rows="3" placeholder="题目内容" /></el-form-item>
        <el-form-item v-if="['single','multiple'].includes(qform.type)" label="选项">
          <div style="width:100%">
            <div v-for="(o, i) in qform.options" :key="i" class="flex gap" style="margin-bottom:8px">
              <el-tag>{{ o.key }}</el-tag>
              <el-input v-model="o.text" :placeholder="`选项 ${o.key}`" />
              <el-button size="small" type="danger" plain @click="qform.options.splice(i, 1)">删</el-button>
            </div>
            <el-button size="small" @click="qform.options.push({ key: String.fromCharCode(65 + qform.options.length), text: '' })">+ 添加选项</el-button>
          </div>
        </el-form-item>
        <el-form-item label="答案">
          <el-input v-model="qform.answer" :placeholder="answerPlaceholder" />
        </el-form-item>
        <el-form-item label="解析"><el-input v-model="qform.analysis" type="textarea" :rows="2" /></el-form-item>
        <el-form-item label="难度"><el-rate v-model="qform.difficulty" /></el-form-item>
        <el-form-item label="标签"><el-select v-model="qform.tags" multiple filterable allow-create default-first-option style="width:100%"><el-option v-for="t in qform.tags" :key="t" :value="t" /></el-select></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="qDlg = false">取消</el-button>
        <el-button type="primary" @click="saveQ">保存</el-button>
      </template>
    </el-dialog>

    <!-- 快审待确认 AI 题 -->
    <el-dialog v-model="reviewDlg" :title="`快审待确认 ${reviewList.length ? reviewIdx + 1 + ' / ' + reviewList.length : ''}`" width="680px" top="4vh">
      <div v-if="cur">
        <div class="flex gap" style="margin-bottom:8px">
          <el-tag size="small" :type="typeTag(cur.type)">{{ typeName(cur.type) }}</el-tag>
          <span v-for="t in cur.tags" :key="t" class="tag-tip">{{ t }}</span>
        </div>
        <p style="white-space:pre-wrap;line-height:1.7">{{ cur.content }}</p>
        <div v-for="o in cur.options" :key="o.key" :style="{
          padding: '6px 10px',
          marginBottom: '6px',
          borderRadius: '4px',
          background: isCorrectOption(cur, o.key) ? 'var(--el-color-success-light-9)' : 'var(--el-fill-color-light)',
          border: isCorrectOption(cur, o.key) ? '1px solid var(--el-color-success)' : '1px solid transparent',
        }">
          <b>{{ o.key }}.</b> {{ o.text }} <span v-if="isCorrectOption(cur, o.key)">✓ 正确答案</span>
        </div>
        <el-alert v-if="!cur.options || !cur.options.length" type="info" :closable="false" style="margin:8px 0" :title="`答案：${cur.answer}`" />
        <el-alert type="success" :closable="false" style="margin-top:8px" :title="`答案：${cur.answer}`" :description="cur.analysis || '（无解析）'"></el-alert>
      </div>
      <div v-else style="text-align:center;padding:30px 0">本批待确认题目已全部处理完</div>
      <template #footer>
        <template v-if="cur">
          <el-button @click="reviewDlg = false">暂不审了</el-button>
          <el-button @click="reviewSkip">{{ reviewIdx < reviewList.length - 1 ? '跳过，下一题' : '完成' }}</el-button>
          <el-button @click="openQ(cur)">编辑此题</el-button>
          <el-button type="success" @click="reviewConfirm">确认并下一题</el-button>
        </template>
        <el-button v-else type="primary" @click="reviewDlg = false">关闭</el-button>
      </template>
    </el-dialog>

    <!-- 批量导入 -->
    <el-dialog v-model="importDlg" title="批量导入题目" width="600px">
      <el-alert type="info" :closable="false" style="margin-bottom:12px"
        title="支持 TXT / JSON。TXT 格式：序号+题干、A./B./C. 选项、答案：、解析：；JSON 为数组：[{type,content,options,answer,analysis,difficulty,tags}]" />
      <el-radio-group v-model="importForm.format" style="margin-bottom:12px">
        <el-radio value="txt">TXT 文本</el-radio>
        <el-radio value="json">JSON 文本</el-radio>
      </el-radio-group>
      <el-input v-model="importForm.content" type="textarea" :rows="12" placeholder="粘贴题目内容…" />
      <template #footer>
        <el-button @click="importDlg = false">取消</el-button>
        <el-button type="primary" :loading="importing" @click="doImport">导入</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import api from '../api';

const route = useRoute();
const bankId = Number(route.params.id);
const bankName = ref('');
const items = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const filters = reactive<any>({ type: '' });
const statusFilter = ref('');
const selection = ref<any[]>([]);
const qDlg = ref(false);
const importDlg = ref(false);
const importing = ref(false);
const importForm = reactive<any>({ format: 'txt', content: '' });
const qform = reactive<any>({ id: 0, type: 'single', content: '', options: [{ key: 'A', text: '' }, { key: 'B', text: '' }, { key: 'C', text: '' }, { key: 'D', text: '' }], answer: '', analysis: '', difficulty: 3, tags: [] });

/* 确认状态统计 */
const pendingCount = ref(0);
const verifiedCount = ref(0);
const examReadySingle = ref(0);
const statsLoaded = ref(false);

/* 快审 */
const reviewDlg = ref(false);
const reviewList = ref<any[]>([]);
const reviewIdx = ref(0);
const cur = computed(() => reviewList.value[reviewIdx.value] || null);

const typeName = (t: string) => ({ single: '单选', multiple: '多选', judge: '判断', fill: '填空', essay: '简答' }[t] || t);
const typeTag = (t: string) => ({ single: 'primary', multiple: 'warning', judge: 'success', fill: 'info', essay: 'danger' }[t] || 'info');
const answerPlaceholder = computed(() => ({ single: '如：A', multiple: '如：A,B,C', judge: '如：正确/错误', fill: '多空用 | 分隔，如：先进后出|先进先出', essay: '参考要点' }[qform.type] || ''));
/** 选项是否属于正确答案（多选答案形如 A,B,C） */
const isCorrectOption = (q: any, key: string) => String(q.answer || '').split(/[,，]/).map(s => s.trim().toUpperCase()).includes(key);

async function load() {
  const params: any = { page: page.value, pageSize, type: filters.type || undefined };
  if (statusFilter.value === 'pending') { params.aiGenerated = 1; params.verified = 0; }
  else if (statusFilter.value === 'verified') { params.aiGenerated = 1; params.verified = 1; }
  else if (statusFilter.value === 'nonai') { params.aiGenerated = 0; }
  const r = await api.get(`/banks/${bankId}/questions`, { params });
  items.value = r.items;
  total.value = r.total;
  loadStats();
}

async function loadStats() {
  const cnt = (params: any) => api.get(`/banks/${bankId}/questions`, { params: { page: 1, pageSize: 1, ...params } }).then(r => r.total as number);
  const [p, v, nonAiSingle, verifiedAiSingle] = await Promise.all([
    cnt({ aiGenerated: 1, verified: 0 }),
    cnt({ aiGenerated: 1, verified: 1 }),
    cnt({ type: 'single', aiGenerated: 0 }),
    cnt({ type: 'single', aiGenerated: 1, verified: 1 }),
  ]);
  pendingCount.value = p;
  verifiedCount.value = v;
  examReadySingle.value = nonAiSingle + verifiedAiSingle;
  statsLoaded.value = true;
}

async function confirmQ(row: any) {
  await api.patch(`/banks/questions/${row.id}`, { verified: true });
  ElMessage.success('已确认，该题可进入正式卷');
  load();
}

async function batchVerify() {
  if (!selection.value.length) return;
  const r = await api.post(`/banks/${bankId}/questions/verify`, { ids: selection.value.map(s => s.id) });
  ElMessage.success(`已确认 ${r.verified} 道题`);
  selection.value = [];
  load();
}

async function openReview() {
  const r = await api.get(`/banks/${bankId}/questions`, { params: { aiGenerated: 1, verified: 0, page: 1, pageSize: 100 } });
  if (!r.total) return ElMessage.info('没有待确认的 AI 题');
  if (r.total > r.items.length) ElMessage.warning(`待确认共 ${r.total} 题，本次快审前 ${r.items.length} 题`);
  reviewList.value = r.items;
  reviewIdx.value = 0;
  reviewDlg.value = true;
}

async function reviewConfirm() {
  if (!cur.value) return;
  await api.patch(`/banks/questions/${cur.value.id}`, { verified: true });
  reviewList.value.splice(reviewIdx.value, 1);
  if (reviewIdx.value >= reviewList.value.length) reviewIdx.value = Math.max(0, reviewList.value.length - 1);
  if (!reviewList.value.length) { reviewDlg.value = false; ElMessage.success('本批题目已全部确认'); }
  load();  // 同步刷新表格状态列（含状态筛选下的行移除），load 内部会重载统计
}

function reviewSkip() {
  if (reviewIdx.value < reviewList.value.length - 1) reviewIdx.value++;
  else reviewDlg.value = false;
}

function openQ(row?: any) {
  Object.assign(qform, row ? { id: row.id, type: row.type, content: row.content, options: row.options?.length ? row.options.map((o: any) => ({ ...o })) : [], answer: row.answer, analysis: row.analysis || '', difficulty: row.difficulty || 3, tags: row.tags || [] } : { id: 0, type: 'single', content: '', options: [{ key: 'A', text: '' }, { key: 'B', text: '' }, { key: 'C', text: '' }, { key: 'D', text: '' }], answer: '', analysis: '', difficulty: 3, tags: [] });
  qDlg.value = true;
}
async function saveQ() {
  if (!qform.content) return ElMessage.warning('请输入题干');
  const payload: any = { ...qform };
  if (!['single', 'multiple'].includes(qform.type)) payload.options = undefined;
  if (qform.id) await api.patch(`/banks/questions/${qform.id}`, payload);
  else await api.post(`/banks/${bankId}/questions`, payload);
  qDlg.value = false;
  ElMessage.success('已保存');
  load();
}
async function delQ(row: any) {
  await api.delete(`/banks/questions/${row.id}`);
  ElMessage.success('已删除');
  load();
}
async function doImport() {
  if (!importForm.content.trim()) return ElMessage.warning('请粘贴题目内容');
  importing.value = true;
  try {
    const r = await api.post(`/banks/${bankId}/import`, importForm);
    ElMessage.success(`成功导入 ${r.imported} 道题`);
    importDlg.value = false;
    importForm.content = '';
    load();
  } finally { importing.value = false; }
}
onMounted(async () => {
  const b = await api.get(`/banks/${bankId}`);
  bankName.value = b.name;
  load();
});
</script>
