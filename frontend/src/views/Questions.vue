<template>
  <div class="page">
    <!-- #10 排版：页头两行——标题+统计横排一行，筛选与操作按钮一行，全部可换行不横向滚动 -->
    <div class="q-header mb">
      <div class="flex gap mb" style="flex-wrap:wrap;min-width:0">
        <el-button @click="$router.back()"><el-icon><Back /></el-icon> 返回</el-button>
        <el-tooltip :content="bankName" :disabled="!bankName" placement="top">
          <b class="q-bank-title">{{ bankName }}</b>
        </el-tooltip>
        <span v-if="statsLoaded" class="q-stats-line">
          <span>待确认 {{ pendingCount }}</span><i>·</i>
          <span>已确认 {{ verifiedCount }}</span><i>·</i>
          <span>真题待核实 {{ realPendingCount }}</span><i>·</i>
          <span>缺解析 {{ missingCount }}</span><i>·</i>
          <span>可组卷单选 {{ examReadySingle }}</span>
        </span>
      </div>
      <div class="between" style="flex-wrap:wrap;gap:10px">
        <div class="flex gap" style="flex-wrap:wrap">
          <el-select v-model="filters.type" placeholder="全部题型" clearable style="width:120px" @change="page = 1; load()">
            <el-option label="单选" value="single" /><el-option label="多选" value="multiple" /><el-option label="判断" value="judge" /><el-option label="填空" value="fill" /><el-option label="简答" value="essay" />
          </el-select>
          <el-select v-model="statusFilter" placeholder="全部状态" clearable style="width:140px" @change="page = 1; load()">
            <el-option label="AI·待确认" value="pending" /><el-option label="AI·已确认" value="verified" /><el-option label="非 AI 题" value="nonai" />
            <el-option label="真题·待核实" value="realpending" /><el-option label="真题·已核实" value="realverified" />
            <el-option label="缺解析" value="noanalysis" />
          </el-select>
        </div>
        <div class="flex gap" style="flex-wrap:wrap">
          <el-button type="warning" plain :disabled="!pendingCount" @click="openReview('ai')">快审待确认（{{ pendingCount }}）</el-button>
          <el-button type="danger" plain :disabled="!realPendingCount" @click="openReview('real')">快审真题（{{ realPendingCount }}）</el-button>
          <el-button type="warning" plain :disabled="!missingCount" @click="openFillDlg">AI 补解析（{{ missingCount }}）</el-button>
          <el-dropdown @command="doExport">
            <el-button type="primary" plain :disabled="exporting">
              导出题目<el-icon class="el-icon--right"><Download /></el-icon>
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="json">导出 JSON（无损，可回灌导入）</el-dropdown-item>
                <el-dropdown-item command="txt">导出 TXT（与导入格式互逆）</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-button type="success" plain @click="$router.push(`/banks/${bankId}/scan`)">扫描入库</el-button>
          <el-button type="primary" plain @click="importDlg = true">批量导入</el-button>
          <el-button type="primary" @click="openQ()"><el-icon><Plus /></el-icon> 新增题目</el-button>
        </div>
      </div>
    </div>

    <div v-if="selection.length" class="flex gap mb" style="padding:8px 12px;background:var(--el-fill-color-light);border-radius:6px">
      已选 {{ selection.length }} 道题
      <el-button size="small" type="success" @click="batchVerify">批量确认（仅对 AI 待确认题与真题生效）</el-button>
      <el-button size="small" @click="selection = []">取消选择</el-button>
    </div>

    <div class="card">
      <el-skeleton v-if="loading && !items.length" :rows="3" animated />
      <DataTable v-else :data="items" @selection-change="(s: any[]) => (selection = s)">
        <template #empty><span class="text-muted">暂无题目</span></template>
        <el-table-column type="selection" width="42" :selectable="(row: any) => !row.verifiedAt" />
        <el-table-column prop="id" label="ID" width="70" sortable="custom" :sort-orders="TRI_SORT_ORDERS" />
        <el-table-column label="题型" width="70">
          <template #default="{ row }"><el-tag size="small" :type="typeTag(row.type)">{{ typeName(row.type) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="题干" min-width="320">
          <template #default="{ row }">
            <div class="q-content-cell">{{ row.content }}</div>
            <div><span v-for="t in row.tags" :key="t" class="tag-tip">{{ t }}</span></div>
          </template>
        </el-table-column>
        <el-table-column label="难度" width="110" prop="difficulty" sortable="custom" :sort-orders="TRI_SORT_ORDERS">
          <template #default="{ row }"><el-rate :model-value="row.difficulty" disabled size="small" /></template>
        </el-table-column>
        <el-table-column label="状态" width="120">
          <template #default="{ row }">
            <!-- #11 审核门（无免审）：所有来源统一 待审核/已过审/已打回 -->
            <el-tag v-if="row.rejectedAt" size="small" type="danger">已打回</el-tag>
            <el-tag v-else-if="!row.verifiedAt" size="small" type="warning">待审核</el-tag>
            <el-tag v-else size="small" type="success">已过审</el-tag>
            <div>
              <el-tag size="small" type="info" effect="plain">{{ sourceName(row.source) }}</el-tag>
              <el-tag v-if="row.aiReviewFlag" size="small" :type="row.aiReviewFlag === 'confirmed_error' ? 'danger' : 'warning'" effect="plain">AI 预审</el-tag>
              <el-tag v-else-if="row.analysisAiGenerated" size="small" type="warning" effect="plain" style="margin-top:2px">AI 解析·待核实</el-tag>
              <el-tag v-else-if="!String(row.analysis || '').trim()" size="small" type="info" effect="plain" style="margin-top:2px">缺解析</el-tag>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="200" fixed="right">
          <template #default="{ row }">
            <el-button v-if="!row.verifiedAt" size="small" type="success" plain @click="confirmQ(row)">确认</el-button>
            <el-button size="small" @click="openQ(row)">编辑</el-button>
            <el-popconfirm title="确定删除该题？" @confirm="delQ(row)">
              <template #reference><el-button size="small" type="danger" plain>删除</el-button></template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </DataTable>
      <div class="flex" style="justify-content:flex-end;margin-top:12px">
        <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="total, prev, pager, next" @current-change="load" />
      </div>
    </div>

    <!-- 新增/编辑题目 -->
    <el-dialog v-model="qDlg" :title="qform.id ? '编辑题目' : '新增题目'" width="640px" top="4vh">
      <el-alert v-if="editingRejected" type="error" :closable="false" style="margin-bottom:12px"
        :title="`该题已被审核打回：${editingRejectReason}`"
        description="修改并保存后将自动回到待审核队列，等待再次审核。" />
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
    <el-dialog v-model="reviewDlg" :title="`${reviewSrc === 'real' ? '快审真题（核对题面与答案）' : '快审待确认'} ${reviewList.length ? reviewIdx + 1 + ' / ' + reviewList.length : ''}`" width="680px" top="4vh">
      <div v-if="cur">
        <el-alert v-if="reviewSrc === 'real'" type="warning" :closable="false" style="margin-bottom:8px"
          title="真题来自网络回忆版，官方不公布标准答案：请核对题干、选项与答案，确认后才可进入正式模拟卷" />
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
      <el-button size="small" style="margin-bottom:12px;margin-left:12px" @click="downloadTemplate">
        <el-icon><Download /></el-icon>&nbsp;下载{{ importForm.format === 'json' ? 'JSON' : 'TXT' }}模板示例
      </el-button>
      <div style="margin-bottom:12px">
        <span style="margin-right:8px">题目来源：</span>
        <el-radio-group v-model="importForm.source">
          <el-radio value="import">普通题</el-radio>
          <el-radio value="real-exam">真题（未核实）</el-radio>
        </el-radio-group>
        <div class="tag-tip" style="margin-top:4px">真题默认未核实：练习可直接作答，但须人工核实后才可进入正式卷/押题；JSON 题内已带 source 的以题内标记为准。</div>
      </div>
      <el-input v-model="importForm.content" type="textarea" :rows="12" placeholder="粘贴题目内容…" />
      <template #footer>
        <el-button @click="importDlg = false">取消</el-button>
        <el-button type="primary" :loading="importing" @click="doImport">导入</el-button>
      </template>
    </el-dialog>

    <!-- AI 补解析（需求4） -->
    <el-dialog v-model="fillDlg" title="AI 补解析" width="520px">
      <el-alert type="info" :closable="false" style="margin-bottom:12px"
        title="为「缺解析」的题目按需生成解析（贡献人触发，对贡献人免费）"
        description="生成结果带「AI 生成·待核实」标识，可人工改写；已有解析的题目永远不会被覆盖。单次最多 20 题。" />
      <el-form label-width="90px">
        <el-form-item label="当前缺解析">
          <b>{{ missingCount }} 题</b>
        </el-form-item>
        <el-form-item label="本次生成">
          <el-input-number v-model="fillCount" :min="1" :max="20" />
          <span class="text-muted" style="margin-left:10px">按列表顺序取前 N 题</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="fillDlg = false">取消</el-button>
        <el-button type="primary" :loading="filling" @click="doFillBatch">生成解析</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import api from '../api';
import DataTable, { TRI_SORT_ORDERS } from '../components/DataTable.vue';

const route = useRoute();
const bankId = Number(route.params.id);
const bankName = ref('');
const items = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const page = ref(1);
const pageSize = 20;
const filters = reactive<any>({ type: '' });
const statusFilter = ref('');
const selection = ref<any[]>([]);
const qDlg = ref(false);
const importDlg = ref(false);
const importing = ref(false);
const importForm = reactive<any>({ format: 'txt', source: 'import', content: '' });
const exporting = ref(false);

/* 导入模板示例：与后端 parseTxtQuestions / parseImport 的解析规则严格一致 */
const TXT_TEMPLATE = `1. 下列关于模块化单体的说法正确的是？
A. 必须立即拆分为微服务
B. 单体内可按领域边界划分模块
C. 不适合个人或小团队使用
D. 不能使用关系型数据库
答案：B
解析：模块化单体强调领域边界与可迁移性，规模不大时优先保持单体，不引入微服务基础设施。

2. SQLite 仅适用于本地开发与演示环境
答案：正确
解析：生产数据策略见 ADR-0002，TypeORM 已兼容迁移到 PostgreSQL`;

const JSON_TEMPLATE = JSON.stringify([
  {
    type: 'single',
    content: '下列关于模块化单体的说法正确的是？',
    options: [
      { key: 'A', text: '必须立即拆分为微服务' },
      { key: 'B', text: '单体内可按领域边界划分模块' },
      { key: 'C', text: '不适合个人或小团队使用' },
      { key: 'D', text: '不能使用关系型数据库' },
    ],
    answer: 'B',
    analysis: '模块化单体强调领域边界与可迁移性，规模不大时优先保持单体。',
    difficulty: 3,
    tags: ['架构基础'],
  },
  {
    type: 'multiple',
    content: '关于质量属性与 ATAM，下列说法正确的有？',
    options: [
      { key: 'A', text: 'ATAM 用于评估架构对质量属性的满足程度' },
      { key: 'B', text: '多个正确答案用逗号分隔' },
      { key: 'C', text: '性能与可用性可以互相替代' },
      { key: 'D', text: '质量属性场景包含刺激、环境与响应' },
    ],
    answer: 'A,B,D',
    analysis: '质量属性之间是权衡关系而非替代关系。',
    difficulty: 4,
    tags: ['质量属性'],
  },
  {
    type: 'judge',
    content: 'SQLite 仅适用于本地开发与演示环境',
    answer: '正确',
    analysis: '生产数据策略见 ADR-0002。',
    difficulty: 2,
    tags: ['架构基础'],
  },
], null, 2);

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadTemplate() {
  if (importForm.format === 'json') downloadText('questions-template.json', JSON_TEMPLATE);
  else downloadText('questions-template.txt', TXT_TEMPLATE);
}

async function doExport(format: string) {
  exporting.value = true;
  try {
    const r = await api.get(`/banks/${bankId}/export`, { params: { format } });
    const name = (bankName.value || 'bank').replace(/[\\/:*?"<>|]/g, '_');
    downloadText(`${name}-questions.${format}`, r.content);
    ElMessage.success(`已导出 ${r.count} 道题`);
  } finally { exporting.value = false; }
}
const qform = reactive<any>({ id: 0, type: 'single', content: '', options: [{ key: 'A', text: '' }, { key: 'B', text: '' }, { key: 'C', text: '' }, { key: 'D', text: '' }], answer: '', analysis: '', difficulty: 3, tags: [] });
const editingRow = ref<any>(null); // #11：编辑中的原始行（展示打回理由）
const editingRejected = computed(() => !!(editingRow.value?.rejectedAt && !editingRow.value?.verifiedAt));
const editingRejectReason = computed(() => editingRow.value?.rejectReason || '（未填写理由）');

/* 确认状态统计 */
const pendingCount = ref(0);
const verifiedCount = ref(0);
const realPendingCount = ref(0);
const missingCount = ref(0);
const examReadySingle = ref(0);
const statsLoaded = ref(false);

/* 快审 */
const reviewDlg = ref(false);
const reviewList = ref<any[]>([]);
const reviewIdx = ref(0);
const reviewSrc = ref<'ai' | 'real'>('ai');
const cur = computed(() => reviewList.value[reviewIdx.value] || null);

const typeName = (t: string) => ({ single: '单选', multiple: '多选', judge: '判断', fill: '填空', essay: '简答' }[t] || t);
const typeTag = (t: string) => ({ single: 'primary', multiple: 'warning', judge: 'success', fill: 'info', essay: 'danger' }[t] || 'info');
const sourceName = (s: string) => ({ manual: '手工', import: '导入', 'real-exam': '真题', ai: 'AI 生成' }[s] || s || '手工');
const answerPlaceholder = computed(() => ({ single: '如：A', multiple: '如：A,B,C', judge: '如：正确/错误', fill: '多空用 | 分隔，如：先进后出|先进先出', essay: '参考要点' }[qform.type] || ''));
/** 选项是否属于正确答案（多选答案形如 A,B,C） */
const isCorrectOption = (q: any, key: string) => String(q.answer || '').split(/[,，]/).map(s => s.trim().toUpperCase()).includes(key);

async function load() {
  loading.value = true;
  try {
    const params: any = { page: page.value, pageSize, type: filters.type || undefined };
    if (statusFilter.value === 'pending') { params.aiGenerated = 1; params.verified = 0; }
    else if (statusFilter.value === 'verified') { params.aiGenerated = 1; params.verified = 1; }
    else if (statusFilter.value === 'nonai') { params.aiGenerated = 0; }
    else if (statusFilter.value === 'realpending') { params.source = 'real-exam'; params.verified = 0; }
    else if (statusFilter.value === 'realverified') { params.source = 'real-exam'; params.verified = 1; }
    else if (statusFilter.value === 'noanalysis') { params.missingAnalysis = 1; }
    const r = await api.get(`/banks/${bankId}/questions`, { params });
    items.value = r.items;
    total.value = r.total;
    loadStats();
  } finally {
    loading.value = false;
  }
}

async function loadStats() {
  const cnt = (params: any) => api.get(`/banks/${bankId}/questions`, { params: { page: 1, pageSize: 1, ...params } }).then(r => r.total as number);
  const [p, v, realPending, missing, nonAiSingle, verifiedAiSingle, unverifiedRealSingle] = await Promise.all([
    cnt({ aiGenerated: 1, verified: 0 }),
    cnt({ aiGenerated: 1, verified: 1 }),
    cnt({ source: 'real-exam', verified: 0 }),
    cnt({ missingAnalysis: 1 }),
    cnt({ type: 'single', aiGenerated: 0 }),
    cnt({ type: 'single', aiGenerated: 1, verified: 1 }),
    cnt({ type: 'single', source: 'real-exam', verified: 0 }),
  ]);
  pendingCount.value = p;
  verifiedCount.value = v;
  realPendingCount.value = realPending;
  missingCount.value = missing;
  // 可组卷单选 = 非 AI 单选（去掉未核实真题） + 已确认 AI 单选 + 已核实真题单选（口径与后端 isExamPoolEligible 一致）
  examReadySingle.value = nonAiSingle - unverifiedRealSingle + verifiedAiSingle;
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

async function openReview(mode: 'ai' | 'real' = 'ai') {
  // 真题与 AI 题共用快审流程：AI 题核对生成质量，真题核对回忆版题面与答案（官方不公布标准答案）
  const params: any = mode === 'real'
    ? { source: 'real-exam', verified: 0, page: 1, pageSize: 100 }
    : { aiGenerated: 1, verified: 0, page: 1, pageSize: 100 };
  const r = await api.get(`/banks/${bankId}/questions`, { params });
  if (!r.total) return ElMessage.info(mode === 'real' ? '没有待核实的真题' : '没有待确认的 AI 题');
  if (r.total > r.items.length) ElMessage.warning(`待处理共 ${r.total} 题，本次快审前 ${r.items.length} 题`);
  reviewList.value = r.items;
  reviewIdx.value = 0;
  reviewSrc.value = mode;
  reviewDlg.value = true;
}

async function reviewConfirm() {
  if (!cur.value) return;
  await api.patch(`/banks/questions/${cur.value.id}`, { verified: true });
  reviewList.value.splice(reviewIdx.value, 1);
  if (reviewIdx.value >= reviewList.value.length) reviewIdx.value = Math.max(0, reviewList.value.length - 1);
  if (!reviewList.value.length) { reviewDlg.value = false; ElMessage.success(reviewSrc.value === 'real' ? '本批真题已全部核实' : '本批题目已全部确认'); }
  load();  // 同步刷新表格状态列（含状态筛选下的行移除），load 内部会重载统计
}

function reviewSkip() {
  if (reviewIdx.value < reviewList.value.length - 1) reviewIdx.value++;
  else reviewDlg.value = false;
}

function openQ(row?: any) {
  Object.assign(qform, row ? { id: row.id, type: row.type, content: row.content, options: row.options?.length ? row.options.map((o: any) => ({ ...o })) : [], answer: row.answer, analysis: row.analysis || '', difficulty: row.difficulty || 3, tags: row.tags || [] } : { id: 0, type: 'single', content: '', options: [{ key: 'A', text: '' }, { key: 'B', text: '' }, { key: 'C', text: '' }, { key: 'D', text: '' }], answer: '', analysis: '', difficulty: 3, tags: [] });
  editingRow.value = row || null; // #11：记录打回理由展示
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

/* AI 补解析（需求4）：贡献人按需触发，已有解析拒绝覆盖（服务端 400） */
const fillDlg = ref(false);
const filling = ref(false);
const fillCount = ref(10);

function openFillDlg() { fillCount.value = Math.min(10, Math.max(1, missingCount.value)); fillDlg.value = true; }

async function doFillBatch() {
  filling.value = true;
  try {
    const r = await api.get(`/banks/${bankId}/questions`, { params: { page: 1, pageSize: fillCount.value, missingAnalysis: 1 } });
    if (!r.items.length) { ElMessage.info('没有缺解析的题目'); return; }
    const res = await api.post('/ai/fill-analysis', { questionIds: r.items.map((i: any) => i.id) });
    ElMessage.success(`已生成 ${res.generated} 条解析（AI 生成·待核实）`);
    fillDlg.value = false;
    load();
  } finally { filling.value = false; }
}
onMounted(async () => {
  const b = await api.get(`/banks/${bankId}`);
  bankName.value = b.name;
  load();
});
</script>

<style scoped>
/* #10 排版：题库标题截断（悬浮显示全名）、统计条横排可换行、题干单元格弹性截断 */
.q-bank-title { min-width: 0; max-width: 36vw; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 16px; }
.q-stats-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; color: #909399; font-size: 13px; min-width: 0; }
.q-stats-line i { font-style: normal; color: #c0c4cc; }
.q-content-cell { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
