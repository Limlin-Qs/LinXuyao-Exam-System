import axios from 'axios';
import { ElMessage } from 'element-plus';
import { useUserStore } from './store';

const api = axios.create({ baseURL: '/api', timeout: 120000 });

api.interceptors.request.use((cfg) => {
  const t = localStorage.getItem('lxy_token');
  if (t) cfg.headers.Authorization = `Bearer ${t}`;
  return cfg;
});

api.interceptors.response.use(
  (r) => r.data,
  (e) => {
    const msg = e.response?.data?.message || e.message || '请求失败';
    if (e.response?.status === 401) {
      const store = useUserStore();
      store.logout();
    }
    ElMessage.error(Array.isArray(msg) ? msg.join('；') : msg);
    return Promise.reject(e);
  }
);

export default api;
