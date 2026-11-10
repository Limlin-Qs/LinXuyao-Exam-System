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

/** 当前题库（学习总览卡片选择）：总览统计与备考功能（练习/组卷）跟随所选题库 */
export interface CurrentBank { id: number; name: string; subject: string; ownerId: number }
const BANK_KEY = 'lxy_current_bank';

function readCurrentBank(): CurrentBank | null {
  try {
    const b = JSON.parse(localStorage.getItem(BANK_KEY) || 'null');
    return b && Number.isInteger(b.id) && typeof b.name === 'string' && typeof b.subject === 'string'
      ? { id: b.id, name: b.name, subject: b.subject, ownerId: Number.isInteger(b.ownerId) ? b.ownerId : 0 }
      : null;
  } catch { return null; }
}

export const useUserStore = defineStore('user', {
  state: () => ({
    token: localStorage.getItem('lxy_token') || '',
    user: JSON.parse(localStorage.getItem('lxy_user') || 'null'),
    currentExam: readCurrentExam(),
    currentBank: readCurrentBank(),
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
    /**
     * 选择当前题库（学习总览卡片）：全局生效（localStorage 记忆）。
     * 考试线随题库科目派生（侧边栏切换器已移除）：科目是合法考试线时同步切换，
     * 否则保持原线（未分类/自定义科目不扰动菜单过滤）。传 null 清除选择（回全局口径）。
     */
    setCurrentBank(bank: { id: number; name: string; subject?: string | null; ownerId?: number } | null) {
      this.currentBank = bank
        ? { id: bank.id, name: bank.name, subject: (bank.subject || '').trim(), ownerId: bank.ownerId ?? 0 }
        : null;
      if (this.currentBank) localStorage.setItem(BANK_KEY, JSON.stringify(this.currentBank));
      else localStorage.removeItem(BANK_KEY);
      const subject = this.currentBank?.subject || '';
      if (subject && (EXAM_LINES as readonly string[]).includes(subject)) this.setCurrentExam(subject as ExamLine);
    },
  },
});
