<template>
  <div class="page">
    <!-- AI 配置 -->
    <div class="card mb">
      <div class="between mb">
        <b>🤖 AI 服务配置（OpenAI 兼容协议，支持 DeepSeek / OpenAI / Ollama / 自定义）</b>
      </div>
      <el-form inline label-width="90px">
        <el-form-item label="服务商">
          <el-select v-model="cfg.provider" style="width:150px" @change="onProvider">
            <el-option label="DeepSeek" value="deepseek" />
            <el-option label="OpenAI" value="openai" />
            <el-option label="Ollama(本地)" value="ollama" />
            <el-option label="自定义" value="custom" />
          </el-select>
        </el-form-item>
        <el-form-item label="Base URL"><el-input v-model="cfg.baseUrl" style="width:300px" placeholder="https://api.deepseek.com" /></el-form-item>
        <el-form-item label="模型"><el-input v-model="cfg.model" style="width:160px" placeholder="deepseek-chat" /></el-form-item>
        <el-form-item label="API Key">
          <el-input v-model="cfg.apiKey" type="password" show-password style="width:260px"
            :disabled="keySource === 'env'"
            :placeholder="keySource === 'env' ? '已配置（来自.env文件）' : apiKeySet ? '已保存，留空保持不变' : '填写 API Key'" />
          <el-tag v-if="keySource === 'env'" type="success" size="small" style="margin-left:8px">✅ .env</el-tag>
          <el-tag v-else-if="apiKeySet" type="success" size="small" style="margin-left:8px">✅ 已配置</el-tag>
          <el-tag v-else type="danger" size="small" style="margin-left:8px">❌ 未配置</el-tag>
        </el-form-item>
        <el-button type="primary" @click="saveCfg">保存配置</el-button>
      </el-form>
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

const banks = ref<any[]>([]);
const cfg = reactive<any>({ provider: 'deepseek', baseUrl: '', model: '', apiKey: '' });
const apiKeySet = ref(false);
const keySource = ref<'env' | 'database' | 'none'>('none');
const gen = reactive<any>({ bankId: null, topic: '', count: 3, types: ['single', 'judge'] });
const pred = reactive<any>({ bankId: null, withAi: true, withExam: false });
const genLoading = ref(false);
const predLoading = ref(false);
const genResult = ref<any>(null);
const predResult = ref<any>(null);

const typeName = (t: string) => ({ single: '单选', multiple: '多选', judge: '判断', fill: '填空', essay: '简答' }[t] || t);
const PRESETS: any = { deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' }, openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' }, ollama: { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b' } };

function onProvider(p: string) {
  if (PRESETS[p]) { cfg.baseUrl = PRESETS[p].baseUrl; cfg.model = PRESETS[p].model; }
}

async function loadCfg() {
  const c = await api.get('/ai/config');
  Object.assign(cfg, { provider: c.provider, baseUrl: c.baseUrl, model: c.model, apiKey: '' });
  apiKeySet.value = c.apiKeySet;
  keySource.value = c.keySource || 'none';
}
async function saveCfg() {
  const body: any = { provider: cfg.provider, baseUrl: cfg.baseUrl, model: cfg.model };
  if (cfg.apiKey) body.apiKey = cfg.apiKey;
  await api.put('/ai/config', body);
  apiKeySet.value = true;
  cfg.apiKey = '';
  ElMessage.success('AI 配置已保存');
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
