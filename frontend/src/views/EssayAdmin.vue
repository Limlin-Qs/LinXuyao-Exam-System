<template>
  <div class="page">
    <div class="between mb">
      <div><el-button link @click="$router.push('/banks')">← 返回题库管理</el-button><h3 class="admin-title">系统架构设计师 · 论文</h3></div>
      <el-button type="primary" @click="openCreate">新增论文题</el-button>
    </div>
    <div class="card">
      <div class="between mb"><el-input v-model="q" clearable placeholder="搜索论题、套题或年份" style="max-width:320px" @keyup.enter="search" /><span class="text-muted">共 {{ total }} 套题；删除论题不会删除历史作答快照</span></div>
      <el-table :data="topics" v-loading="loading" empty-text="暂无论文题">
        <el-table-column prop="setLabel" label="套题" width="125"><template #default="{ row }">{{ row.setLabel }}</template></el-table-column>
        <el-table-column prop="title" label="论题" min-width="260" show-overflow-tooltip />
        <el-table-column prop="orderIndex" label="顺序" width="65" />
        <el-table-column prop="maxScore" label="满分" width="65" />
        <el-table-column prop="totalTimeMinutes" label="限时" width="80"><template #default="{ row }">{{ row.totalTimeMinutes }} 分钟</template></el-table-column>
        <el-table-column label="来源 / 状态" width="130"><template #default="{ row }"><el-tag size="small" effect="plain">{{ sourceName(row.source) }}</el-tag><el-tag v-if="(row.source === 'real-exam' || row.source === 'ai') && !row.verified" size="small" type="warning" style="margin-left:4px">待核实</el-tag></template></el-table-column>
        <el-table-column label="操作" width="150" fixed="right"><template #default="{ row }"><el-button size="small" type="primary" @click="openEdit(row.id)">编辑</el-button><el-popconfirm title="确定删除这个论题吗？历史作答快照会保留。" @confirm="remove(row.id)"><template #reference><el-button size="small" type="danger" plain>删除</el-button></template></el-popconfirm></template></el-table-column>
      </el-table>
      <el-pagination style="margin-top:16px;justify-content:flex-end" background layout="total, prev, pager, next" :total="total" :page-size="pageSize" :current-page="page" @current-change="changePage" />
    </div>

    <el-dialog v-model="dlg" :title="form.id ? '编辑论文题' : '新增论文题'" width="820px" top="4vh" :close-on-click-modal="false">
      <el-form label-width="100px">
        <el-form-item label="论题标题" required><el-input v-model="form.title" maxlength="200" show-word-limit /></el-form-item>
        <div class="form-grid">
          <el-form-item label="套题标识"><el-input v-model="form.setKey" placeholder="如 2026-h1" /></el-form-item>
          <el-form-item label="年份"><el-input v-model="form.year" placeholder="如 2026" /></el-form-item>
          <el-form-item label="场次"><el-select v-model="form.session" clearable style="width:100%"><el-option label="上半年" value="h1" /><el-option label="下半年" value="h2" /></el-select></el-form-item>
          <el-form-item label="套内顺序"><el-input-number v-model="form.orderIndex" :min="0" :max="50" /></el-form-item>
          <el-form-item label="满分"><el-input-number v-model="form.maxScore" :min="1" :max="200" /></el-form-item>
          <el-form-item label="限时（分钟）"><el-input-number v-model="form.totalTimeMinutes" :min="10" :max="240" /></el-form-item>
          <el-form-item label="难度"><el-rate v-model="form.difficulty" /></el-form-item>
        </div>
        <el-form-item label="背景说明"><el-input v-model="form.background" type="textarea" :rows="4" maxlength="8000" /></el-form-item>
        <div class="between mb"><b>写作要求</b><el-button size="small" @click="form.requirements.push('')">添加要求</el-button></div>
        <div v-for="(_, index) in form.requirements" :key="index" class="requirement-row"><el-input v-model="form.requirements[index]" type="textarea" :rows="2" :placeholder="`写作要求 ${index + 1}`" /><el-button type="danger" link :disabled="form.requirements.length === 1" @click="form.requirements.splice(index, 1)">移除</el-button></div>
        <div class="between mb"><b>参考提纲（管理员可见）</b><el-button size="small" @click="form.outline.push({ label: '', content: '' })">添加提纲</el-button></div>
        <div v-for="(item, index) in form.outline" :key="index" class="outline-item"><div class="between mb"><el-input v-model="item.label" placeholder="提纲名称" style="max-width:300px" /><el-button type="danger" link @click="form.outline.splice(index, 1)">移除</el-button></div><el-input v-model="item.content" type="textarea" :rows="3" placeholder="参考提纲内容" /></div>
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
interface TopicRow { id: number; title: string; orderIndex: number; maxScore: number; totalTimeMinutes: number; source: string; verified: boolean; setLabel: string }
interface OutlineForm { label: string; content: string }
interface EssayForm { id: number; title: string; setKey: string; year: string; session: string; orderIndex: number; background: string; requirements: string[]; outline: OutlineForm[]; maxScore: number; totalTimeMinutes: number; difficulty: number }
const emptyForm = (): EssayForm => ({ id: 0, title: '', setKey: '', year: '', session: '', orderIndex: 1, background: '', requirements: [''], outline: [], maxScore: 75, totalTimeMinutes: 120, difficulty: 3 });
const topics = ref<TopicRow[]>([]);
const total = ref(0);
const page = ref(1);
const q = ref('');
const loading = ref(false);
const dlg = ref(false);
const saving = ref(false);
const form = reactive<EssayForm>(emptyForm());
const sourceName = (source: string) => ({ manual: '人工', import: '导入', ai: 'AI 生成', 'real-exam': '真题' }[source] || source);

async function load() {
  loading.value = true;
  try {
    const result = await api.get('/essays/sets', { params: { page: page.value, pageSize, q: q.value || undefined, subject: ARCHITECT_POST } });
    topics.value = result.items.flatMap((set: any) => set.topics.map((topic: any) => ({ ...topic, setLabel: set.label })));
    total.value = result.total;
  } finally { loading.value = false; }
}
function search() { page.value = 1; load(); }
function changePage(value: number) { page.value = value; load(); }
function openCreate() { Object.assign(form, emptyForm()); dlg.value = true; }
async function openEdit(id: number) { const detail = await api.get(`/essays/${id}`, { params: { full: true } }); Object.assign(form, emptyForm(), detail); dlg.value = true; }
async function save() {
  if (!form.title.trim()) return ElMessage.warning('请填写论题标题');
  if (!form.requirements.some(item => item.trim())) return ElMessage.warning('至少需要一条写作要求');
  saving.value = true;
  try {
    const payload = { ...form, subject: ARCHITECT_POST, requirements: form.requirements.map(item => item.trim()).filter(Boolean) };
    if (form.id) await api.patch(`/essays/${form.id}`, payload);
    else await api.post('/essays', { ...payload, source: 'manual' });
    dlg.value = false;
    ElMessage.success('论文题已保存');
    await load();
  } finally { saving.value = false; }
}
async function remove(id: number) { await api.delete(`/essays/${id}`); ElMessage.success('论题已删除，历史快照未删除'); await load(); }
onMounted(load);
</script>

<style scoped>
.admin-title { margin: 8px 0 0; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; }
.requirement-row { display: flex; gap: 10px; align-items: flex-start; margin-bottom: 10px; }
.requirement-row .el-button { margin-top: 6px; }
.outline-item { border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 12px; margin-bottom: 12px; }
</style>
