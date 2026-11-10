import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import 'element-plus/dist/index.css';
import * as Icons from '@element-plus/icons-vue';
import App from './App.vue';
import router from './router';
import { APP_NAME } from './store';
import './style.css';

document.title = `${APP_NAME}系统`; // 品牌随产品线常量走（见 docs/BRANCHING.md）；index.html 标题仅为 JS 加载前的兜底

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.use(ElementPlus, { locale: zhCn });
for (const [name, comp] of Object.entries(Icons)) app.component(name, comp as any);
app.mount('#app');
