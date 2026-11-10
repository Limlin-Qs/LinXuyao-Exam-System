<template>
  <div class="page">
    <div class="between mb">
      <div>
        <el-button link @click="$router.push('/banks')">← 返回题库管理</el-button>
        <h3 class="admin-title">系统架构设计师 · 案例分析</h3>
      </div>
      <el-button type="primary" @click="openCreate">新增案例题</el-button>
    </div>
    <div class="card">
      <div class="between mb">
        <el-input v-model="q" clearable placeholder="搜索标题、知识域或案例类型" style="max-width:320px" @keyup.enter="search" />
        <span class="text-muted">共 {{ total }} 道案例题；删除题目不会删除历史作答快照</span>
      </div>
      <el-table :data="items" v-loading="loading" empty-text="暂无案例题">
        <el-table-column prop="title" label="案例标题" min-width="240" show-overflow-tooltip />
        <el-table-column prop="knowledgeDomain" label="知识域" min-width="120"><template #default="{ row }">{{ row.knowledgeDomain || '—' }}</template></el-table-column>
        <el-table-column prop="subType" label="案例类型" min-width="110"><template #default="{ row }">{{ row.subType || '—' }}</template></el-table-column>
        <el-table-column prop="subQuestionCount" label="子问题" width="75" />
        <el-table-column prop="maxScore" label="满分" width="70" />
        <el-table-column label="来源 / 状态" width="130"><template #default="{ row }"><el-tag size="small" effect="plain">{{ sourceName(row.source) }}</el-tag><el-tag v-if="(row.source === 'real-exam' || row.source === 'ai') && !row.verified" size="small" type="warning" style="margin-left:4px">待核实</el-tag></template></el-table-column>
        <el-table-column label="操作" width="150" fixed="right"><template #default="{ row }"><el-button size="small" type="primary" @click="openEdit(row.id)">编辑</el-button><el-popconfirm title="确定删除这道案例题吗？历史作答快照会保留。" @confirm="remove(row.id)"><template #reference><el-button size="small" type="danger" plain>删除</el-button></template></el-popconfirm></template></el-table-column>
      </el-table>
      <el-pagination style="margin-top:16px;justify-content:flex-end" background layout="total, prev, pager, next" :total="total" :page-size="pageSize" :current-page="page" @current-change="changePage" />
    </div>

    <el-dialog v-model="dlg" :title="form.id ? '编辑案例题' : '新增案例题'" width="820px" top="4vh" :close-on-click-modal="false">
      <el-form label-width="100px">
        <el-form-item label="案例标题" required><el-input v-model="form.title" maxlength="200" show-word-limit /></el-form-item>
        <el-form-item label="案例背景" required><el-input v-model="form.background" type="textarea" :rows="6" maxlength="20000" /></el-form-item>
        <div class="form-grid">
          <el-form-item label="知识域"><el-input v-model="form.knowledgeDomain" /></el-form-item>
          <el-form-item label="案例类型"><el-input v-model="form.subType" /></el-form-item>
          <el-form-item label="限时（分钟）"><el-input-number v-model="form.totalTimeMinutes" :min="5" :max="180" /></el-form-item>
          <el-form-item label="难度"><el-rate v-model="form.difficulty" /></el-form-item>
        </div>
        <div class="between mb"><b>子问题与参考得分点</b><el-button size="small" @click="addSubQuestion">添加子问题</el-button></div>
        <div v-for="(sq, index) in form.subQuestions" :key="index" class="sub-question">
          <div class="between mb"><b>问题 {{ index + 1 }}</b><el-button type="danger" link :disabled="form.subQuestions.length === 1" @click="form.subQuestions.splice(index, 1)">移除</el-button></div>
          <el-form-item label="问题" required><el-input v-model="sq.question" type="textarea" :rows="2" maxlength="2000" /></el-form-item>
          <el-form-item label="满分"><el-input-number v-model="sq.maxScore" :min="1" :max="50" /></el-form-item>
          <el-form-item label="参考得分点"><el-input v-model="sq.referenceText" type="textarea" :rows="3" placeholder="每行一个得分点" /></el-form-item>
        </div>
      </el-form>
      <template #footer><el-button @click="dlg = false">取消</el-button><el-button type="primary" :loading="saving" @click="save">保存</el-button></template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';

const ARCHITECT_POST = '系统架构设计师';
const pageSize = 10;
interface CaseRow { id: number; title: string; knowledgeDomain: string; subType: string; subQuestionCount: number; maxScore: number; source: string; verified: boolean }
interface SubQuestionForm { question: string; maxScore: number; referenceText: string }
interface CaseForm { id: number; title: string; background: string; knowledgeDomain: string; subType: string; totalTimeMinutes: number; difficulty: number; subQuestions: SubQuestionForm[] }
const emptyForm = (): CaseForm => ({ id: 0, title: '', background: '', knowledgeDomain: '', subType: '', totalTimeMinutes: 60, difficulty: 3, subQuestions: [{ question: '', maxScore: 10, referenceText: '' }] });
const items = ref<CaseRow[]>([]);
const total = ref(0);
const page = ref(1);
const q = ref('');
const loading = ref(false);
const dlg = ref(false);
const saving = ref(false);
const form = reactive<CaseForm>(emptyForm());
const sourceName = (source: string) => ({ manual: '人工', import: '导入', ai: 'AI 生成', 'real-exam': '真题' }[source] || source);

async function load() {
  loading.value = true;
  try {
    const result = await api.get('/cases', { params: { page: page.value, pageSize, q: q.value || undefined, subject: ARCHITECT_POST } });
    items.value = result.items;
    total.value = result.total;
  } finally { loading.value = false; }
}
function search() { page.value = 1; load(); }
function changePage(value: number) { page.value = value; load(); }
function openCreate() { Object.assign(form, emptyForm()); dlg.value = true; }
async function openEdit(id: number) {
  const detail = await api.get(`/cases/${id}`, { params: { full: true } });
  Object.assign(form, emptyForm(), {
    ...detail,
    subQuestions: detail.subQuestions.map((sq: any) => ({ question: sq.question, maxScore: sq.maxScore, referenceText: (sq.referencePoints || []).join('\n') })),
  });
  dlg.value = true;
}
function addSubQuestion() { if (form.subQuestions.length < 10) form.subQuestions.push({ question: '', maxScore: 10, referenceText: '' }); }
async function save() {
  if (!form.title.trim() || !form.background.trim()) return ElMessage.warning('请填写案例标题和背景');
  if (form.subQuestions.some(sq => !sq.question.trim())) return ElMessage.warning('请填写所有子问题');
  saving.value = true;
  try {
    const payload = { ...form, subQuestions: form.subQuestions.map(sq => ({ question: sq.question, maxScore: sq.maxScore, referencePoints: sq.referenceText.split(/\r?\n/).map(s => s.trim()).filter(Boolean) })) };
    if (form.id) await api.patch(`/cases/${form.id}`, payload);
    else await api.post('/cases', { ...payload, source: 'manual' });
    dlg.value = false;
    ElMessage.success('案例题已保存');
    await load();
  } finally { saving.value = false; }
}
async function remove(id: number) { await api.delete(`/cases/${id}`); ElMessage.success('案例题已删除，历史快照未删除'); await load(); }
onMounted(load);
</script>

<style scoped>
.admin-title { margin: 8px 0 0; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; }
.sub-question { border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 12px 12px 0; margin-bottom: 14px; }
</style>
