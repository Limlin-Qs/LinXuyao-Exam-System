<template>
  <div class="page">
    <!-- 备考岗位选择：层级 = 岗位 → 题库（每库一套试题）。点岗位组头切换总览口径与考试线；组内卡片展示每套试题进度 -->
    <div class="card" style="margin-bottom:14px">
      <div class="between mb">
        <b>备考岗位</b>
        <span class="text-muted" style="font-size:12px">点击岗位切换总览口径；再点一次取消选择（回全局）。考试线随岗位自动适配</span>
      </div>
      <EmptyState v-if="!cardsLoading && !bankCards.length" description="暂无可用题库" action-text="去新建题库" @action="$router.push('/banks')" />
      <div v-for="g in postGroups" :key="g.post" class="post-group">
        <div class="post-head" :class="{ active: store.currentPost === g.post }" @click="selectPost(g.post)">
          <span class="post-name">{{ g.post }}</span>
          <span class="text-muted" style="font-size:12px">{{ g.banks.length }} 套试题</span>
        </div>
        <div class="bank-cards">
          <div v-for="c in g.banks" :key="c.id" class="bank-card" :title="c.name">
            <div class="bank-card-head">
              <el-tooltip :content="c.name" :disabled="c.name.length <= 16" placement="top">
                <b class="bank-card-name">{{ c.name }}</b>
              </el-tooltip>
              <el-icon v-if="canRename(c)" class="bank-card-edit" title="重命名" @click.stop="openRename(c)"><EditPen /></el-icon>
            </div>
            <div class="text-muted" style="font-size:12px;margin:4px 0 8px">{{ c.questionCount }} 题</div>
            <div class="bar-track"><div class="bar" :style="{ width: c.progress + '%', background: c.progress >= 80 ? '#67c23a' : c.progress >= 40 ? '#e6a23c' : '#409eff' }"></div></div>
            <div class="text-muted" style="font-size:12px;margin-top:6px">
              已练 {{ c.practiced }}/{{ c.questionCount }}（{{ c.progress }}%） · {{ c.lastStudiedAt ? '最近 ' + fmtTime(c.lastStudiedAt) : '还没练过' }}
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="flex gap" style="margin-bottom:14px">
      <div class="stat-card" style="background:linear-gradient(135deg,#409eff,#36a3f7);flex:1">
        <div class="label">练习场次</div><div class="num">{{ s.practiceSessions }}</div><div class="icon">📝</div>
      </div>
      <div class="stat-card" style="background:linear-gradient(135deg,#67c23a,#85ce61);flex:1">
        <div class="label">综合正确率</div><div class="num">{{ s.correctRate }}%</div><div class="icon">🎯</div>
      </div>
      <div class="stat-card" style="background:linear-gradient(135deg,#e6a23c,#ebb563);flex:1">
        <div class="label">待复习错题</div><div class="num">{{ s.dueCount }}</div><div class="icon">⏰</div>
      </div>
      <div class="stat-card" style="background:linear-gradient(135deg,#909399,#b1b3b8);flex:1">
        <div class="label">考试均分</div><div class="num">{{ s.avgExamScore }}</div><div class="icon">🏆</div>
      </div>
      <div class="stat-card clickable" style="background:linear-gradient(135deg,#f56c6c,#f78989);flex:1"
        title="点击进入回看页待回看清单" @click="$router.push({ path: '/lookback', query: { tab: 'uncertain' } })">
        <div class="label">待回看（拿不准）</div><div class="num">{{ s.uncertainCount ?? 0 }}</div>
        <div class="sub">到期 {{ s.uncertainDue ?? 0 }} 条 · 点击回看</div><div class="icon">🤔</div>
      </div>
    </div>

    <div class="flex gap" style="margin-bottom:14px">
      <div class="card" style="flex:1">
        <div class="between mb"><b>快捷入口</b></div>
        <el-space wrap>
          <el-button type="primary" @click="$router.push('/practice')">开始练习</el-button>
          <el-button type="success" @click="$router.push('/review')" v-if="s.dueCount > 0">今日复习（{{ s.dueCount }}）</el-button>
          <el-button type="danger" plain @click="$router.push({ path: '/lookback', query: { tab: 'uncertain' } })" v-if="(s.uncertainCount ?? 0) > 0">待回看（{{ s.uncertainCount }} 条 · 到期 {{ s.uncertainDue ?? 0 }}）</el-button>
          <el-button type="warning" @click="$router.push('/exams')">模拟考试</el-button>
          <el-button type="info" plain @click="$router.push('/banks')">管理题库</el-button>
          <el-button type="primary" plain @click="$router.push('/points')">我的积分</el-button>
          <el-button type="primary" plain @click="$router.push('/ai')">AI 押题分析</el-button>
        </el-space>
      </div>
      <div class="card" style="flex:1">
        <div class="mb"><b>题库规模</b></div>
        <div class="flex gap">
          <el-statistic title="题库数量" :value="s.banks" />
          <el-statistic title="题目总数" :value="s.questions" />
          <el-statistic title="已掌握错题" :value="s.masteredCount" />
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="between mb">
        <div>
          <b>案例复盘</b>
          <span class="text-muted" style="font-size:12px;margin-left:10px">遗漏统计来自你的案例自评，不与客观题正确率混算</span>
        </div>
        <div class="flex gap">
          <el-button size="small" @click="$router.push({ path: '/practice', query: { kind: 'case', view: 'history' } })">作答记录</el-button>
          <el-button size="small" type="warning" @click="$router.push({ path: '/practice', query: { kind: 'case', view: 'mistakes' } })">案例错因本</el-button>
        </div>
      </div>
      <div class="flex gap case-review-row">
        <div class="case-review-count">
          <span class="text-muted">待复盘</span>
          <b>{{ caseSummary.pendingReview }}</b>
          <el-button v-if="caseSummary.pendingReview > 0" type="primary" link @click="$router.push({ path: '/practice', query: { kind: 'case', view: 'history', status: 'submitted' } })">立即处理</el-button>
        </div>
        <div style="flex:1">
          <div class="text-muted mb">高频遗漏类型</div>
          <el-tag v-for="item in caseSummary.byType.slice(0, 4)" :key="item.name" type="warning" effect="plain" class="case-tag">{{ item.name }} · {{ item.count }}</el-tag>
          <span v-if="!caseSummary.byType.length" class="text-muted">完成案例复盘并标记遗漏后，这里会给出补弱方向。</span>
        </div>
      </div>
    </div>

    <!-- TASK-007: 知识域掌握度（薄弱优先，可直接进入练习/复习） -->
    <div class="card" style="margin-bottom:14px">
      <div class="between mb">
        <b>知识域掌握度（薄弱在前）</b>
        <span class="text-muted" style="font-size:12px">掌握度 = 你个人的判分正确率；交互热度 = 站内答题热度，两者口径不同</span>
      </div>
      <el-table :data="d.domains" empty-text="暂无作答数据，先去练几题或参加一次考试吧">
        <el-table-column prop="domain" label="知识域" min-width="130">
          <template #default="{ row }">
            <el-tag v-if="row.correctRate != null && row.correctRate < 60" type="danger" size="small" effect="plain">薄弱</el-tag>
            {{ row.domain }}
          </template>
        </el-table-column>
        <el-table-column label="掌握度（正确率）" min-width="190">
          <template #default="{ row }">
            <div class="flex gap" style="align-items:center;gap:8px">
              <div class="bar-track"><div class="bar" :style="{ width: (row.correctRate ?? 0) + '%', background: rateColor(row.correctRate) }"></div></div>
              <span style="width:44px">{{ row.correctRate == null ? '—' : row.correctRate + '%' }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="样本量" width="110">
          <template #default="{ row }">
            <span class="text-muted">{{ row.attempts }} 次 · {{ row.graded }} 判分</span>
          </template>
        </el-table-column>
        <el-table-column label="覆盖率" width="80">
          <template #default="{ row }">
            <span :title="`已练 ${row.answeredQuestions} / ${row.totalQuestions} 题`">{{ row.coverage }}%</span>
          </template>
        </el-table-column>
        <el-table-column label="错题（未掌握）" width="130">
          <template #default="{ row }">
            {{ row.wrongOpen }}<span class="text-muted"> / 共{{ row.wrongTotal }}</span>
            <el-tag v-if="row.relapseCount > 0" type="danger" size="small" style="margin-left:6px">复发{{ row.relapseCount }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="到期复习" width="90">
          <template #default="{ row }">
            <el-tag v-if="row.dueCount > 0" type="warning" size="small">{{ row.dueCount }} 题到期</el-tag>
            <span v-else class="text-muted">—</span>
          </template>
        </el-table-column>
        <el-table-column prop="heat" label="交互热度" width="90" sortable>
          <template #default="{ row }">
            <span :title="row.heat > 0 ? '站内全体交互热度汇总' : '暂无交互'">{{ row.heat || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="180" fixed="right">
          <template #default="{ row }">
            <el-button size="small" type="primary" @click="$router.push({ path: '/practice', query: { domain: row.domain } })">练此域</el-button>
            <el-button size="small" type="success" plain :disabled="row.dueCount === 0" @click="$router.push('/review')">去复习</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- TASK-007: 近 7 天趋势 + 累计（样本量同时可见） -->
    <div class="card" style="margin-bottom:14px">
      <div class="between mb">
        <b>近 7 天作答趋势</b>
        <span class="text-muted" style="font-size:12px" v-if="d.totals">
          累计作答 {{ d.totals.attempts }} 题 · 正确率 {{ d.totals.correctRate == null ? '—' : d.totals.correctRate + '%' }}（判分样本 {{ d.totals.graded }}，含待判题）
        </span>
      </div>
      <div class="flex trend-row">
        <div v-for="t in d.trend" :key="t.date" class="trend-col">
          <div class="trend-val">{{ t.rate == null ? '—' : t.rate + '%' }}</div>
          <div class="trend-bars">
            <div class="trend-bar" :style="{ height: (t.rate == null ? 0 : Math.max(3, t.rate * 0.7)) + 'px', background: rateColor(t.rate) }"></div>
          </div>
          <div class="trend-n" :title="`判分 ${t.graded} 题`">{{ t.answered }} 题</div>
          <div class="trend-date">{{ t.date }}</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="mb"><b>最近练习</b></div>
      <el-table :data="s.recent" empty-text="还没有练习记录，去题库练几道吧！">
        <el-table-column prop="bankName" label="题库" />
        <el-table-column label="模式" width="100">
          <template #default="{ row }">{{ modeName(row.mode) }}</template>
        </el-table-column>
        <el-table-column prop="totalCount" label="题数" width="80" />
        <el-table-column prop="correctCount" label="答对" width="80" />
        <el-table-column label="得分" width="100">
          <template #default="{ row }"><el-tag :type="row.score >= 60 ? 'success' : 'danger'">{{ row.score }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="createdAt" label="时间" width="180" />
      </el-table>
    </div>

    <el-dialog v-model="renameDlg" title="重命名题库" width="420px">
      <el-input v-model="renameName" maxlength="60" show-word-limit placeholder="题库名称" />
      <template #footer>
        <el-button @click="renameDlg = false">取消</el-button>
        <el-button type="primary" :loading="renaming" @click="doRename">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { EditPen } from '@element-plus/icons-vue';
import api from '../api';
import { useUserStore } from '../store';
import EmptyState from '../components/EmptyState.vue';

const store = useUserStore();
const s = reactive({ practiceSessions: 0, correctRate: 0, dueCount: 0, avgExamScore: 0, banks: 0, questions: 0, masteredCount: 0, uncertainCount: 0, uncertainDue: 0, recent: [] as any[] });
const d = reactive({ domains: [] as any[], trend: [] as any[], totals: null as any });
const caseSummary = reactive({ pendingReview: 0, byType: [] as Array<{ name: string; count: number }> });
const bankCards = ref<any[]>([]);
const cardsLoading = ref(true);
const modeName = (m: string) => ({ random: '随机练习', sequential: '顺序练习', recite: '背题模式', wrong: '错题练习' }[m] || m);
const rateColor = (r: number | null) => (r == null ? '#c0c4cc' : r < 60 ? '#f56c6c' : r < 80 ? '#e6a23c' : '#67c23a');
const canRename = (c: any) => store.isAdmin || store.user?.id === c.ownerId;
const fmtTime = (t: string) => String(t).slice(5, 16).replace('T', ' ');

// 岗位分组：组间按组内最近学习时间倒序（最近在学的岗位在前），空科目归「未分类」
const postGroups = computed(() => {
  const map = new Map<string, any[]>();
  for (const c of bankCards.value) {
    const post = (c.subject || '').trim() || '未分类';
    if (!map.has(post)) map.set(post, []);
    map.get(post)!.push(c);
  }
  return [...map.entries()].map(([post, banks]) => ({
    post,
    banks,
    lastAt: banks.reduce((m, b) => (b.lastStudiedAt && b.lastStudiedAt > m ? b.lastStudiedAt : m), ''),
  })).sort((a, b) => (b.lastAt || '').localeCompare(a.lastAt || ''));
});

async function loadCards() {
  cardsLoading.value = true;
  try { bankCards.value = await api.get('/stats/bank-cards'); } finally { cardsLoading.value = false; }
  // 架构师岗位含案例/论文专项题库，即使没有普通题库也保留其岗位选择
  const cur = store.currentPost;
  if (cur && cur !== '系统架构设计师' && !postGroups.value.some(g => g.post === cur)) store.setCurrentPost(null);
}

async function load() {
  const params = store.currentPost ? { subject: store.currentPost } : {};
  Object.assign(s, await api.get('/stats/dashboard', { params }));
  try { Object.assign(d, await api.get('/stats/domains', { params })); } catch { /* 知识域统计失败不阻塞仪表盘 */ }
  try { Object.assign(caseSummary, await api.get('/cases/mistakes/summary')); } catch { /* 案例统计失败不阻塞仪表盘 */ }
}

/** 选择当前岗位（再点同岗位取消，回全局）：总览按岗位口径刷新，考试线随岗位派生 */
function selectPost(post: string) {
  store.setCurrentPost(store.currentPost === post ? null : post);
  load();
}

const renameDlg = ref(false);
const renameName = ref('');
const renaming = ref(false);
const renameTarget = ref<any>(null);
function openRename(c: any) {
  renameName.value = c.name;
  renameTarget.value = c;
  renameDlg.value = true;
}
async function doRename() {
  const name = renameName.value.trim();
  if (!name) return ElMessage.warning('请输入题库名称');
  renaming.value = true;
  try {
    await api.patch(`/banks/${renameTarget.value.id}`, { name });
    ElMessage.success('已重命名');
    renameDlg.value = false;
    await loadCards();
  } finally { renaming.value = false; }
}

onMounted(async () => {
  await loadCards();
  await load();
});
</script>

<style scoped>
/* 岗位分组：组头为选择层级，组内卡片为试题级信息 */
.post-group { margin-bottom: 14px; }
.post-head { display: flex; align-items: baseline; gap: 10px; padding: 6px 10px; margin-bottom: 8px; border-left: 3px solid var(--el-border-color); border-radius: 4px; cursor: pointer; transition: border-color .2s, background .2s; }
.post-head:hover { background: var(--el-fill-color-light); }
.post-head.active { border-left-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.post-name { font-size: 15px; font-weight: 600; }
.bank-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
.bank-card { border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 12px 14px; transition: border-color .2s; }
.post-head.active .bank-card { border-color: var(--el-color-primary-light-5); }
.bank-card-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
.bank-card-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bank-card-edit { margin-left: auto; color: var(--el-text-color-secondary); flex-shrink: 0; cursor: pointer; }
.bank-card-edit:hover { color: var(--el-color-primary); }
.bar-track { flex: 1; height: 8px; border-radius: 4px; background: #f0f2f5; overflow: hidden; }
.bar { height: 100%; border-radius: 4px; transition: width 0.3s; }
.trend-row { gap: 10px; align-items: flex-end; }
.trend-col { flex: 1; text-align: center; min-width: 0; }
.trend-val { font-size: 12px; color: #606266; height: 18px; }
.trend-bars { height: 72px; display: flex; align-items: flex-end; justify-content: center; }
.trend-bar { width: 55%; max-width: 34px; border-radius: 3px 3px 0 0; transition: height 0.3s; }
.trend-n { font-size: 12px; color: #909399; }
.trend-date { font-size: 12px; color: #c0c4cc; }
.case-review-row { align-items: center; }
.case-review-count { min-width: 150px; padding-right: 18px; border-right: 1px solid #ebeef5; }
.case-review-count b { font-size: 28px; margin: 0 10px; }
.case-tag { margin-right: 8px; margin-bottom: 6px; }
</style>
