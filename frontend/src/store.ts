import { defineStore } from 'pinia';
import api from './api';

/** 「我的考试」考试线固定三选一（TASK-023 最小批）：考试线增减是低频事件，直接改代码 */
export const EXAM_LINES = ['系统架构设计师', '智创研发评测', '软件设计师'] as const;
export type ExamLine = (typeof EXAM_LINES)[number];
export const DEFAULT_EXAM: ExamLine = '系统架构设计师';
const EXAM_KEY = 'lxy_current_exam';

function readCurrentExam(): ExamLine {
  const saved = localStorage.getItem(EXAM_KEY) || '';
  return (EXAM_LINES as readonly string[]).includes(saved) ? (saved as ExamLine) : DEFAULT_EXAM;
}

export const useUserStore = defineStore('user', {
  state: () => ({
    token: localStorage.getItem('lxy_token') || '',
    user: JSON.parse(localStorage.getItem('lxy_user') || 'null'),
    currentExam: readCurrentExam(),
  }),
  getters: {
    isLogin: (s) => !!s.token,
    isAdmin: (s) => s.user?.role === 'admin',
  },
  actions: {
    async login(username: string, password: string) {
      const { token, user } = await api.post('/auth/login', { username, password });
      this.setAuth(token, user);
    },
    async register(username: string, password: string, nickname: string) {
      const { token, user } = await api.post('/auth/register', { username, password, nickname });
      this.setAuth(token, user);
    },
    setAuth(token: string, user: any) {
      this.token = token;
      this.user = user;
      localStorage.setItem('lxy_token', token);
      localStorage.setItem('lxy_user', JSON.stringify(user));
    },
    logout() {
      this.token = '';
      this.user = null;
      localStorage.removeItem('lxy_token');
      localStorage.removeItem('lxy_user');
    },
    /** 切换当前备考考试线：全局生效，由各页面取数时携带（localStorage 记忆，刷新后保留） */
    setCurrentExam(exam: ExamLine) {
      this.currentExam = exam;
      localStorage.setItem(EXAM_KEY, exam);
    },
  },
});
