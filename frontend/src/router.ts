import { createRouter, createWebHistory } from 'vue-router';
import { useUserStore } from './store';

const routes = [
  { path: '/login', component: () => import('./views/Login.vue'), meta: { public: true } },
  {
    path: '/',
    component: () => import('./views/Layout.vue'),
    children: [
      { path: '', redirect: '/dashboard' },
      { path: 'dashboard', component: () => import('./views/Dashboard.vue'), meta: { title: '学习总览' } },
      { path: 'study-plan', component: () => import('./views/StudyPlan.vue'), meta: { title: '学习计划' } },
      { path: 'banks', component: () => import('./views/Banks.vue'), meta: { title: '题库管理' } },
      { path: 'banks/case-questions', component: () => import('./views/CaseAdmin.vue'), meta: { title: '案例题库管理', admin: true } },
      { path: 'banks/essay-questions', component: () => import('./views/EssayAdmin.vue'), meta: { title: '论文题库管理', admin: true } },
      { path: 'banks/:id/questions', component: () => import('./views/Questions.vue'), meta: { title: '题目管理' } },
      { path: 'banks/:id/scan', component: () => import('./views/ScanImport.vue'), meta: { title: '扫描入库' } },
      { path: 'review-queue', component: () => import('./views/ReviewQueue.vue'), meta: { title: '题目审核', admin: true } },
      { path: 'practice', component: () => import('./views/Practice.vue'), meta: { title: '智能练习' } },
      { path: 'cards', component: () => import('./views/CardTrainer.vue'), meta: { title: '决策训练' } },
      { path: 'exams', component: () => import('./views/Exams.vue'), meta: { title: '模拟考试' } },
      { path: 'wrong', component: () => import('./views/WrongBook.vue'), meta: { title: '错题本' } },
      { path: 'review', component: () => import('./views/Review.vue'), meta: { title: '智能复习' } },
      { path: 'lookback', component: () => import('./views/LookBack.vue'), meta: { title: '回看记录' } },
      { path: 'points', component: () => import('./views/Points.vue'), meta: { title: '我的积分' } },
      { path: 'ai', component: () => import('./views/AiPanel.vue'), meta: { title: 'AI 助手' } },
      { path: 'kb', component: () => import('./views/KnowledgeBase.vue'), meta: { title: '知识库' } },
    ],
  },
];

const router = createRouter({ history: createWebHistory(), routes });

router.beforeEach((to) => {
  const store = useUserStore();
  if (!to.meta.public && !store.isLogin) return '/login';
  if (to.path === '/login' && store.isLogin) return '/dashboard';
  // 管理员页面（如题目审核）前端仅做导航拦截，服务端仍有角色校验
  if (to.meta.admin && !store.isAdmin) return '/dashboard';
  return true;
});

export default router;
