<template>
  <div class="page">
    <div class="between mb">
      <div class="flex gap" style="align-items:center">
        <b>决策训练</b>
        <span class="text-muted">场景 → 先作答 → 参考决策与权衡 → 复盘遗漏</span>
      </div>
      <div class="flex gap">
        <el-button size="small" @click="openCreate">新建训练卡</el-button>
        <el-button size="small" type="primary" plain @click="load">刷新</el-button>
      </div>
    </div>

    <div class="card">
      <div class="between mb">
        <el-radio-group v-model="status" size="small" @change="load">
          <el-radio-button value="">全部（{{ stats.all }}）</el-radio-button>
          <el-radio-button value="draft">待确认（{{ stats.draft }}）</el-radio-button>
          <el-radio-button value="verified">可训练（{{ stats.verified }}）</el-radio-button>
        </el-radio-group>
        <div class="flex gap">
          <el-select v-model="domain" size="small" clearable placeholder="知识域" style="width:180px" @change="load">
            <el-option v-for="d in domains" :key="d" :label="d" :value="d" />
          </el-select>
          <el-button size="small" type="success" :disabled="!selectedDrafts.length" @click="verifySelected">
            确认所选 {{ selectedDrafts.length ? `(${selectedDrafts.length})` : '' }}
          </el-button>
        </div>
      </div>

      <el-table :data="items" @selection-change="onSelectionChange">
        <el-table-column type="selection" width="42" :selectable="(row: any) => row.isDraft" />
        <el-table-column label="标题" min-width="240">
          <template #default="{ row }">
            <el-link type="primary" @click="openCard(row)">{{ row.title }}</el-link>
          </template>
        </el-table-column>
        <el-table-column label="知识域" width="150">
          <template #default="{ row }">
            <el-tag size="small">{{ row.tags[0] || '未标注' }}</el-tag>
            <span v-if="row.tags[1]" class="text-muted" style="font-size:12px;margin-left:4px">{{ row.tags[1] }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="reference" label="参考来源" width="180" show-overflow-tooltip />
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag v-if="row.isDraft" type="warning" size="small">待确认</el-tag>
            <el-tag v-else type="success" size="small">可训练</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="已练" width="70">
          <template #default="{ row }">{{ row.attemptCount }} 次</template>
        </el-table-column>
        <el-table-column label="最近练习" width="150">
          <template #default="{ row }">{{ fmtTime(row.lastAttemptAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="230" fixed="right">
          <template #default="{ row }">
            <el-button size="small" type="primary" :disabled="row.isDraft" @click="openCard(row)">{{ row.attemptCount ? '再练' : '训练' }}</el-button>
            <el-button size="small" @click="openEdit(row)">编辑</el-button>
            <el-button size="small" type="danger" plain @click="removeCard(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="!items.length" class="text-muted" style="text-align:center;padding:30px">
        暂无训练卡。可先运行 <code>npm run generate-cards</code> 从项目 ADR 生成首批草稿，人工确认后开始训练。
      </div>
    </div>

    <!-- 训练/查看对话框 -->
    <el-dialog v-model="dlg.visible" :title="dlg.card?.title" width="880px" top="4vh">
      <template v-if="dlg.card">
        <div class="sec"><b>场景 / 问题</b><div class="pre">{{ dlg.card.scenario }}</div></div>
        <el-row :gutter="12">
          <el-col :span="12"><div class="sec"><b>关键约束</b><div class="pre">{{ dlg.card.constraints || '—' }}</div></div></el-col>
          <el-col :span="12"><div class="sec"><b>关键质量属性</b><div class="pre">{{ dlg.card.qualityAttributes || '—' }}</div></div></el-col>
        </el-row>
        <div v-if="dlg.card.relatedCaseId || dlg.card.relatedMaterial" class="sec">
          <b>关联</b>
          <div class="flex gap" style="flex-wrap:wrap">
            <el-link v-if="dlg.card.relatedCaseId" type="primary" @click="$router.push({ path: '/practice', query: { kind: 'case' } })">📋 案例题 #{{ dlg.card.relatedCaseId }}</el-link>
            <span v-if="dlg.card.relatedMaterial" class="text-muted">📄 {{ dlg.card.relatedMaterial }}</span>
          </div>
        </div>

        <!-- 阶段一：先作答（未揭示时） -->
        <template v-if="!dlg.revealed">
          <div class="sec"><b>候选方案</b><span class="text-muted" style="font-size:12px">（先给出你的决策与理由，提交后才展示参考结论）</span></div>
          <div v-for="(c, i) in dlg.card.candidates" :key="i"
            class="option-line" :class="{ sel: dlg.chosenIndex === i }" style="align-items:flex-start" @click="dlg.chosenIndex = i">
            <el-radio :model-value="dlg.chosenIndex" :value="i" style="margin-right:8px">
              <b>{{ String.fromCharCode(65 + i) }}. {{ c.name }}</b>
            </el-radio>
            <div v-if="c.description" class="text-muted" style="font-size:13px;padding:2px 0 0 26px">{{ c.description }}</div>
          </div>
          <div class="sec"><b>我的决策理由</b><span class="text-muted" style="font-size:12px">（必填：为什么选它、放弃了什么）</span></div>
          <el-input v-model="dlg.reasoning" type="textarea" :rows="3" placeholder="写下你的权衡：约束如何影响选择、质量属性优先级、候选方案的风险…" />
          <div class="flex gap mt" style="justify-content:flex-end">
            <el-button type="primary" :loading="dlg.submitting" :disabled="dlg.chosenIndex === null || !dlg.reasoning.trim()" @click="submitAttempt">提交作答</el-button>
          </div>
        </template>

        <!-- 阶段二：参考结论 + 复盘 -->
        <template v-else>
          <div class="sec">
            <b>参考结论</b>
            <div class="flex gap" style="flex-wrap:wrap">
              <el-tag :type="dlg.result ? (dlg.result.isConsistent ? 'success' : 'danger') : 'info'">
                {{ dlg.result ? (dlg.result.isConsistent ? `✓ 与参考一致（${dlg.result.chosenName}）` : `✗ 与参考不一致（你选 ${dlg.result.chosenName}）`) : dlg.card.isDraft ? '草稿核对（未训练）' : '已练模式' }}
              </el-tag>
              <el-tag type="success">参考决策：{{ dlg.card.decisionName }}</el-tag>
              <el-tag v-if="dlg.card.reference" type="info" size="small">来源：{{ dlg.card.reference }}</el-tag>
            </div>
          </div>
          <div class="answer-box">
            <div><b>理由 / 权衡：</b></div>
            <div class="pre">{{ dlg.card.tradeoffs }}</div>
            <div class="mt"><b>重新评估条件（何时该重新审视这个决策）：</b></div>
            <div class="pre">{{ dlg.card.reevaluation }}</div>
          </div>

          <!-- 本次作答的复盘表单 -->
          <div v-if="dlg.result && !dlg.result.reviewedAt" class="sec">
            <b>复盘本次作答</b>
            <div class="text-muted" style="font-size:12px;margin:4px 0">遗漏类型（可多选）</div>
            <el-checkbox-group v-model="dlg.missedTypes">
              <el-checkbox v-for="t in MISSED_TYPES" :key="t" :label="t" style="margin-right:12px">{{ t }}</el-checkbox>
            </el-checkbox-group>
            <el-input v-model="dlg.missedNotes" type="textarea" :rows="2" placeholder="补充：具体漏了什么、下次怎么想到（可选）" style="margin-top:6px" />
            <div class="mt"><el-button type="primary" :loading="dlg.reviewing" @click="submitReview">保存复盘</el-button></div>
          </div>

          <div class="sec">
            <div class="between">
              <b>作答历史（{{ dlg.card.attempts.length }} 次）</b>
              <el-button size="small" type="primary" plain @click="startNewAttempt">再练一次</el-button>
            </div>
            <el-table :data="dlg.card.attempts" size="small">
              <el-table-column prop="attemptNumber" label="#" width="46" />
              <el-table-column label="我的决策" width="140">
                <template #default="{ row }">
                  {{ row.chosenName }}
                  <el-tag v-if="row.chosenIndex === dlg.card.decisionIndex" type="success" size="small">一致</el-tag>
                  <el-tag v-else type="danger" size="small">不一致</el-tag>
                </template>
              </el-table-column>
              <el-table-column prop="reasoning" label="作答理由" min-width="200" show-overflow-tooltip />
              <el-table-column label="遗漏类型" min-width="160">
                <template #default="{ row }">
                  <template v-if="row.missedTypes.length">
                    <el-tag v-for="t in row.missedTypes" :key="t" size="small" type="warning" style="margin:1px">{{ t }}</el-tag>
                  </template>
                  <span v-else class="text-muted">{{ row.reviewedAt ? '无遗漏' : '未复盘' }}</span>
                </template>
              </el-table-column>
              <el-table-column label="时间" width="140">
                <template #default="{ row }">{{ fmtTime(row.createdAt) }}</template>
              </el-table-column>
            </el-table>
          </div>
        </template>
      </template>
    </el-dialog>

    <!-- 新建 / 编辑对话框 -->
    <el-dialog v-model="form.visible" :title="form.id ? '编辑训练卡' : '新建训练卡'" width="760px" top="4vh">
      <el-form label-width="96px">
        <el-form-item label="标题" required><el-input v-model="form.title" maxlength="100" /></el-form-item>
        <el-form-item label="场景/问题" required><el-input v-model="form.scenario" type="textarea" :rows="3" maxlength="2000" /></el-form-item>
        <el-row>
          <el-col :span="12"><el-form-item label="关键约束"><el-input v-model="form.constraints" type="textarea" :rows="2" maxlength="1000" /></el-form-item></el-col>
          <el-col :span="12"><el-form-item label="质量属性"><el-input v-model="form.qualityAttributes" type="textarea" :rows="2" maxlength="1000" /></el-form-item></el-col>
        </el-row>
        <el-form-item label="候选方案" required>
          <div v-for="(c, i) in form.candidates" :key="i" class="flex gap" style="width:100%;margin-bottom:6px">
            <el-input v-model="c.name" maxlength="50" placeholder="方案名" style="width:180px" />
            <el-input v-model="c.description" maxlength="500" placeholder="说明（可选）" />
            <el-button :disabled="form.candidates.length <= 2" @click="form.candidates.splice(i, 1)">删</el-button>
          </div>
          <el-button size="small" :disabled="form.candidates.length >= 6" @click="form.candidates.push({ name: '', description: '' })">+ 添加候选</el-button>
        </el-form-item>
        <el-form-item label="参考决策" required>
          <el-select v-model="form.decisionIndex" placeholder="最终选择的候选方案">
            <el-option v-for="(c, i) in form.candidates" :key="i" :label="`${String.fromCharCode(65 + i)}. ${c.name || '(未命名)'}`" :value="i" />
          </el-select>
        </el-form-item>
        <el-form-item label="理由/权衡" required><el-input v-model="form.tradeoffs" type="textarea" :rows="3" maxlength="2000" /></el-form-item>
        <el-form-item label="参考来源"><el-input v-model="form.reference" maxlength="200" placeholder="如 ADR-0001 / 教材章节 / 项目复盘" /></el-form-item>
        <el-form-item label="重评条件" required><el-input v-model="form.reevaluation" type="textarea" :rows="2" maxlength="2000" placeholder="出现什么证据/场景时应重新审视该决策" /></el-form-item>
        <el-form-item label="知识域标签" required>
          <el-input v-model="form.tagsStr" placeholder="逗号分隔，第一个为一级知识域，如：架构设计,微服务" />
        </el-form-item>
        <el-row>
          <el-col :span="12"><el-form-item label="关联案例ID"><el-input-number v-model="form.relatedCaseId" :min="1" style="width:140px" /></el-form-item></el-col>
          <el-col :span="12"><el-form-item label="论文素材"><el-input v-model="form.relatedMaterial" maxlength="200" placeholder="文本引用（论文模块属 TASK-013）" /></el-form-item></el-col>
        </el-row>
      </el-form>
      <template #footer>
        <el-button @click="form.visible = false">取消</el-button>
        <el-button type="primary" :loading="form.saving" @click="saveCard">保存（草稿，需人工确认后可训练）</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';

const MISSED_TYPES = ['知识不会', '约束遗漏', '质量属性遗漏', '候选方案考虑不全', '取舍理由不足', '重新评估条件未想到'];

const items = ref<any[]>([]);
const status = ref('');
const domain = ref('');
const selection = ref<any[]>([]);

const stats = computed(() => ({
  all: items.value.length,
  draft: items.value.filter(i => i.isDraft).length,
  verified: items.value.filter(i => !i.isDraft).length,
}));
const domains = computed(() => [...new Set(items.value.map(i => i.tags[0]).filter(Boolean))].sort());
const selectedDrafts = computed(() => selection.value.filter(i => i.isDraft));

const dlg = reactive({
  visible: false, card: null as any, revealed: false,
  chosenIndex: null as number | null, reasoning: '',
  submitting: false, reviewing: false,
  result: null as any, missedTypes: [] as string[], missedNotes: '',
});

const form = reactive({
  visible: false, saving: false, id: null as number | null,
  title: '', scenario: '', constraints: '', qualityAttributes: '',
  candidates: [{ name: '', description: '' }, { name: '', description: '' }],
  decisionIndex: 0, tradeoffs: '', reference: '', reevaluation: '',
  tagsStr: '', relatedCaseId: undefined as number | undefined, relatedMaterial: '',
});

const fmtTime = (t?: string | Date | null) => (t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '—');

async function load() {
  const r: any = await api.get('/cards', { params: { status: status.value || undefined, domain: domain.value || undefined } });
  items.value = r;
}

function onSelectionChange(rows: any[]) { selection.value = rows; }

async function verifySelected() {
  const ids = selectedDrafts.value.map(i => i.id);
  await ElMessageBox.confirm(
    `确认 ${ids.length} 张训练卡内容（含参考决策与理由）已人工核对？确认后进入正式训练内容。注意：确认时阅读的参考结论会影响该卡首次盲测效果。`,
    '人工确认训练卡', { confirmButtonText: '确认', cancelButtonText: '再看看' },
  );
  const r: any = await api.post('/cards/verify', { ids });
  ElMessage.success(`已确认 ${r.affected} 张`);
  load();
}

async function openCard(row: any) {
  const c: any = await api.get(`/cards/${row.id}`);
  dlg.card = c;
  dlg.revealed = !!c.revealed;
  dlg.chosenIndex = null;
  dlg.reasoning = '';
  dlg.result = null;
  dlg.missedTypes = [];
  dlg.missedNotes = '';
  dlg.visible = true;
}

async function submitAttempt() {
  dlg.submitting = true;
  try {
    const r: any = await api.post(`/cards/${dlg.card.id}/attempts`, { chosenIndex: dlg.chosenIndex, reasoning: dlg.reasoning.trim() });
    dlg.result = { ...r, reviewedAt: null };
    dlg.revealed = true;
    // 揭示字段与最新作答复制到本地
    dlg.card.decisionIndex = r.decisionIndex;
    dlg.card.decisionName = r.decisionName;
    dlg.card.tradeoffs = r.tradeoffs;
    dlg.card.reference = r.reference;
    dlg.card.reevaluation = r.reevaluation;
    dlg.card.attempts.unshift({
      id: r.attemptId, attemptNumber: r.attemptNumber, chosenIndex: r.chosenIndex, chosenName: r.chosenName,
      reasoning: dlg.reasoning.trim(), missedTypes: [], missedNotes: null, reviewedAt: null, createdAt: new Date().toISOString(),
    });
    dlg.missedTypes = [];
    dlg.missedNotes = '';
    load();
  } finally { dlg.submitting = false; }
}

function startNewAttempt() {
  dlg.chosenIndex = null;
  dlg.reasoning = '';
  dlg.result = null;
  dlg.revealed = false; // 回到先作答阶段（服务端仍保存每次作答）
}

async function submitReview() {
  dlg.reviewing = true;
  try {
    const r: any = await api.post(`/cards/${dlg.card.id}/attempts/${dlg.result.attemptId}/review`, {
      missedTypes: dlg.missedTypes, missedNotes: dlg.missedNotes || undefined,
    });
    const row = dlg.card.attempts.find((a: any) => a.id === dlg.result.attemptId);
    if (row) { row.missedTypes = dlg.missedTypes; row.missedNotes = dlg.missedNotes || null; row.reviewedAt = r.reviewedAt; }
    dlg.result.reviewedAt = r.reviewedAt;
    ElMessage.success('复盘已保存');
  } finally { dlg.reviewing = false; }
}

function openCreate() {
  Object.assign(form, {
    visible: true, id: null, title: '', scenario: '', constraints: '', qualityAttributes: '',
    candidates: [{ name: '', description: '' }, { name: '', description: '' }],
    decisionIndex: 0, tradeoffs: '', reference: '', reevaluation: '',
    tagsStr: '', relatedCaseId: undefined, relatedMaterial: '',
  });
}

async function openEdit(row: any) {
  const c: any = await api.get(`/cards/${row.id}`);
  Object.assign(form, {
    visible: true, id: c.id, title: c.title, scenario: c.scenario,
    constraints: c.constraints, qualityAttributes: c.qualityAttributes,
    candidates: c.candidates.map((x: any) => ({ name: x.name, description: x.description || '' })),
    decisionIndex: c.decisionIndex ?? 0, tradeoffs: c.tradeoffs || '', reference: c.reference || '',
    reevaluation: c.reevaluation || '', tagsStr: (c.tags || []).join(','),
    relatedCaseId: c.relatedCaseId || undefined, relatedMaterial: c.relatedMaterial || '',
  });
}

async function saveCard() {
  const tags = form.tagsStr.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  if (!form.title.trim() || !form.scenario.trim() || !form.tradeoffs.trim() || !form.reevaluation.trim()) {
    ElMessage.warning('标题、场景、理由/权衡、重评条件为必填'); return;
  }
  if (form.candidates.some(c => !c.name.trim())) { ElMessage.warning('候选方案名不能为空'); return; }
  if (!tags.length) { ElMessage.warning('请填写知识域标签（第一个为一级知识域）'); return; }
  form.saving = true;
  try {
    const body = {
      title: form.title.trim(), scenario: form.scenario, constraints: form.constraints, qualityAttributes: form.qualityAttributes,
      candidates: form.candidates, decisionIndex: form.decisionIndex, tradeoffs: form.tradeoffs,
      reference: form.reference, reevaluation: form.reevaluation, tags,
      relatedCaseId: form.relatedCaseId || undefined, relatedMaterial: form.relatedMaterial || undefined,
    };
    if (form.id) await api.patch(`/cards/${form.id}`, body);
    else await api.post('/cards', body);
    ElMessage.success('已保存为草稿，人工确认后可训练');
    form.visible = false;
    load();
  } finally { form.saving = false; }
}

async function removeCard(row: any) {
  await ElMessageBox.confirm(`删除训练卡「${row.title}」？其 ${row.attemptCount} 次作答记录将一并删除。`, '删除确认', { type: 'warning' });
  await api.delete(`/cards/${row.id}`);
  ElMessage.success('已删除');
  load();
}

onMounted(load);
</script>

<style scoped>
.sec { margin-bottom: 12px; }
.pre { white-space: pre-wrap; font-size: 14px; line-height: 1.7; margin-top: 4px; }
.answer-box { background: #f0f9eb; border: 1px solid #b3e19d; border-radius: 8px; padding: 10px 14px; font-size: 14px; }
</style>
