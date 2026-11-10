import { defineStore } from 'pinia';
import api from './api';

/**
 * 产品名（双产品线品牌差异点，见 docs/BRANCHING.md）：
 * main=商业化线「琳煦垚考试测评」，innovation=创新提报线「智考通」。改品牌只动这里。
 */
export const APP_NAME = '琳煦垚考试测评';

/** 岗位资格线固定三选一：岗位线增减是低频事件，直接改代码（「智创研发评测」是 FDE 岗位的试题名，不是岗位） */
export const EXAM_LINES = ['系统架构设计师', '前线部署工程师（FDE）', '软件设计师'] as const;
export type ExamLine = (typeof EXAM_LINES)[number];
export const DEFAULT_EXAM: ExamLine = '系统架构设计师';
const EXAM_KEY = 'lxy_current_exam';

function readCurrentExam(): ExamLine {
  const saved = localStorage.getItem(EXAM_KEY) || '';
  return (EXAM_LINES as readonly string[]).includes(saved) ? (saved as ExamLine) : DEFAULT_EXAM;
}

/**
 * 当前备考岗位（学习总览按岗位分组选择）：层级为 岗位 → 题库（每库=一套试题）。
 * 总览统计按岗位口径；练习/组卷预填该岗位下唯一可见题库（多套时不预填，由用户选卷）。
 */
const POST_KEY = 'lxy_current_post';

function readCurrentPost(): string | null {
  const saved = (localStorage.getItem(POST_KEY) || '').trim();
  return saved ? saved.slice(0, 50) : null;
}

export const useUserStore = defineStore('user', {
  state: () => ({
    token: localStorage.getItem('lxy_token') || '',
    user: JSON.parse(localStorage.getItem('lxy_user') || 'null'),
    currentExam: readCurrentExam(),
    currentPost: readCurrentPost(),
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
     * 选择当前备考岗位（学习总览岗位分组）：全局生效（localStorage 记忆）。
     * 考试线随岗位派生：岗位名是合法考试线时同步切换；传 null 清除选择（回全局口径）。
     */
    setCurrentPost(subject: string | null) {
      const post = subject ? subject.trim().slice(0, 50) : '';
      this.currentPost = post || null;
      if (this.currentPost) localStorage.setItem(POST_KEY, this.currentPost);
      else localStorage.removeItem(POST_KEY);
      if (post && (EXAM_LINES as readonly string[]).includes(post)) this.setCurrentExam(post as ExamLine);
    },
  },
});
