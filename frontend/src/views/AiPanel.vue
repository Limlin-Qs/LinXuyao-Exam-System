<template>
  <div class="page">
    <!-- AI 状态（只读，#12 配置收敛：唯一配置源 backend/.env） -->
    <div class="card mb">
      <div class="between mb">
        <b>🤖 AI 服务状态</b>
        <el-button size="small" :loading="testing" @click="testConn">连通性测试</el-button>
      </div>
      <template v-if="store.isAdmin">
        <el-descriptions :column="3" border size="small">
          <el-descriptions-item label="配置来源"><el-tag size="small" type="info">backend/.env</el-tag></el-descriptions-item>
          <el-descriptions-item label="当前模型">{{ cfg.model || '—' }}</el-descriptions-item>
          <el-descriptions-item label="服务地址">{{ cfg.baseUrl || '—' }}</el-descriptions-item>
          <el-descriptions-item label="密钥">
            <el-tag v-if="cfg.apiKeySet" size="small" type="success">已配置 {{ cfg.apiKeyTail }}</el-tag>
            <el-tag v-else size="small" type="danger">未配置</el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="最近一次错误" :span="2">
            <span v-if="cfg.lastError" class="text-muted">{{ cfg.lastError.at.replace('T', ' ').slice(0, 19) }} · {{ cfg.lastError.message }}</span>
            <span v-else class="text-muted">—（暂无错误记录，重启后清空）</span>
          </el-descriptions-item>
        </el-descriptions>
        <div class="text-muted" style="font-size:12px;margin-top:8px">
          修改配置：编辑 backend/.env 的 AI_API_KEY / AI_MODEL / AI_BASE_URL 后重启后端，页面上不再提供编辑入口。
        </div>
        <el-alert v-if="testResult" :type="testResult.ok ? 'success' : 'error'" :closable="false" style="margin-top:10px"
          :title="testResult.ok ? `连通正常 · ${testResult.latencyMs}ms · ${testResult.model} @ ${testResult.baseUrl}（key ${testResult.apiKeyTail}）` : `连通失败：${testResult.error}`" />
      </template>
      <div v-else class="text-muted">AI 配置仅管理员可见；如需调整请联系管理员修改 backend/.env。</div>
    </div>

    <el-row :gutter="14">
      <!-- AI 出题 -->
      <el-col :span="12">
        <div class="card mb">
          <b>✨ AI 智能出题</b>
          <div class="text-muted mb">围绕主题自动生成带解析的题目，直接加入题库</div>
          <el-form label-width="70px">
            <el-form-item label="题库">
              <el-select v-model="gen.bankId" style="width:100%"><el-option v-for="b in banks" :key="b.id" :label="b.name" :value="b.id" /></el-select>
            </el-form-item>
            <el-form-item label="主题"><el-input v-model="gen.topic" placeholder="如：TCP三次握手 / 数据库范式" /></el-form-item>
            <el-form-item label="题型">
              <el-checkbox-group v-model="gen.types"><el-checkbox value="single">单选</el-checkbox><el-checkbox value="multiple">多选</el-checkbox><el-checkbox value="judge">判断</el-checkbox></el-checkbox-group>
            </el-form-item>
            <el-form-item label="数量"><el-input-number v-model="gen.count" :min="1" :max="10" /></el-form-item>
          </el-form>
          <el-button type="primary" :loading="genLoading" @click="generate">生成题目</el-button>
        </div>
      </el-col>

      <!-- 押题分析 -->
      <el-col :span="12">
        <div class="card mb">
          <b>🎯 AI 预测押题</b>
          <div class="text-muted mb">基于作答热度 + 知识点频次统计，生成押题分析；远期接入模型预测</div>
          <el-form label-width="70px">
            <el-form-item label="题库">
              <el-select v-model="pred.bankId" style="width:100%"><el-option v-for="b in banks" :key="b.id" :label="b.name" :value="b.id" /></el-select>
            </el-form-item>
            <el-form-item label="选项">
              <el-checkbox v-model="pred.withAi">AI 深度解读</el-checkbox>
              <el-checkbox v-model="pred.withExam">自动生成押题卷</el-checkbox>
            </el-form-item>
          </el-form>
          <el-button type="warning" :loading="predLoading" @click="predict">开始押题分析</el-button>
        </div>
      </el-col>
    </el-row>

    <!-- 押题结果 -->
    <div v-if="predResult" class="card mb">
      <div class="between mb">
        <b>📊 押题分析结果（生成于 {{ predResult.generatedAt }}）</b>
        <el-button v-if="predResult.exam" type="warning" @click="$router.push('/exams')">去考押题卷（{{ predResult.exam.name }}）</el-button>
      </div>
      <el-tabs>
        <el-tab-pane label="高频热点题目">
          <el-table :data="predResult.hotQuestions" size="small">
            <el-table-column type="index" width="50" />
            <el-table-column prop="content" label="题目" min-width="300" />
            <el-table-column label="热度" width="120">
              <template #default="{ row }"><el-progress :percentage="row.heatScore" :stroke-width="10" /></template>
            </el-table-column>
            <el-table-column prop="totalAttempts" label="作答次数" width="90" />
            <el-table-column label="正确率" width="90">
              <template #default="{ row }">{{ row.correctRate }}%</template>
            </el-table-column>
          </el-table>
        </el-tab-pane>
        <el-tab-pane label="知识点热度">
          <div v-for="t in predResult.tagHeat" :key="t.tag" class="flex gap mb" style="justify-content:space-between">
            <el-tag>{{ t.tag }}</el-tag>
            <div style="flex:1;margin:0 12px"><el-progress :percentage="Math.min(100, t.heat)" :stroke-width="8" /></div>
            <span class="text-muted">{{ t.count }} 题</span>
          </div>
        </el-tab-pane>
        <el-tab-pane label="AI 解读" v-if="predResult.aiAnalysis">
          <div class="q-content">{{ predResult.aiAnalysis }}</div>
        </el-tab-pane>
      </el-tabs>
    </div>

    <!-- 出题结果 -->
    <div v-if="genResult" class="card">
      <div class="between mb"><b>✅ 生成完成</b><el-button size="small" @click="genResult = null">关闭</el-button></div>
      <el-table :data="genResult.items" size="small">
        <el-table-column label="题型" width="80"><template #default="{ row }">{{ typeName(row.type) }}</template></el-table-column>
        <el-table-column prop="content" label="题目" min-width="300" />
        <el-table-column label="答案" width="140"><template #default="{ row }">{{ row.answer }}</template></el-table-column>
        <el-table-column label="标签" min-width="120">
          <template #default="{ row }"><el-tag v-for="t in JSON.parse(row.tags || '[]')" :key="t" size="small" style="margin-right:4px">{{ t }}</el-tag></template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';
import { useUserStore } from '../store';

const store = useUserStore();
const banks = ref<any[]>([]);
// #12 配置收敛：只读状态（模型/地址/密钥尾号/最近错误），编辑能力已删除
const cfg = reactive<any>({ model: '', baseUrl: '', apiKeySet: false, apiKeyTail: '', lastError: null });
const testing = ref(false);
const testResult = ref<any>(null);
const gen = reactive<any>({ bankId: null, topic: '', count: 3, types: ['single', 'judge'] });
const pred = reactive<any>({ bankId: null, withAi: true, withExam: false });
const genLoading = ref(false);
const predLoading = ref(false);
const genResult = ref<any>(null);
const predResult = ref<any>(null);

const typeName = (t: string) => ({ single: '单选', multiple: '多选', judge: '判断', fill: '填空', essay: '简答' }[t] || t);

async function loadCfg() {
  try {
    const c = await api.get('/ai/config');
    Object.assign(cfg, { model: c.model, baseUrl: c.baseUrl, apiKeySet: c.apiKeySet, apiKeyTail: c.apiKeyTail, lastError: c.lastError });
  } catch { /* 非管理员无权查看：状态块展示提示 */ }
}
async function testConn() {
  testing.value = true;
  testResult.value = null;
  try {
    testResult.value = await api.post('/ai/test');
    if (testResult.value.ok) loadCfg(); // 成功后刷新最近错误
  } catch (e: any) {
    testResult.value = { ok: false, error: e?.response?.data?.message || e?.message || '请求失败' };
  } finally { testing.value = false; }
}
async function generate() {
  if (!gen.bankId) return ElMessage.warning('请选择题库');
  genLoading.value = true;
  try {
    const r = await api.post('/ai/generate', { bankId: gen.bankId, topic: gen.topic, count: gen.count, types: gen.types });
    genResult.value = r;
    ElMessage.success(`成功生成 ${r.created} 道题`);
  } finally { genLoading.value = false; }
}
async function predict() {
  if (!pred.bankId) return ElMessage.warning('请选择题库');
  predLoading.value = true;
  try {
    predResult.value = await api.post('/ai/predict', { bankId: pred.bankId, withAi: pred.withAi, withExam: pred.withExam });
    ElMessage.success('押题分析完成');
  } finally { predLoading.value = false; }
}
onMounted(async () => { banks.value = await api.get('/banks'); loadCfg(); });
</script>
