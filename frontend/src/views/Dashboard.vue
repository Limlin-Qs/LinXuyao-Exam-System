<template>
  <div class="page">
    <!-- 备考岗位清单按账号保存；删除只移除入口，不删除题库或历史 -->
    <div class="card" style="margin-bottom:14px">
      <div class="between mb">
        <div>
          <b>备考岗位</b>
          <span class="text-muted" style="font-size:12px;margin-left:10px">岗位与当前账号绑定，点击岗位可切换统计口径</span>
        </div>
        <el-button type="primary" @click="openAdd">添加岗位</el-button>
      </div>
      <EmptyState v-if="!cardsLoading && !store.studyPostsLoading && !postGroups.length" description="还没有备考岗位，添加后可持续练习同一岗位" action-text="添加岗位" @action="openAdd" />
      <div v-for="g in postGroups" :key="g.id" class="post-group">
        <div class="post-head" :class="{ active: store.currentPost === g.post }" @click="selectPost(g.post)">
          <span class="post-name">{{ g.post }}</span>
          <span class="text-muted" style="font-size:12px">{{ g.banks.length }} 套试题</span>
          <el-button class="post-remove" type="danger" link :loading="removingId === g.id" @click.stop="removePost(g)">移除</el-button>
        </div>
        <div v-if="!g.banks.length" class="post-empty">该岗位暂无普通题库，可前往题库管理创建或解锁。</div>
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
        <div v-if="g.post === ARCHITECT_POST" class="special-links">
          <span class="text-muted">专项题库：</span>
          <el-button link type="primary" @click="$router.push({ path: '/practice', query: { kind: 'case' } })">案例分析</el-button>
          <el-button link type="primary" @click="$router.push({ path: '/practice', query: { kind: 'essay' } })">论文</el-button>
        </div>
      </div>
    </div>

    <el-dialog v-model="addDlg" title="添加备考岗位" width="460px" @closed="newPost = ''">
      <el-select v-model="newPost" style="width:100%" filterable allow-create default-first-option placeholder="选择或输入岗位名称" @keyup.enter="addPost">
        <el-option v-for="post in postOptions" :key="post" :label="post" :value="post" />
      </el-select>
      <div class="text-muted" style="font-size:12px;margin-top:8px">可从已有岗位选择，也可输入自定义岗位；同一岗位重复添加不会生成重复项。</div>
      <template #footer>
        <el-button @click="addDlg = false">取消</el-button>
        <el-button type="primary" :loading="adding" @click="addPost">添加</el-button>
      </template>
    </el-dialog>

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

    <!-- P07 学习计划：本周任务摘要，点击进入学习计划页（加载失败时整卡隐藏，不影响其他卡片） -->
    <div v-if="planWeek.loaded" class="card plan-week-card" style="margin-bottom:14px">
      <div class="flex gap" style="align-items:center">
        <div style="flex:1;min-width:0">
          <div class="mb">
            <b>本周学习计划</b>
            <span class="text-muted" style="font-size:12px;margin-left:8px">
              {{ planWeek.plan ? planWeek.plan.title + ' · ' + planWeek.weekKey : '还没有学习计划' }}
            </span>
          </div>
          <div v-if="planWeek.plan" class="flex" style="align-items:center;gap:8px">
            <div class="bar-track"><div class="bar" :style="{ width: planWeekRate + '%', background: planWeekRate >= 80 ? '#67c23a' : planWeekRate >= 40 ? '#e6a23c' : '#409eff' }"></div></div>
            <span class="text-muted" style="font-size:12px;white-space:nowrap">已完成 {{ planWeek.done }}/{{ planWeek.total }}</span>
          </div>
          <div v-else class="text-muted" style="font-size:13px">创建一份按周组织的备考计划，把半年规划拆成每周任务。</div>
        </div>
        <el-button type="primary" plain @click="$router.push('/study-plan')">{{ planWeek.plan ? '查看计划' : '创建计划' }}</el-button>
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
import { ElMessage, ElMessageBox } from 'element-plus';
import { EditPen } from '@element-plus/icons-vue';
import api from '../api';
import { EXAM_LINES, useUserStore } from '../store';
import EmptyState from '../components/EmptyState.vue';

const ARCHITECT_POST = '系统架构设计师';
const store = useUserStore();
const s = reactive({ practiceSessions: 0, correctRate: 0, dueCount: 0, avgExamScore: 0, banks: 0, questions: 0, masteredCount: 0, uncertainCount: 0, uncertainDue: 0, recent: [] as any[] });
const d = reactive({ domains: [] as any[], trend: [] as any[], totals: null as any });
const caseSummary = reactive({ pendingReview: 0, byType: [] as Array<{ name: string; count: number }> });
// P07 学习计划周摘要：加载失败保持未加载态（整卡隐藏），不阻塞仪表盘
const planWeek = reactive<{ loaded: boolean; plan: any; weekKey: string; total: number; done: number }>({ loaded: false, plan: null, weekKey: '', total: 0, done: 0 });
const planWeekRate = computed(() => (planWeek.total ? Math.round((planWeek.done / planWeek.total) * 100) : 0));
const bankCards = ref<any[]>([]);
const cardsLoading = ref(true);
const modeName = (m: string) => ({ random: '随机练习', sequential: '顺序练习', recite: '背题模式', wrong: '错题练习' }[m] || m);
const rateColor = (r: number | null) => (r == null ? '#c0c4cc' : r < 60 ? '#f56c6c' : r < 80 ? '#e6a23c' : '#67c23a');
const canRename = (c: any) => store.isAdmin || store.user?.id === c.ownerId;
const fmtTime = (t: string) => String(t).slice(5, 16).replace('T', ' ');

// 以账号已添加的岗位为主集合；没有普通题库或专项内容的岗位也保留入口
const postGroups = computed(() => store.studyPosts.map(item => ({
  id: item.id,
  post: item.subject,
  banks: bankCards.value.filter(card => (card.subject || '').trim() === item.subject),
})));
const postOptions = computed(() => {
  const values = new Set<string>(EXAM_LINES);
  bankCards.value.forEach(card => { const subject = (card.subject || '').trim(); if (subject) values.add(subject); });
  return [...values].filter(post => !store.studyPosts.some(item => item.subject === post));
});

async function loadCards() {
  cardsLoading.value = true;
  try { bankCards.value = await api.get('/stats/bank-cards'); } finally { cardsLoading.value = false; }
}

async function load() {
  const params = store.currentPost ? { subject: store.currentPost } : {};
  Object.assign(s, await api.get('/stats/dashboard', { params }));
  try { Object.assign(d, await api.get('/stats/domains', { params })); } catch { /* 知识域统计失败不阻塞仪表盘 */ }
  try { Object.assign(caseSummary, await api.get('/cases/mistakes/summary')); } catch { /* 案例统计失败不阻塞仪表盘 */ }
  try { Object.assign(planWeek, await api.get('/study-plans/week-summary'), { loaded: true }); } catch { /* 学习计划摘要失败不阻塞仪表盘 */ }
}

function selectPost(post: string) {
  store.setCurrentPost(store.currentPost === post ? null : post);
  load();
}

const addDlg = ref(false);
const newPost = ref('');
const adding = ref(false);
const removingId = ref(0);
function openAdd() { addDlg.value = true; }
async function addPost() {
  const subject = newPost.value.trim();
  if (!subject) return ElMessage.warning('请选择或输入岗位名称');
  if (subject.length > 50) return ElMessage.warning('岗位名称不能超过 50 个字符');
  adding.value = true;
  try {
    await store.addStudyPost(subject);
    addDlg.value = false;
    ElMessage.success('已添加备考岗位');
    await load();
  } finally { adding.value = false; }
}
async function removePost(group: { id: number; post: string }) {
  try {
    await ElMessageBox.confirm(`确定移除“${group.post}”吗？只会删除该账号的备考入口，不会删除题库、论文、案例或历史记录。`, '移除备考岗位', { type: 'warning', confirmButtonText: '移除', cancelButtonText: '取消' });
  } catch { return; }
  removingId.value = group.id;
  try {
    await store.removeStudyPost(group.id);
    ElMessage.success('已移除备考岗位，历史记录未受影响');
    await load();
  } finally { removingId.value = 0; }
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
  await Promise.all([loadCards(), store.loadStudyPosts()]);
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
.post-remove { margin-left: auto; }
.post-empty { padding: 4px 12px 10px; color: var(--el-text-color-secondary); font-size: 13px; }
.special-links { display: flex; align-items: center; gap: 4px; margin: 8px 12px 0; font-size: 13px; }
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
