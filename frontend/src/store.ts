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
export interface StudyPost { id: number; subject: string; createdAt: string }
const EXAM_KEY = 'lxy_current_exam';
const POST_KEY = 'lxy_current_post';
const LEGACY_POST_KEY = 'lxy_current_post';

function readCurrentExam(): ExamLine {
  const saved = localStorage.getItem(EXAM_KEY) || '';
  return (EXAM_LINES as readonly string[]).includes(saved) ? (saved as ExamLine) : DEFAULT_EXAM;
}
function readStoredUser(): any | null {
  try { return JSON.parse(localStorage.getItem('lxy_user') || 'null'); } catch { return null; }
}
const initialUser = readStoredUser();

/** 当前岗位仅是设备上的选择记忆，真正可备考的岗位清单由服务端按账号保存 */
function readCurrentPost(userId?: number, includeLegacy = false): string | null {
  if (!userId) return null;
  const saved = (localStorage.getItem(`${POST_KEY}:${userId}`) || (includeLegacy ? localStorage.getItem(LEGACY_POST_KEY) : '') || '').trim();
  return saved ? saved.slice(0, 50) : null;
}

export const useUserStore = defineStore('user', {
  state: () => ({
    token: localStorage.getItem('lxy_token') || '',
    user: initialUser,
    currentExam: readCurrentExam(),
    currentPost: readCurrentPost(initialUser?.id, true),
    studyPosts: [] as StudyPost[],
    studyPostsLoaded: false,
    studyPostsLoading: false,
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
      this.currentPost = readCurrentPost(user.id);
      this.studyPosts = [];
      this.studyPostsLoaded = false;
      localStorage.setItem('lxy_token', token);
      localStorage.setItem('lxy_user', JSON.stringify(user));
    },
    logout() {
      this.token = '';
      this.user = null;
      this.currentPost = null;
      this.studyPosts = [];
      this.studyPostsLoaded = false;
      this.studyPostsLoading = false;
      localStorage.removeItem('lxy_token');
      localStorage.removeItem('lxy_user');
    },
    /** 切换当前备考考试线：全局生效，由各页面取数时携带（localStorage 记忆，刷新后保留） */
    setCurrentExam(exam: ExamLine) {
      this.currentExam = exam;
      localStorage.setItem(EXAM_KEY, exam);
    },
    /** 当前岗位按账号分键记忆；考试线随岗位派生，传 null 回到全局统计口径 */
    setCurrentPost(subject: string | null) {
      const post = subject ? subject.trim().slice(0, 50) : '';
      this.currentPost = post || null;
      const userId = this.user?.id;
      if (userId) {
        if (this.currentPost) localStorage.setItem(`${POST_KEY}:${userId}`, this.currentPost);
        else localStorage.removeItem(`${POST_KEY}:${userId}`);
      }
      if (post && (EXAM_LINES as readonly string[]).includes(post)) this.setCurrentExam(post as ExamLine);
    },
    async loadStudyPosts() {
      if (!this.user?.id || !this.token) {
        this.studyPosts = [];
        this.studyPostsLoaded = true;
        return [];
      }
      this.studyPostsLoading = true;
      try {
        const items: StudyPost[] = await api.get('/study-posts');
        this.studyPosts = items;
        // 升级前只有浏览器内选择：首次进入时归入当前已登录账号，不自动塞入全部岗位
        if (!items.length && this.currentPost) {
          await this.addStudyPost(this.currentPost);
          localStorage.removeItem(LEGACY_POST_KEY);
        } else if (this.currentPost && !items.some(item => item.subject === this.currentPost)) {
          this.setCurrentPost(null);
        }
        this.studyPostsLoaded = true;
        return this.studyPosts;
      } finally { this.studyPostsLoading = false; }
    },
    async addStudyPost(subject: string) {
      const normalized = subject.trim();
      const saved: StudyPost = await api.post('/study-posts', { subject: normalized });
      if (!this.studyPosts.some(item => item.id === saved.id)) this.studyPosts.push(saved);
      this.setCurrentPost(saved.subject);
      this.studyPostsLoaded = true;
      return saved;
    },
    async removeStudyPost(id: number) {
      const removing = this.studyPosts.find(item => item.id === id);
      await api.delete(`/study-posts/${id}`);
      this.studyPosts = this.studyPosts.filter(item => item.id !== id);
      if (removing?.subject === this.currentPost) this.setCurrentPost(this.studyPosts[0]?.subject || null);
    },
  },
});
