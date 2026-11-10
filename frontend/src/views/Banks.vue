<template>
  <div class="page">
    <div class="between mb">
      <div class="flex gap">
        <el-input v-model="q" placeholder="搜索题库名称/科目" clearable style="width:260px" @keyup.enter="load" />
        <el-button type="primary" plain @click="load">搜索</el-button>
        <el-select v-model="subjectFilter" clearable placeholder="按科目筛选" style="width:180px">
          <el-option v-for="s in subjectOptions" :key="s" :label="s" :value="s" />
        </el-select>
      </div>
      <el-button type="primary" @click="openDialog()"><el-icon><Plus /></el-icon> 新建题库</el-button>
    </div>

    <template v-for="g in groups" :key="g.subject">
      <div class="bank-group-head">
        <b>{{ g.subject }}</b>
        <span class="bank-group-meta">{{ g.count }} 库 · {{ g.totalQuestions }} 题</span>
      </div>
      <el-row :gutter="14">
        <el-col v-for="b in g.items" :key="b.id" :span="8" style="margin-bottom:14px">
          <div class="card bank-card">
            <div class="between">
              <b style="font-size:15px">{{ b.name }}</b>
              <el-tag size="small" :type="b.visibility === 'shared' ? 'success' : 'info'">{{ b.visibility === 'shared' ? '共享' : '私有' }}</el-tag>
            </div>
            <div class="text-muted mt" style="min-height:38px">{{ b.subject }} · {{ b.description || '暂无简介' }}</div>
            <div class="mt">
              <span v-for="t in b.tags" :key="t" class="tag-tip">{{ t }}</span>
            </div>
            <div class="flex gap mt">
              <el-tag type="primary" effect="plain">{{ b.questionCount }} 题</el-tag>
              <el-tag type="warning" effect="plain" v-if="b.stats?.heatSum > 0">热度 {{ b.stats.heatSum }}</el-tag>
              <el-tag type="success" effect="plain" v-if="b.exchangePoints > 0">兑换价 {{ b.exchangePoints }} 分</el-tag>
            </div>
            <div class="flex gap mt" style="justify-content:flex-end">
              <el-button size="small" type="primary" @click="$router.push(`/banks/${b.id}/questions`)">题目管理</el-button>
              <el-button size="small" @click="openDialog(b)">编辑</el-button>
              <el-popconfirm title="删除题库将同时删除其所有题目，确定？" @confirm="del(b)">
                <template #reference><el-button size="small" type="danger" plain>删除</el-button></template>
              </el-popconfirm>
            </div>
          </div>
        </el-col>
        <el-col v-if="g.subject === ARCHITECT_POST && showCaseBank" key="case-special" :span="8" style="margin-bottom:14px">
          <div class="card bank-card special-card">
            <div class="between"><b style="font-size:15px">案例分析</b><el-tag size="small" type="warning">专项题库</el-tag></div>
            <div class="text-muted mt" style="min-height:38px">系统架构设计师 · 案例背景、子问题与参考得分点</div>
            <div class="flex gap mt"><el-tag type="warning" effect="plain">{{ specialSummary.caseCount }} 道案例题</el-tag><el-tag effect="plain">独立快照历史</el-tag></div>
            <div class="flex gap mt" style="justify-content:flex-end"><el-button size="small" type="primary" @click="$router.push('/banks/case-questions')">内容管理</el-button></div>
          </div>
        </el-col>
        <el-col v-if="g.subject === ARCHITECT_POST && showEssayBank" key="essay-special" :span="8" style="margin-bottom:14px">
          <div class="card bank-card special-card">
            <div class="between"><b style="font-size:15px">论文</b><el-tag size="small" type="warning">专项题库</el-tag></div>
            <div class="text-muted mt" style="min-height:38px">系统架构设计师 · 论题、写作要求与参考提纲</div>
            <div class="flex gap mt"><el-tag type="warning" effect="plain">{{ specialSummary.essayCount }} 个论题</el-tag><el-tag effect="plain">独立版本历史</el-tag></div>
            <div class="flex gap mt" style="justify-content:flex-end"><el-button size="small" type="primary" @click="$router.push('/banks/essay-questions')">内容管理</el-button></div>
          </div>
        </el-col>
      </el-row>
    </template>
    <EmptyState v-if="!groups.length && !q" description="暂无题库" action-text="新建题库" @action="openDialog()" />
    <EmptyState v-else-if="!groups.length" description="没有匹配的结果，换个关键词试试" />

    <el-dialog v-model="dlg" :title="form.id ? '编辑题库' : '新建题库'" width="460px">
      <el-form label-width="80px">
        <el-form-item label="题库名称"><el-input v-model="form.name" /></el-form-item>
        <el-form-item label="科目">
          <el-select v-model="form.subject" filterable allow-create default-first-option placeholder="选择已有科目或输入新科目" style="width:100%">
            <el-option v-for="s in subjectOptions" :key="s" :label="s" :value="s" />
          </el-select>
        </el-form-item>
        <el-form-item label="简介"><el-input v-model="form.description" type="textarea" :rows="2" /></el-form-item>
        <el-form-item label="标签"><el-select v-model="form.tags" multiple filterable allow-create default-first-option placeholder="回车添加标签" style="width:100%"><el-option v-for="t in form.tags" :key="t" :value="t" /></el-select></el-form-item>
        <el-form-item label="可见性">
          <el-radio-group v-model="form.visibility">
            <el-radio value="private">私有</el-radio><el-radio value="shared">共享</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="兑换定价">
          <el-input-number v-model="form.exchangePoints" :min="0" :max="100000" />
          <div class="text-muted" style="font-size:12px;line-height:1.6">
            积分兑换价：其他用户消耗对应积分可解锁本题库（0 = 不开放兑换）。
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dlg = false">取消</el-button>
        <el-button type="primary" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';
import EmptyState from '../components/EmptyState.vue';
import { useUserStore } from '../store';

const ARCHITECT_POST = '系统架构设计师';
const store = useUserStore();
const list = ref<any[]>([]);
const q = ref('');
const dlg = ref(false);
const form = reactive<any>({ id: 0, name: '', subject: '', description: '', tags: [], visibility: 'private', exchangePoints: 0 });
const subjectFilter = ref('');
const specialSummary = reactive({ caseCount: 0, essayCount: 0 });
const matchesSpecial = (name: string) => !q.value.trim() || `${ARCHITECT_POST}${name}`.includes(q.value.trim());
const showCaseBank = computed(() => store.isAdmin && (!subjectFilter.value || subjectFilter.value === ARCHITECT_POST) && matchesSpecial('案例分析'));
const showEssayBank = computed(() => store.isAdmin && (!subjectFilter.value || subjectFilter.value === ARCHITECT_POST) && matchesSpecial('论文'));

// 科目选项：普通题库去重；管理员始终可按系统架构设计师筛选专项题库
const subjectOptions = computed(() => [...new Set([
  ...list.value.map(b => (b.subject || '').trim()).filter(Boolean),
  ...(store.isAdmin ? [ARCHITECT_POST] : []),
])]);

// 按科目分组：组间按组内最新 updatedAt 倒序（最活跃在前），组内沿用接口的 updatedAt 倒序；空科目归「未分类」恒排最后
const groups = computed(() => {
  const map = new Map<string, any[]>();
  for (const b of list.value) {
    const key = (b.subject || '').trim() || '未分类';
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(b);
  }
  const gs = [...map.entries()].map(([subject, items]) => ({
    subject,
    items,
    count: items.length,
    totalQuestions: items.reduce((s, b) => s + (Number(b.questionCount) || 0), 0),
    latest: Math.max(...items.map(b => new Date(b.updatedAt || 0).getTime() || 0)),
  }));
  let architect = gs.find(g => g.subject === ARCHITECT_POST);
  if (!architect && (showCaseBank.value || showEssayBank.value)) {
    architect = { subject: ARCHITECT_POST, items: [], count: 0, totalQuestions: 0, latest: 0 };
    gs.push(architect);
  }
  if (architect) {
    architect.count += Number(showCaseBank.value) + Number(showEssayBank.value);
    architect.totalQuestions += (showCaseBank.value ? specialSummary.caseCount : 0) + (showEssayBank.value ? specialSummary.essayCount : 0);
  }
  gs.sort((a, b) => {
    if (a.subject === '未分类') return 1;
    if (b.subject === '未分类') return -1;
    return b.latest - a.latest;
  });
  return subjectFilter.value ? gs.filter(g => g.subject === subjectFilter.value) : gs;
});

async function load() {
  list.value = await api.get('/banks', { params: { q: q.value || undefined } });
}
async function loadSpecialSummary() {
  const [cases, essays] = await Promise.all([api.get('/cases/summary'), api.get('/essays/summary')]);
  specialSummary.caseCount = cases.questionCount;
  specialSummary.essayCount = essays.questionCount;
}
function openDialog(b?: any) {
  Object.assign(form, b
    ? { id: b.id, name: b.name, subject: b.subject, description: b.description, tags: b.tags || [], visibility: b.visibility, exchangePoints: b.exchangePoints || 0 }
    : { id: 0, name: '', subject: '', description: '', tags: [], visibility: 'private', exchangePoints: 0 });
  dlg.value = true;
}
async function save() {
  if (!form.name) return ElMessage.warning('请输入题库名称');
  if (form.id) await api.patch(`/banks/${form.id}`, form);
  else await api.post('/banks', form);
  dlg.value = false;
  ElMessage.success('已保存');
  load();
}
async function del(b: any) {
  await api.delete(`/banks/${b.id}`);
  ElMessage.success('已删除');
  load();
}
onMounted(() => {
  load();
  if (store.isAdmin) loadSpecialSummary();
});
</script>

<style scoped>
.bank-group-head { display: flex; align-items: baseline; gap: 10px; margin: 6px 0 14px; padding-bottom: 8px; border-bottom: 1px solid var(--el-border-color-lighter); }
.bank-group-head b { font-size: 15px; }
.bank-group-meta { font-size: 12px; color: var(--el-text-color-secondary); }
.special-card { border-style: dashed; background: var(--el-color-warning-light-9); }
</style>
