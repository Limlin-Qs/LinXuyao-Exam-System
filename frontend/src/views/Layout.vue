<template>
  <div class="layout">
    <aside class="aside">
      <div class="logo">🎓 琳煦垚考试测评</div>
      <div v-for="g in visibleGroups" :key="g.title" class="menu-group">
        <div class="menu-group-title" @click="toggleGroup(g.title)">
          <span>{{ g.title }}</span>
          <!-- 「我的考试」切换器（TASK-023）：放备考组标题行内，不新增行；@click.stop 避免点选框触发组折叠 -->
          <el-select
            v-if="g.title === '备考'"
            class="exam-switch"
            :model-value="store.currentExam"
            size="small"
            @click.stop
            @change="switchExam"
          >
            <el-option v-for="e in EXAM_LINES" :key="e" :label="e" :value="e" />
          </el-select>
          <el-icon class="menu-arrow" :class="{ closed: collapsed[g.title] }"><component :is="'ArrowRight'" /></el-icon>
        </div>
        <div v-show="!collapsed[g.title]">
          <div v-for="m in g.items" :key="m.path" class="menu-item" :class="{ active: route.path === m.path }" @click="router.push(m.path)">
            <el-icon><component :is="m.icon" /></el-icon>
            <span>{{ m.title }}</span>
          </div>
        </div>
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
import { computed, reactive, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useUserStore, EXAM_LINES, ExamLine } from '../store';

const route = useRoute();
const router = useRouter();
const store = useUserStore();

// O-003 菜单分组：现有 14 项按「备考 / 题库资产 / 数据与设置」归组。
// 「题目管理」「扫描入库」为题库下钻页（/banks/:id/...，无独立路由），不设顶级菜单项，仍由题库管理进入。
type MenuItem = { path: string; title: string; icon: string; admin?: boolean; /** 适用考试线，缺省=全线显示（TASK-023） */ exams?: ExamLine[] };
const groups: { title: string; items: MenuItem[] }[] = [
  {
    title: '备考',
    items: [
      { path: '/practice', title: '智能练习', icon: 'EditPen' },
      // 案例分析/论文训练仅架构师线有题：智创研发评测（FDE 主观题在案例分析）、软件设计师均隐藏
      { path: '/case', title: '案例分析', icon: 'Document', exams: ['系统架构设计师'] },
      { path: '/essay', title: '论文训练', icon: 'Notebook', exams: ['系统架构设计师'] },
      { path: '/cards', title: '决策训练', icon: 'Postcard' },
      { path: '/exams', title: '模拟考试', icon: 'Timer' },
      { path: '/wrong', title: '错题本', icon: 'Warning' },
      { path: '/review', title: '智能复习', icon: 'Refresh' },
      { path: '/lookback', title: '回看记录', icon: 'View' },
    ],
  },
  {
    title: '题库资产',
    items: [
      { path: '/banks', title: '题库管理', icon: 'Collection' },
      { path: '/kb', title: '知识库', icon: 'FolderOpened' },
      { path: '/review-queue', title: '题目审核', icon: 'Checked', admin: true },
    ],
  },
  {
    title: '数据与设置',
    items: [
      { path: '/dashboard', title: '学习总览', icon: 'Odometer' },
      { path: '/points', title: '我的积分', icon: 'Medal' },
      { path: '/ai', title: 'AI 助手', icon: 'MagicStick' },
    ],
  },
];
// 管理员菜单仅做展示控制，接口侧仍由角色守卫校验；备考项再按当前考试线过滤（题库资产/数据与设置组不按线过滤）
const visibleGroups = computed(() => groups.map(g => ({
  ...g,
  items: g.items.filter(m => (!m.admin || store.isAdmin) && (!m.exams || m.exams.includes(store.currentExam))),
})));

// 「我的考试」切换：全局生效；整页刷新让当前页按新考试线重新取数，避免各视图残留旧线数据
function switchExam(exam: ExamLine) {
  if (exam === store.currentExam) return;
  store.setCurrentExam(exam);
  window.location.reload();
}

// O-003 折叠状态：默认全部展开，localStorage(key=menuCollapsed) 记忆，刷新后保留
const COLLAPSE_KEY = 'menuCollapsed';
const defaults: Record<string, boolean> = { 备考: false, 题库资产: false, 数据与设置: false };
const collapsed = reactive<Record<string, boolean>>({ ...defaults, ...readCollapsed() });
function readCollapsed(): Record<string, boolean> {
  try {
    const saved = JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '{}');
    const picked: Record<string, boolean> = {};
    for (const k of Object.keys(defaults)) if (typeof saved[k] === 'boolean') picked[k] = saved[k];
    return picked;
  } catch { return {}; }
}
watch(collapsed, v => localStorage.setItem(COLLAPSE_KEY, JSON.stringify(v)), { deep: true });
function toggleGroup(title: string) { collapsed[title] = !collapsed[title]; }

function logout() {
  store.logout();
  router.push('/login');
}
</script>

<style scoped>
.layout { display: flex; height: 100%; }
/* 考试线切换器：限宽避免挤爆 216px 侧栏的组标题行 */
.exam-switch { width: 118px; }
.main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.header { height: 56px; background: #fff; display: flex; align-items: center; justify-content: space-between; padding: 0 20px; box-shadow: 0 1px 4px rgba(0,21,41,.08); }
.page-title { font-size: 17px; font-weight: 600; }
.content { flex: 1; overflow-y: auto; }
</style>
