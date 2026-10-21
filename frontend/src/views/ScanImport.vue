<template>
  <div class="page" style="max-width:1080px;margin:0 auto">
    <div class="between mb">
      <div class="flex gap">
        <el-button @click="$router.back()"><el-icon><Back /></el-icon> 返回</el-button>
        <b>扫描入库 · {{ bankName }}</b>
        <el-tag v-if="stage === 'preview'" type="warning" effect="plain">预览校对中</el-tag>
        <el-tag v-else-if="stage === 'done'" type="success" effect="plain">已入库</el-tag>
      </div>
      <el-button v-if="stage === 'done'" type="primary" @click="$router.push(`/banks/${bankId}/questions`)">去题目管理</el-button>
    </div>

    <!-- O-005① 顶部预期提示（降级定位）：与下方上传区限制文案去重合并，草稿/校对说明仅在此出现 -->
    <el-alert type="info" :closable="false" class="mb"
      title="扫描入库适用于清晰彩色扫描件/图片的辅助录入；识别能力有限，识别结果仅作草稿，逐条校对后确认入库。" />

    <!-- 步骤1：识别入口 -->
    <div v-if="stage === 'input' || stage === 'recognizing'" class="card mb">
      <el-steps :active="1" simple style="margin-bottom:16px">
        <el-step title="上传/识别" /><el-step title="人工预览校对" /><el-step title="确认入库" />
      </el-steps>

      <el-radio-group v-model="channel" style="margin-bottom:14px">
        <el-radio value="file">上传扫描件（PDF / 图片）</el-radio>
        <el-radio value="paste">粘贴识别文本（OCR 兜底通道）</el-radio>
      </el-radio-group>

      <template v-if="channel === 'file'">
        <el-upload drag :auto-upload="false" :show-file-list="true" :limit="1" accept=".pdf,image/*"
          :on-change="onFileChange" :on-remove="() => (file = null)">
          <div style="padding:20px 0">
            <div style="font-size:26px">📄</div>
            <div>将扫描版 PDF / 图片拖到此处，或点击选择</div>
            <div class="text-muted" style="font-size:12px;margin-top:6px">
              识别在浏览器本地完成（tesseract.js 中英文），不上传原始扫描件；红笔圈题号自动识别为错题标记
            </div>
          </div>
        </el-upload>
        <div class="text-muted" style="font-size:12px;margin-top:8px">
          支持 PDF / 图片（扫描件）；建议单文件 ≤50MB，超大卷请拆分后分次上传；灰度/黑白扫描件识别质量差，建议彩色扫描。
        </div>
        <el-alert v-if="file" type="info" :closable="false" style="margin-top:10px"
          :title="`待识别：${file.name}（${(file.size / 1024 / 1024).toFixed(1)} MB）`" />
        <div class="mt">
          <el-button type="primary" size="large" :loading="stage === 'recognizing'" :disabled="!file" @click="startOcr">
            {{ stage === 'recognizing' ? '识别中…' : '开始识别' }}
          </el-button>
        </div>
      </template>

      <template v-else>
        <el-alert type="info" :closable="false" style="margin-bottom:10px"
          title="把已识别的文字（如从其他 OCR 工具复制）粘贴到下方；单独一行 --- 表示分页"
          description="粘贴内容同样走结构化解析 + 人工预览校对，不会直接入库。" />
        <el-input v-model="pasteText" type="textarea" :rows="10" placeholder="1、题干……&#10;A. 选项…&#10;答案: A&#10;解析: ……" />
        <div class="flex gap mt">
          <el-select v-model="pasteKind" style="width:150px">
            <el-option label="自动判别页" value="auto" />
            <el-option label="题目页" value="questions" />
            <el-option label="解析页" value="analysis" />
          </el-select>
          <el-button type="primary" :loading="stage === 'recognizing'" :disabled="!pasteText.trim()" @click="submitPaste">解析文本</el-button>
        </div>
      </template>

      <el-progress v-if="ocrProgress" :percentage="ocrPercent" :status="stage === 'recognizing' ? undefined : 'success'" style="margin-top:14px" />
      <div v-if="ocrProgress" class="text-muted" style="font-size:12px;margin-top:4px">{{ ocrHint }}</div>
    </div>

    <!-- 步骤2/3：预览校对 + 确认 -->
    <template v-if="stage === 'preview' || stage === 'done'">
      <div class="card mb">
        <el-steps :active="stage === 'done' ? 3 : 2" simple style="margin-bottom:14px">
          <el-step title="上传/识别" /><el-step title="人工预览校对" /><el-step title="确认入库" />
        </el-steps>
        <el-alert v-if="job.warning" type="warning" :closable="false" style="margin-bottom:10px" :title="job.warning" />
        <div class="flex gap" style="flex-wrap:wrap">
          <el-tag type="primary" effect="plain">题目条目 {{ questionItems.length }}</el-tag>
          <el-tag type="warning" effect="plain">解析条目 {{ analysisItems.length }}</el-tag>
          <el-tag v-if="lowConfidenceCount" type="danger" effect="plain">低置信 {{ lowConfidenceCount }} 条，请重点校对</el-tag>
          <el-tag v-if="manualAnalysisCount" type="warning" effect="plain">待人工确认归属解析 {{ manualAnalysisCount }} 条</el-tag>
        </div>
        <div class="text-muted mt" style="font-size:12px">
          识别结果仅作草稿：请逐条校对后勾选确认入库。入库后题目为「真题·待核实」，须走快审真题核实才进入正式卷；红笔圈中的题号自动进错题本。
        </div>
      </div>

      <!-- 题目条目 -->
      <div v-for="it in questionItems" :key="it.id" class="card mb item-card">
        <div class="between mb">
          <div class="flex gap">
            <el-tag size="small" :type="it.status === 'imported' ? 'success' : it.status === 'failed' ? 'danger' : 'primary'">
              {{ statusName(it.status) }}
            </el-tag>
            <el-tag size="small" effect="plain">第 {{ it.questionNo }} 题</el-tag>
            <el-tag v-if="it.confidence < 60" size="small" type="danger">低置信 {{ it.confidence }}</el-tag>
            <el-checkbox v-model="it.wrongMark">错题（红笔圈中/人工勾选）</el-checkbox>
          </div>
          <el-button size="small" type="primary" plain :disabled="stage === 'done'" @click="saveItem(it)">保存修改</el-button>
        </div>
        <el-form label-width="60px" size="small">
          <el-form-item label="题型">
            <el-select v-model="it.type" style="width:140px">
              <el-option label="单选题" value="single" /><el-option label="多选题" value="multiple" /><el-option label="判断题" value="judge" />
              <el-option label="填空题" value="fill" /><el-option label="简答题" value="essay" />
            </el-select>
            <span class="text-muted" style="margin-left:12px">题号</span>
            <el-input v-model="it.questionNo" style="width:80px;margin-left:8px" />
            <span class="text-muted" style="margin-left:12px">识别原文见下方折叠</span>
          </el-form-item>
          <el-form-item label="题干"><el-input v-model="it.content" type="textarea" :rows="2" /></el-form-item>
          <el-form-item v-if="it.options && it.options.length" label="选项">
            <div style="width:100%">
              <div v-for="(o, oi) in it.options" :key="oi" class="flex gap" style="margin-bottom:6px">
                <el-tag size="small">{{ o.key }}</el-tag>
                <el-input v-model="o.text" size="small" />
                <el-button size="small" type="danger" plain @click="it.options.splice(oi, 1)">删</el-button>
              </div>
            </div>
          </el-form-item>
          <el-form-item label="答案"><el-input v-model="it.answer" style="width:240px" /></el-form-item>
          <el-form-item label="解析"><el-input v-model="it.analysis" type="textarea" :rows="2" /></el-form-item>
        </el-form>
        <el-collapse>
          <el-collapse-item title="识别原文（rawText）">
            <pre class="raw-text">{{ it.rawText }}</pre>
          </el-collapse-item>
        </el-collapse>
      </div>

      <!-- 解析条目 -->
      <div v-for="it in analysisItems" :key="it.id" class="card mb item-card">
        <div class="between mb">
          <div class="flex gap">
            <el-tag size="small" :type="it.status === 'imported' ? 'success' : 'warning'">{{ statusName(it.status) }}</el-tag>
            <el-tag size="small" effect="plain">解析 · 第 {{ it.questionNo }} 题</el-tag>
            <span v-if="it.status === 'manual'" class="text-muted" style="font-size:12px">题号未匹配上题目条目，请指定归属</span>
          </div>
          <el-button size="small" type="primary" plain :disabled="stage === 'done'" @click="saveItem(it)">保存修改</el-button>
        </div>
        <el-form label-width="80px" size="small">
          <el-form-item label="归属题目">
            <el-select v-model="it.linkedItemId" clearable placeholder="按题号自动匹配 / 人工指定" style="width:320px">
              <el-option v-for="q in questionItems" :key="q.id" :label="`第 ${q.questionNo} 题 · ${String(q.content || '').slice(0, 24)}`" :value="q.id" />
            </el-select>
          </el-form-item>
          <el-form-item label="解析内容"><el-input v-model="it.analysis" type="textarea" :rows="3" /></el-form-item>
        </el-form>
      </div>

      <div class="card">
        <div class="flex gap" style="align-items:center">
          <el-checkbox v-model="humanConfirmed" :disabled="stage === 'done'">
            我已逐条预览校对识别结果，确认入库（未经确认不会写入题目表）
          </el-checkbox>
          <div style="flex:1"></div>
          <el-button :disabled="stage === 'done'" @click="restart">重新识别</el-button>
          <el-button type="primary" size="large" :disabled="!humanConfirmed || stage === 'done'" :loading="committing" @click="doCommit">
            确认入库
          </el-button>
        </div>
      </div>

      <!-- 入库结果 -->
      <el-dialog v-model="resultDlg" title="入库完成" width="480px">
        <el-descriptions :column="1" border>
          <el-descriptions-item label="导入题目">{{ commitResult.imported }} 道（真题·待核实）</el-descriptions-item>
          <el-descriptions-item label="红笔圈中进错题本">{{ commitResult.wrongMarked }} 道</el-descriptions-item>
          <el-descriptions-item label="解析已挂接">{{ commitResult.analysesAttached }} 条</el-descriptions-item>
          <el-descriptions-item label="待人工确认解析">{{ commitResult.pendingAnalyses }} 条（保留在预览任务中）</el-descriptions-item>
        </el-descriptions>
        <div class="text-muted mt" style="font-size:12px">新题默认未核实：请到题目管理执行「快审真题」核对后才可进入正式模拟卷。</div>
        <template #footer>
          <el-button @click="resultDlg = false; restart()">继续扫描</el-button>
          <el-button type="primary" @click="$router.push(`/banks/${bankId}/questions`)">去快审真题</el-button>
        </template>
      </el-dialog>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, type UploadFile } from 'element-plus';
import api from '../api';
import { ocrFile, pagesFromPastedText } from '../utils/ocr';

const route = useRoute();
const bankId = Number(route.params.id);
const bankName = ref('');

const stage = ref<'input' | 'recognizing' | 'preview' | 'done'>('input');
const channel = ref<'file' | 'paste'>('file');
const file = ref<File | null>(null);
const pasteText = ref('');
const pasteKind = ref<'auto' | 'questions' | 'analysis'>('auto');
const ocrProgress = ref(false);
const ocrPercent = ref(0);
const ocrHint = ref('');

const job = ref<any>({});
const items = ref<any[]>([]);
const humanConfirmed = ref(false);
const committing = ref(false);
const resultDlg = ref(false);
const commitResult = ref<any>({});

const questionItems = computed(() => items.value.filter(i => i.kind === 'question'));
const analysisItems = computed(() => items.value.filter(i => i.kind === 'analysis'));
const lowConfidenceCount = computed(() => questionItems.value.filter(i => i.confidence < 60).length);
const manualAnalysisCount = computed(() => analysisItems.value.filter(i => i.status === 'manual').length);
const statusName = (s: string) => ({ pending: '待校对', imported: '已入库', manual: '待人工确认', failed: '识别失败' }[s] || s);

function onFileChange(f: UploadFile) { file.value = f.raw || null; }

async function createAndSubmit(pages: any[], fileName: string, totalPages?: number) {
  const created = await api.post('/scan/jobs', { bankId, fileName });
  const detail = await api.post(`/scan/jobs/${created.id}/pages`, { totalPages: totalPages || pages.length, pages });
  job.value = detail.job;
  items.value = detail.items.map((i: any) => ({ ...i, wrongMark: !!i.wrongMark, options: i.options || [] }));
  humanConfirmed.value = false;
  stage.value = 'preview';
}

async function startOcr() {
  if (!file.value) return;
  stage.value = 'recognizing';
  ocrProgress.value = true;
  try {
    const pages = await ocrFile(file.value, (p) => {
      ocrPercent.value = Math.round(((p.done + (p.stage === 'ocr' ? 0.5 : 0)) / Math.max(1, p.total)) * 100);
      ocrHint.value = `第 ${Math.min(p.done + 1, p.total)} / ${p.total} 页 · ${p.stage === 'render' ? '渲染' : p.stage === 'ocr' ? '文字识别' : '红笔检测'}`;
    });
    await createAndSubmit(pages.map(p => ({ ...p })), file.value.name, pages.length);
    ElMessage.success('识别完成，请逐条校对后确认入库');
  } catch (e: any) {
    ElMessage.error(e?.message || '识别失败，可改用「粘贴识别文本」通道');
    stage.value = 'input';
  } finally {
    ocrProgress.value = false;
    ocrPercent.value = 0;
  }
}

async function submitPaste() {
  stage.value = 'recognizing';
  try {
    const pages = pagesFromPastedText(pasteText.value, pasteKind.value);
    await createAndSubmit(pages, 'pasted-text.txt', pages.length);
    ElMessage.success('已解析为草稿，请逐条校对后确认入库');
  } finally {
    if (stage.value === 'recognizing') stage.value = 'input';
  }
}

async function saveItem(it: any) {
  const body: any = { type: it.type, content: it.content, answer: it.answer, analysis: it.analysis, wrongMark: !!it.wrongMark };
  if (String(it.questionNo || '').match(/^\d{1,3}$/)) body.questionNo = String(it.questionNo);
  if (it.options && it.options.length) body.options = it.options;
  if (it.kind === 'analysis') body.linkedItemId = it.linkedItemId || 0;
  const detail = await api.patch(`/scan/jobs/${job.value.id}/items/${it.id}`, body);
  job.value = detail.job;
  items.value = detail.items.map((i: any) => ({ ...i, wrongMark: !!i.wrongMark, options: i.options || [] }));
  ElMessage.success('已保存');
}

async function doCommit() {
  committing.value = true;
  try {
    const r = await api.post(`/scan/jobs/${job.value.id}/commit`, { confirm: true });
    commitResult.value = r;
    stage.value = 'done';
    resultDlg.value = true;
  } finally { committing.value = false; }
}

function restart() {
  stage.value = 'input';
  file.value = null;
  pasteText.value = '';
  items.value = [];
  job.value = {};
  humanConfirmed.value = false;
}

onMounted(async () => {
  const b = await api.get(`/banks/${bankId}`);
  bankName.value = b.name;
});
</script>

<style scoped>
.item-card { border-left: 3px solid #409eff; }
.raw-text { white-space: pre-wrap; font-size: 12px; color: #909399; max-height: 220px; overflow: auto; background: #f7f8fa; padding: 8px; border-radius: 4px; }
</style>
