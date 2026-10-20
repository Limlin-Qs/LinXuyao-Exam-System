<template>
  <div class="page">
    <div class="between mb">
      <div class="flex gap">
        <el-input v-model="q" placeholder="搜索题库名称/科目" clearable style="width:260px" @keyup.enter="load" />
        <el-button type="primary" plain @click="load">搜索</el-button>
      </div>
      <el-button type="primary" @click="openDialog()"><el-icon><Plus /></el-icon> 新建题库</el-button>
    </div>

    <el-row :gutter="14">
      <el-col v-for="b in list" :key="b.id" :span="8" style="margin-bottom:14px">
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
    </el-row>
    <el-empty v-if="!list.length" description="暂无题库，点击右上角新建" />

    <el-dialog v-model="dlg" :title="form.id ? '编辑题库' : '新建题库'" width="460px">
      <el-form label-width="80px">
        <el-form-item label="题库名称"><el-input v-model="form.name" /></el-form-item>
        <el-form-item label="科目"><el-input v-model="form.subject" placeholder="如：软考中级、英语四级" /></el-form-item>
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
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';

const list = ref<any[]>([]);
const q = ref('');
const dlg = ref(false);
const form = reactive<any>({ id: 0, name: '', subject: '', description: '', tags: [], visibility: 'private', exchangePoints: 0 });

async function load() {
  list.value = await api.get('/banks', { params: { q: q.value || undefined } });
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
onMounted(load);
</script>
