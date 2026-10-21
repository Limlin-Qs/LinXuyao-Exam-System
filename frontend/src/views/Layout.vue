<template>
  <div class="layout">
    <aside class="aside">
      <div class="logo">🎓 琳煦垚考试测评</div>
      <div v-for="m in menus" :key="m.path" class="menu-item" :class="{ active: route.path === m.path }" @click="router.push(m.path)">
        <el-icon><component :is="m.icon" /></el-icon>
        <span>{{ m.title }}</span>
      </div>
    </aside>
    <div class="main">
      <header class="header">
        <div class="page-title">{{ route.meta.title || '' }}</div>
        <div class="flex gap">
          <el-tag v-if="store.isAdmin" type="danger" size="small">管理员</el-tag>
          <span class="text-muted">{{ store.user?.nickname || store.user?.username }}</span>
          <el-button size="small" @click="logout">退出</el-button>
        </div>
      </header>
      <main class="content"><router-view /></main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useUserStore } from '../store';

const route = useRoute();
const router = useRouter();
const store = useUserStore();

const allMenus = [
  { path: '/dashboard', title: '学习总览', icon: 'Odometer' },
  { path: '/banks', title: '题库管理', icon: 'Collection' },
  { path: '/review-queue', title: '题目审核', icon: 'Checked', admin: true },
  { path: '/practice', title: '智能练习', icon: 'EditPen' },
  { path: '/case', title: '案例分析', icon: 'Document' },
  { path: '/essay', title: '论文训练', icon: 'Notebook' },
  { path: '/cards', title: '决策训练', icon: 'Postcard' },
  { path: '/exams', title: '模拟考试', icon: 'Timer' },
  { path: '/wrong', title: '错题本', icon: 'Warning' },
  { path: '/review', title: '智能复习', icon: 'Refresh' },
  { path: '/lookback', title: '回看记录', icon: 'View' },
  { path: '/points', title: '我的积分', icon: 'Medal' },
  { path: '/ai', title: 'AI 助手', icon: 'MagicStick' },
  { path: '/kb', title: '知识库', icon: 'FolderOpened' },
];
// 管理员菜单仅做展示控制，接口侧仍由角色守卫校验
const menus = computed(() => allMenus.filter(m => !(m as any).admin || store.isAdmin));

function logout() {
  store.logout();
  router.push('/login');
}
</script>

<style scoped>
.layout { display: flex; height: 100%; }
.main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.header { height: 56px; background: #fff; display: flex; align-items: center; justify-content: space-between; padding: 0 20px; box-shadow: 0 1px 4px rgba(0,21,41,.08); }
.page-title { font-size: 17px; font-weight: 600; }
.content { flex: 1; overflow-y: auto; }
</style>
