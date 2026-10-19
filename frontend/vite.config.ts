import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 4107,
    proxy: {
      // API_TARGET 用于临时联调环境（如 API_TARGET=http://localhost:3100 vite --port 5174），默认指向本地后端
      '/api': { target: process.env.API_TARGET || 'http://localhost:4007', changeOrigin: true },
    },
  },
});
