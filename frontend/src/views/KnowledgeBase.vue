<template>
  <div class="page">
    <div class="between mb">
      <b>📚 知识库</b>
      <div class="flex gap" style="align-items:center">
        <!-- O-002 上传限制常驻提示 -->
        <span class="text-muted" style="font-size:12px">支持 txt / md / csv / json / pdf / docx，单文件 ≤20MB；PDF 须为文本型（扫描/图片型 PDF 请走「扫描入库」）。</span>
        <el-upload :show-file-list="false" :http-request="upload" accept=".txt,.md,.csv,.json,.pdf,.docx">
          <el-button type="primary" :loading="uploading"><el-icon><Upload /></el-icon> 上传资料（txt/md/csv/json/pdf/docx）</el-button>
        </el-upload>
      </div>
    </div>

    <el-alert type="info" :closable="false" class="mb"
      title="知识库用于沉淀教材/讲义/真题资料，上传后自动分块，可结合 AI 讲解与押题分析使用。PDF/DOCX 自动提取文字（扫描件不支持 OCR）；向量化检索为远期接入点（详见 docs/ARCHITECTURE.md）。" />

    <div class="card mb">
      <div class="mb"><b>文档列表</b></div>
      <el-table :data="docs" empty-text="暂无文档">
        <el-table-column prop="title" label="文档名" min-width="220" />
        <el-table-column label="类型" width="90"><template #default="{ row }"><el-tag size="small">{{ row.docType }}</el-tag></template></el-table-column>
        <el-table-column label="大小" width="90"><template #default="{ row }">{{ (row.size / 1024).toFixed(1) }} KB</template></el-table-column>
        <el-table-column prop="chunkCount" label="分块数" width="90" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'chunked' ? 'success' : 'warning'">{{ row.status === 'chunked' ? '已分块' : '待处理' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="200">
          <template #default="{ row }">
            <el-button size="small" type="primary" plain @click="process(row)" :loading="processing === row.id">分块处理</el-button>
            <el-popconfirm title="确定删除该文档？" @confirm="remove(row)">
              <template #reference><el-button size="small" type="danger" plain>删除</el-button></template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div class="card">
      <div class="mb"><b>🔍 知识检索</b></div>
      <div class="flex gap">
        <el-input v-model="query" placeholder="输入关键词检索知识库内容…" @keyup.enter="search" />
        <el-button type="primary" @click="search">检索</el-button>
      </div>
      <div v-if="results.length" class="mt">
        <div v-for="(r, i) in results" :key="i" class="search-item">
          <div class="flex gap">
            <el-tag size="small" type="success">{{ r.document }}</el-tag>
            <span class="text-muted">相关度 {{ r.score }}</span>
          </div>
          <div class="q-content mt">{{ r.content }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';

const docs = ref<any[]>([]);
const uploading = ref(false);
const processing = ref(0);
const query = ref('');
const results = ref<any[]>([]);

async function load() { docs.value = await api.get('/kb/documents'); }

async function upload(opt: any) {
  uploading.value = true;
  try {
    const fd = new FormData();
    fd.append('file', opt.file);
    await api.post('/kb/documents', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
    ElMessage.success('上传成功');
    load();
  } finally { uploading.value = false; }
}
async function process(row: any) {
  processing.value = row.id;
  try {
    const r = await api.post(`/kb/documents/${row.id}/process`);
    ElMessage.success(`分块完成，共 ${r.chunks} 块`);
    load();
  } finally { processing.value = 0; }
}
async function remove(row: any) {
  await api.delete(`/kb/documents/${row.id}`);
  ElMessage.success('已删除');
  load();
}
async function search() {
  if (!query.value.trim()) return ElMessage.warning('请输入关键词');
  const r = await api.post('/kb/search', { query: query.value, topK: 5 });
  results.value = r.items;
}
onMounted(load);
</script>

<style scoped>
.search-item { border-bottom: 1px dashed #e4e7ed; padding: 12px 0; }
</style>
