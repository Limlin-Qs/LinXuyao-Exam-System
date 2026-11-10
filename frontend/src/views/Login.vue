<template>
  <div class="login-wrap">
    <div class="login-box card">
      <div class="login-logo">🎓 {{ APP_NAME }}系统</div>
      <div class="login-sub">短期提分 · 智能复习 · AI 预测押题</div>
      <el-tabs v-model="tab" stretch>
        <el-tab-pane label="登录" name="login">
          <el-form @submit.prevent>
            <el-form-item><el-input v-model="form.username" placeholder="用户名" size="large" /></el-form-item>
            <el-form-item><el-input v-model="form.password" type="password" placeholder="密码" size="large" show-password @keyup.enter="doLogin" /></el-form-item>
            <el-button type="primary" size="large" style="width:100%" :loading="loading" @click="doLogin">登 录</el-button>
          </el-form>
        </el-tab-pane>
        <el-tab-pane label="注册" name="register">
          <el-form @submit.prevent>
            <el-form-item><el-input v-model="form.username" placeholder="用户名" size="large" /></el-form-item>
            <el-form-item><el-input v-model="form.nickname" placeholder="昵称（可选）" size="large" /></el-form-item>
            <el-form-item><el-input v-model="form.password" type="password" placeholder="密码（至少6位）" size="large" show-password /></el-form-item>
            <el-button type="primary" size="large" style="width:100%" :loading="loading" @click="doRegister">注 册</el-button>
          </el-form>
        </el-tab-pane>
      </el-tabs>
      <div class="text-muted" style="margin-top:10px;text-align:center">内置演示账号：admin / demo（密码见部署环境配置，无默认密码）</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useUserStore, APP_NAME } from '../store';

const router = useRouter();
const store = useUserStore();
const tab = ref('login');
const loading = ref(false);
const form = reactive({ username: '', password: '', nickname: '' });

async function doLogin() {
  if (!form.username || !form.password) return ElMessage.warning('请输入用户名和密码');
  loading.value = true;
  try { await store.login(form.username, form.password); ElMessage.success('欢迎回来！'); router.push('/dashboard'); }
  finally { loading.value = false; }
}
async function doRegister() {
  if (!form.username || !form.password) return ElMessage.warning('请填写用户名和密码');
  loading.value = true;
  try { await store.register(form.username, form.password, form.nickname); ElMessage.success('注册成功，开始学习吧！'); router.push('/dashboard'); }
  finally { loading.value = false; }
}
</script>

<style scoped>
.login-wrap { height: 100%; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, #1f2d3d 0%, #223a5e 50%, #2d5f8a 100%); }
.login-box { width: 400px; padding: 30px 32px 22px; }
.login-logo { font-size: 22px; font-weight: 700; text-align: center; }
.login-sub { text-align: center; color: #909399; font-size: 13px; margin: 6px 0 18px; }
</style>
