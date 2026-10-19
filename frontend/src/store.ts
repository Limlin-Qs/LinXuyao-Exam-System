import { defineStore } from 'pinia';
import api from './api';

export const useUserStore = defineStore('user', {
  state: () => ({
    token: localStorage.getItem('lxy_token') || '',
    user: JSON.parse(localStorage.getItem('lxy_user') || 'null'),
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
  },
});
