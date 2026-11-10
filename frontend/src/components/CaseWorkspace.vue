<template>
  <div class="page">
    <!-- 阶段1：案例列表 -->
    <div v-if="stage === 'list'" class="card" style="max-width:1120px;margin:0 auto">
      <div class="between mb">
        <div><b>案例分析工作台</b><span class="text-muted" style="margin-left:12px">选择案例开始限时训练</span></div>
        <div class="flex gap"><el-button @click="openMistakes">案例错因本</el-button><el-button @click="openHistory()">我的作答记录</el-button></div>
      </div>
      <el-table :data="cases" empty-text="暂无案例题" v-loading="loading">
        <el-table-column prop="title" label="案例标题" min-width="200" />
        <el-table-column prop="knowledgeDomain" label="知识域" width="120" />
        <el-table-column label="限时" width="80"><template #default="{ row }">{{ row.totalTimeMinutes }}分</template></el-table-column>
        <el-table-column label="难度" width="80"><template #default="{ row }">★{{ row.difficulty }}</template></el-table-column>
        <el-table-column label="子问题" width="80"><template #default="{ row }">{{ row.subQuestionCount }}题</template></el-table-column>
        <el-table-column label="总分" width="80"><template #default="{ row }">{{ row.maxScore }}分</template></el-table-column>
        <el-table-column label="最近作答" min-width="170">
          <template #default="{ row }">
            <template v-if="row.latestRecord">
              <el-tag size="small" :type="statusTagType(row.latestRecord.status)">{{ statusText(row.latestRecord.status) }}</el-tag>
              <span class="record-summary">{{ scoreText(row.latestRecord) }} · 共 {{ row.attemptCount }} 次</span>
            </template>
            <span v-else class="text-muted">尚未作答</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="190">
          <template #default="{ row }">
            <el-button v-if="row.attemptCount" size="small" @click="openHistory(row.id)">历史</el-button>
            <el-button size="small" type="primary" @click="startCase(row)">开始分析</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination v-if="total > pageSize" v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadCases" class="mt" />
    </div>

    <!-- 我的案例作答记录 -->
    <div v-else-if="stage === 'history'" class="card" style="max-width:1120px;margin:0 auto">
      <div class="between mb">
        <div class="flex gap"><el-button size="small" @click="stage = 'list'">返回案例</el-button><b>我的作答记录</b></div>
        <div class="flex gap">
          <el-button @click="openMistakes">案例错因本</el-button>
          <el-select v-model="historyCaseId" clearable placeholder="全部案例" style="width:220px" @change="resetHistoryPage">
            <el-option v-for="item in cases" :key="item.id" :label="item.title" :value="item.id" />
          </el-select>
          <el-select v-model="historyStatus" clearable placeholder="全部状态" style="width:130px" @change="resetHistoryPage">
            <el-option label="进行中" value="in_progress" />
            <el-option label="已提交" value="submitted" />
            <el-option label="已复盘" value="reviewed" />
          </el-select>
          <el-select v-model="historyMissedType" clearable placeholder="全部遗漏类型" style="width:150px" @change="resetHistoryPage">
            <el-option v-for="type in MISSED_TYPES" :key="type" :label="type" :value="type" />
          </el-select>
        </div>
      </div>
      <el-table :data="historyRecords" empty-text="暂无作答记录" v-loading="historyLoading">
        <el-table-column prop="caseTitle" label="案例" min-width="220" />
        <el-table-column label="次数" width="80"><template #default="{ row }">第 {{ row.attemptNumber }} 次</template></el-table-column>
        <el-table-column label="状态" width="100"><template #default="{ row }"><el-tag size="small" :type="statusTagType(row.status)">{{ statusText(row.status) }}</el-tag></template></el-table-column>
        <el-table-column label="得分" width="100"><template #default="{ row }">{{ scoreText(row) }}</template></el-table-column>
        <el-table-column label="用时" width="110"><template #default="{ row }">{{ formatTime(row.usedSeconds) }}</template></el-table-column>
        <el-table-column label="时间" min-width="160"><template #default="{ row }">{{ formatDate(row.submittedAt || row.createdAt) }}</template></el-table-column>
        <el-table-column label="操作" width="240">
          <template #default="{ row }">
            <el-button size="small" type="primary" link @click="openRecord(row.recordId)">查看详情</el-button>
            <el-button v-if="row.status === 'submitted'" size="small" type="warning" link @click="continueReview(row.recordId)">继续复盘</el-button>
            <el-button size="small" type="success" link @click="redoCase(row.caseId)">再练一次</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination v-if="historyTotal > pageSize" v-model:current-page="historyPage" :page-size="pageSize" :total="historyTotal" layout="prev, pager, next" @current-change="loadHistory" class="mt" />
    </div>

    <!-- 案例错因本 -->
    <div v-else-if="stage === 'mistakes'" class="card" style="max-width:1120px;margin:0 auto" v-loading="mistakesLoading">
      <div class="between mb">
        <div class="flex gap"><el-button size="small" @click="stage = 'history'">返回记录</el-button><b>案例错因本</b></div>
        <el-button size="small" @click="loadMistakes">刷新</el-button>
      </div>
      <el-alert title="这里统计的是你在案例复盘中主动标记的遗漏，不是客观题错误率或考试命中概率。" type="info" :closable="false" class="mb" />
      <template v-if="mistakeSummary">
        <div class="flex gap mb">
          <div class="mistake-stat"><div class="text-muted">已复盘记录</div><b>{{ mistakeSummary.totalReviewedRecords }}</b></div>
          <div class="mistake-stat"><div class="text-muted">存在遗漏的记录</div><b>{{ mistakeSummary.recordsWithMisses }}</b></div>
          <div class="mistake-stat"><div class="text-muted">遗漏标记总数</div><b>{{ mistakeSummary.totalMissMarks }}</b></div>
        </div>
        <div class="mistake-grids mb">
          <div>
            <b>按遗漏类型</b>
            <el-table :data="mistakeSummary.byType" size="small" empty-text="暂无遗漏标记" class="mt">
              <el-table-column prop="name" label="类型" /><el-table-column prop="count" label="次数" width="70" />
            </el-table>
          </div>
          <div>
            <b>按知识域</b>
            <el-table :data="mistakeSummary.byDomain" size="small" empty-text="暂无知识域数据" class="mt">
              <el-table-column prop="name" label="知识域" /><el-table-column prop="count" label="次数" width="70" />
            </el-table>
          </div>
          <div>
            <b>按案例</b>
            <el-table :data="mistakeSummary.byCase" size="small" empty-text="暂无案例数据" class="mt">
              <el-table-column prop="caseTitle" label="案例" min-width="150" />
              <el-table-column prop="count" label="次数" width="65" />
              <el-table-column label="操作" width="70"><template #default="{ row }"><el-button type="success" link size="small" :disabled="!row.available" @click="redoCase(row.caseId)">二刷</el-button></template></el-table-column>
            </el-table>
          </div>
        </div>
        <b>子问题遗漏明细</b>
        <el-table :data="mistakeSummary.details" empty-text="完成案例复盘并标记遗漏类型后，这里会形成错因记录" class="mt">
          <el-table-column prop="caseTitle" label="案例" min-width="180" />
          <el-table-column label="子问题" width="85"><template #default="{ row }">问题 {{ row.subQuestionIndex }}</template></el-table-column>
          <el-table-column prop="question" label="题目" min-width="220" show-overflow-tooltip />
          <el-table-column label="遗漏类型" min-width="190"><template #default="{ row }"><el-tag v-for="type in row.missedTypes" :key="type" size="small" type="warning" class="tag-gap">{{ type }}</el-tag></template></el-table-column>
          <el-table-column label="操作" width="150"><template #default="{ row }"><el-button type="primary" link size="small" @click="openRecord(row.recordId)">看复盘</el-button><el-button type="success" link size="small" :disabled="!row.available" @click="redoCase(row.caseId)">二刷</el-button></template></el-table-column>
        </el-table>
      </template>
    </div>

    <!-- 历史记录只读详情 -->
    <div v-else-if="stage === 'detail' && recordDetail" class="card" style="max-width:960px;margin:0 auto" v-loading="detailLoading">
      <div class="between mb">
        <div class="flex gap"><el-button size="small" @click="returnFromDetail">返回</el-button><b>{{ recordDetail.title }}</b></div>
        <div class="flex gap">
          <el-button v-if="recordDetail.status === 'submitted'" size="small" type="primary" @click="continueReview(recordDetail.recordId)">继续复盘</el-button>
          <el-tag :type="statusTagType(recordDetail.status)">{{ statusText(recordDetail.status) }}</el-tag>
        </div>
      </div>
      <div class="text-muted mb">
        第 {{ recordDetail.attemptNumber }} 次 · {{ scoreText(recordDetail) }} · 用时 {{ formatTime(recordDetail.usedSeconds) }} · {{ formatDate(recordDetail.submittedAt || recordDetail.createdAt) }}
      </div>
      <div class="case-bg q-content mb">{{ recordDetail.background }}</div>
      <el-alert v-if="recordDetail.status === 'in_progress'" title="本次作答尚未提交，参考得分点将在提交后显示。" type="info" :closable="false" class="mb" />
      <div v-for="sq in recordDetail.subQuestions" :key="sq.index" class="review-item mb">
        <div class="between mb"><b>问题 {{ sq.index }}（{{ sq.maxScore }} 分）</b><span v-if="reviewFor(sq.index)" class="text-muted">自评 {{ reviewFor(sq.index)?.score }} 分</span></div>
        <div class="q-content mb">{{ sq.question }}</div>
        <div class="answer-box mb"><div class="text-muted mb"><b>我的作答</b></div><div class="q-content">{{ answerFor(sq.index) || '（未作答）' }}</div></div>
        <template v-if="sq.referencePoints">
          <div class="mb"><b>参考得分点</b></div>
          <div v-for="(point, pi) in sq.referencePoints" :key="pi" class="point-row">
            <el-tag size="small" :type="reviewFor(sq.index)?.scoredPoints.includes(pi) ? 'success' : 'info'">{{ pi + 1 }}</el-tag>
            <span>{{ point }}</span>
          </div>
        </template>
        <div v-if="reviewFor(sq.index)?.missedTypes.length" class="mt">
          <span class="text-muted">遗漏类型：</span>
          <el-tag v-for="type in reviewFor(sq.index)?.missedTypes" :key="type" size="small" type="warning" class="tag-gap">{{ type }}</el-tag>
        </div>
        <div v-else-if="recordDetail.status !== 'in_progress'" class="text-muted mt">本题尚未填写复盘信息。</div>
      </div>
      <div class="review-item">
        <div class="between mb"><b>AI 辅助点评</b><el-tag v-if="recordDetail.aiAnalysis" type="warning" size="small">AI 生成 · {{ recordDetail.aiAnalysis.model || '未知模型' }}</el-tag></div>
        <template v-if="recordDetail.aiAnalysis">
          <div class="text-muted mb" style="font-size:12px">生成于 {{ formatDate(recordDetail.aiAnalysis.generatedAt) }}。以下内容仅供参考，不作为最终成绩；打开本页不会重新请求 AI。</div>
          <div class="q-content mb">{{ recordDetail.aiAnalysis.analysis?.summary || '暂无整体评价' }}</div>
          <div v-for="item in (recordDetail.aiAnalysis.analysis?.subQuestions || [])" :key="item.index" class="ai-sub mb">
            <b>问题 {{ item.index }}（建议 {{ item.suggestedScore }} 分）</b>
            <div v-if="item.hitPoints?.length" class="mt"><span class="text-muted">命中：</span>{{ item.hitPoints.join('；') }}</div>
            <div v-if="item.missedPoints?.length" class="mt"><span class="text-muted">遗漏：</span>{{ item.missedPoints.join('；') }}</div>
            <div v-if="item.suggestion" class="mt"><span class="text-muted">建议：</span>{{ item.suggestion }}</div>
          </div>
        </template>
        <div v-else>
          <el-empty description="本次记录尚无 AI 点评" :image-size="70" />
          <div v-if="recordDetail.status !== 'in_progress'" class="center-actions">
            <el-button type="primary" :loading="aiLoading" @click="addHistoricalAiAnalysis">补充 AI 点评</el-button>
            <div class="text-muted mt" style="font-size:12px">仅在你主动确认后调用 AI；生成后作为历史结果保存，不提供静默覆盖。</div>
          </div>
        </div>
      </div>
    </div>

    <!-- 阶段2：限时作答 -->
    <div v-else-if="stage === 'work'" class="card" style="max-width:960px;margin:0 auto">
      <div class="between mb">
        <div class="flex gap">
          <el-button size="small" @click="exitWork">返回</el-button>
          <b>{{ cur.title }}</b>
        </div>
        <div class="flex gap">
          <el-tag :type="left < 300 ? 'danger' : 'primary'" effect="plain" size="large">{{ mm }}:{{ ss }}</el-tag>
          <el-button type="primary" :loading="submitting" @click="doSubmit(false)">提交分析</el-button>
        </div>
      </div>
      <div class="text-muted mb">第 {{ cur.attemptNumber }} 次作答 · 限时 {{ cur.totalTimeMinutes }} 分钟</div>
      <div class="case-bg q-content mb">{{ cur.background }}</div>
      <div v-for="sq in cur.subQuestions" :key="sq.index" class="sub-q mb">
        <div class="flex between mb">
          <b>问题 {{ sq.index }}（{{ sq.maxScore }} 分）</b>
          <div class="flex gap">
            <el-tooltip content="拿不准的子问题会进入「待回看」清单，可随时取消标记" placement="left">
              <el-button size="small" :type="uncertainSubs[sq.index] ? 'warning' : 'default'" :plain="!uncertainSubs[sq.index]" @click="uncertainSubs[sq.index] = !uncertainSubs[sq.index]">
                {{ uncertainSubs[sq.index] ? '✓ 已标拿不准' : '标记拿不准' }}
              </el-button>
            </el-tooltip>
            <el-tag size="small" type="info">{{ sq.maxScore }}分</el-tag>
          </div>
        </div>
        <div class="q-content mb">{{ sq.question }}</div>
        <el-input v-model="answers[sq.index]" type="textarea" :rows="8" placeholder="输入你的分析……" />
      </div>
    </div>

    <!-- 阶段3：复盘 -->
    <div v-else-if="stage === 'review'" class="card" style="max-width:960px;margin:0 auto">
      <div class="between mb">
        <div class="flex gap">
          <el-button size="small" @click="leaveReview">返回</el-button>
          <b>{{ cur.title }}</b>
        </div>
        <el-button size="small" @click="loadCompare">查看历史</el-button>
      </div>
      <div class="text-muted mb">用时 {{ formatTime(usedSecondsResult) }} · 满分 {{ maxScoreResult }} 分</div>
      <el-alert v-if="reviewReadOnly" title="本次复盘已保存，历史内容为只读，不能重复覆盖。" type="success" :closable="false" class="mb" />
      <el-tabs>
        <el-tab-pane label="得分点复盘">
          <div v-for="(sq, qi) in subQuestionsFull" :key="sq.index" class="review-item mb">
            <div class="flex between mb">
              <b>问题 {{ sq.index }}（{{ sq.maxScore }} 分）</b>
              <div class="flex gap">
                <span class="text-muted">得分</span>
                <el-input-number v-model="reviewForm[qi].score" :min="0" :max="sq.maxScore" size="small" :disabled="reviewReadOnly" />
              </div>
            </div>
            <div class="q-content mb">{{ sq.question }}</div>
            <div class="answer-box mb">
              <div class="text-muted" style="margin-bottom:4px"><b>我的作答：</b></div>
              <div class="q-content">{{ getAnswer(sq.index) || '（未作答）' }}</div>
            </div>
            <div style="margin-bottom:6px"><b>参考得分点（勾选命中的）：</b></div>
            <el-checkbox-group v-model="reviewForm[qi].scoredPoints" :disabled="reviewReadOnly">
              <div v-for="(point, pi) in sq.referencePoints" :key="pi" style="margin-bottom:4px">
                <el-checkbox :label="pi">{{ pi + 1 }}. {{ point }}</el-checkbox>
              </div>
            </el-checkbox-group>
            <div style="margin:8px 0 4px"><b>遗漏类型：</b></div>
            <el-checkbox-group v-model="reviewForm[qi].missedTypes" :disabled="reviewReadOnly">
              <el-checkbox v-for="t in MISSED_TYPES" :key="t" :label="t" style="margin-right:12px">{{ t }}</el-checkbox>
            </el-checkbox-group>
          </div>
          <el-button v-if="!reviewReadOnly" type="primary" :loading="reviewSaving" @click="saveReview" class="mt">保存复盘</el-button>
        </el-tab-pane>
        <el-tab-pane label="AI 辅助分析">
          <div v-if="aiResult" class="ai-analysis">
            <el-tag type="warning" size="small" class="mb">AI 辅助 · {{ aiResult.model }} · {{ aiResult.generatedAt?.slice(0, 16).replace('T', ' ') }}</el-tag>
            <div class="text-muted mb" style="font-size:12px">以下内容由 AI 生成，仅供参考，不作为最终成绩。</div>
            <div class="q-content mb">{{ aiResult.analysis?.summary || '' }}</div>
            <div v-for="sq in (aiResult.analysis?.subQuestions || [])" :key="sq.index" class="ai-sub mb">
              <b>问题 {{ sq.index }}（建议 {{ sq.suggestedScore }} 分）</b>
              <div v-if="sq.hitPoints?.length" class="mt">
                <span class="text-muted">命中：</span>
                <el-tag v-for="(p, i) in sq.hitPoints" :key="i" type="success" size="small" style="margin-right:4px;margin-bottom:4px">{{ p }}</el-tag>
              </div>
              <div v-if="sq.missedPoints?.length" class="mt">
                <span class="text-muted">遗漏：</span>
                <el-tag v-for="(p, i) in sq.missedPoints" :key="i" type="danger" size="small" style="margin-right:4px;margin-bottom:4px">{{ p }}</el-tag>
              </div>
              <div v-if="sq.suggestion" class="text-muted mt">{{ sq.suggestion }}</div>
            </div>
          </div>
          <div v-else>
            <el-button type="primary" :loading="aiLoading" @click="getAiAnalysis">获取 AI 分析</el-button>
            <div class="text-muted mt">AI 分析仅供参考，不作为最终成绩。需在 AI 助手页配置 API Key。</div>
          </div>
        </el-tab-pane>
      </el-tabs>
    </div>

    <!-- 阶段4：历史比较 -->
    <div v-else-if="stage === 'compare'" class="card" style="max-width:960px;margin:0 auto">
      <div class="between mb">
        <div class="flex gap"><el-button size="small" @click="stage = 'review'">返回</el-button><b>作答历史</b></div>
      </div>
      <el-table :data="compareRecords" empty-text="暂无作答记录">
        <el-table-column label="第N次" width="80"><template #default="{ row }">第 {{ row.attemptNumber }} 次</template></el-table-column>
        <el-table-column label="状态" width="100"><template #default="{ row }"><el-tag size="small" :type="row.status === 'reviewed' ? 'success' : 'info'">{{ statusText(row.status) }}</el-tag></template></el-table-column>
        <el-table-column label="得分" width="100"><template #default="{ row }">{{ row.totalScore }} / {{ row.maxScore }}</template></el-table-column>
        <el-table-column label="用时" width="100"><template #default="{ row }">{{ formatTime(row.usedSeconds) }}</template></el-table-column>
        <el-table-column label="提交时间" min-width="160"><template #default="{ row }">{{ row.submittedAt?.slice(0, 16).replace('T', ' ') || '-' }}</template></el-table-column>
        <el-table-column label="遗漏类型" min-width="200"><template #default="{ row }"><el-tag v-for="(t, i) in row.missedTypes" :key="i" size="small" type="warning" style="margin-right:4px;margin-bottom:4px">{{ t }}</el-tag><span v-if="!row.missedTypes?.length" class="text-muted">-</span></template></el-table-column>
        <el-table-column label="操作" width="90"><template #default="{ row }"><el-button size="small" type="primary" link @click="openRecord(row.recordId)">查看详情</el-button></template></el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';
import { useUserStore } from '../store';

const MISSED_TYPES = ['知识不会', '约束遗漏', '质量属性遗漏', '方案无取舍', '表达不准确', '时间不足'];
const pageSize = 10;

type CaseStatus = 'in_progress' | 'submitted' | 'reviewed';
interface RecordSummary {
  recordId: number;
  caseId: number;
  caseTitle: string;
  attemptNumber: number;
  status: CaseStatus;
  totalScore: number;
  maxScore: number;
  usedSeconds: number;
  submittedAt: string | null;
  createdAt: string;
  missedTypes?: string[];
}
interface CaseListItem {
  id: number;
  title: string;
  knowledgeDomain: string;
  totalTimeMinutes: number;
  difficulty: number;
  subQuestionCount: number;
  maxScore: number;
  attemptCount: number;
  latestRecord: RecordSummary | null;
}
interface CaseSubQuestion {
  index: number;
  question: string;
  maxScore: number;
  referencePoints?: string[];
}
interface CaseAnswer { subQuestionIndex: number; userAnswer: string }
interface CaseReview { subQuestionIndex: number; score: number; scoredPoints: number[]; missedTypes: string[] }
interface AiSubQuestion { index: number; suggestedScore: number; hitPoints?: string[]; missedPoints?: string[]; suggestion?: string }
interface StoredAiAnalysis {
  model: string;
  generatedAt: string;
  analysis?: { summary?: string; subQuestions?: AiSubQuestion[] };
}
interface CaseRecordDetail {
  recordId: number;
  caseId: number;
  title: string;
  background: string;
  attemptNumber: number;
  status: CaseStatus;
  totalScore: number;
  maxScore: number;
  usedSeconds: number;
  submittedAt: string | null;
  createdAt: string;
  subQuestions: CaseSubQuestion[];
  answers: CaseAnswer[];
  review: CaseReview[];
  aiAnalysis: StoredAiAnalysis | null;
}
interface MistakeCount { name: string; count: number }
interface MistakeCaseCount { caseId: number; caseTitle: string; count: number; available: boolean }
interface MistakeDetail {
  recordId: number;
  caseId: number;
  caseTitle: string;
  knowledgeDomain: string;
  subQuestionIndex: number;
  question: string;
  missedTypes: string[];
  submittedAt: string | null;
  available: boolean;
}
interface CaseMistakeSummary {
  pendingReview: number;
  totalReviewedRecords: number;
  recordsWithMisses: number;
  totalMissMarks: number;
  byType: MistakeCount[];
  byDomain: MistakeCount[];
  byCase: MistakeCaseCount[];
  details: MistakeDetail[];
}

const stage = ref<'list' | 'history' | 'mistakes' | 'detail' | 'work' | 'review' | 'compare'>('list');
const loading = ref(false);
const submitting = ref(false);
/** 需求2：子问题「拿不准」标记（交卷时随 uncertainSubIndexes 提交） */
const uncertainSubs = ref<Record<number, boolean>>({});
const reviewSaving = ref(false);
const aiLoading = ref(false);
const reviewStatus = ref<CaseStatus>('submitted');
const reviewReturnStage = ref<'list' | 'history'>('list');
const reviewReadOnly = computed(() => reviewStatus.value === 'reviewed');

// 列表
const cases = ref<CaseListItem[]>([]);
const total = ref(0);
const page = ref(1);

// 作答
const cur = ref<any>({});
let recordId = 0;
let caseId = 0;
const answers = ref<Record<number, string>>({});
const usedSeconds = ref(0);
let timer: any = null;
const totalTimeSeconds = computed(() => (cur.value.totalTimeMinutes || 45) * 60);
const left = computed(() => Math.max(0, totalTimeSeconds.value - usedSeconds.value));
const mm = computed(() => String(Math.floor(left.value / 60)).padStart(2, '0'));
const ss = computed(() => String(left.value % 60).padStart(2, '0'));

// 复盘
const subQuestionsFull = ref<any[]>([]);
const answersResult = ref<any[]>([]);
const reviewForm = ref<any[]>([]);
const maxScoreResult = ref(0);
const usedSecondsResult = ref(0);
const aiResult = ref<any>(null);

// 比较
const compareRecords = ref<RecordSummary[]>([]);
const historyRecords = ref<RecordSummary[]>([]);
const historyTotal = ref(0);
const historyPage = ref(1);
const historyCaseId = ref<number | undefined>();
const historyStatus = ref<CaseStatus | undefined>();
const historyMissedType = ref<string | undefined>();
const historyLoading = ref(false);
const recordDetail = ref<CaseRecordDetail | null>(null);
const detailLoading = ref(false);
const detailReturnStage = ref<'history' | 'mistakes'>('history');
const mistakeSummary = ref<CaseMistakeSummary | null>(null);
const mistakesLoading = ref(false);
const route = useRoute();
const userStore = useUserStore();

onMounted(async () => {
  timer = setInterval(() => usedSeconds.value++, 1000);
  await loadCases();
  if (route.query.view === 'mistakes') await openMistakes();
  else if (route.query.view === 'history') {
    historyStatus.value = route.query.status === 'submitted' ? 'submitted' : undefined;
    historyPage.value = 1;
    stage.value = 'history';
    await loadHistory();
  }
});
onBeforeUnmount(() => clearInterval(timer));

watch(left, (v) => { if (v <= 0 && stage.value === 'work') doSubmit(true); });

async function loadCases() {
  loading.value = true;
  try {
    // 「我的考试」按当前考试线过滤（TASK-023）；进入某题训练后按 id 取详情，不受此过滤影响
    const r = await api.get('/cases', { params: { page: page.value, pageSize, subject: userStore.currentExam } });
    cases.value = r.items; total.value = r.total;
  } finally { loading.value = false; }
}

async function startCase(row: CaseListItem) {
  await startCaseById(row.id);
}

async function startCaseById(id: number) {
  caseId = id;
  const r = await api.post(`/cases/${id}/start`);
  recordId = r.recordId;
  cur.value = r;
  answers.value = {};
  uncertainSubs.value = {};
  for (const sq of r.subQuestions) answers.value[sq.index] = '';
  // 复用未提交记录时，按服务端 startedAt 续算已用时间，避免重进后计时器重置为满额
  const elapsed = r.startedAt ? Math.round((Date.now() - new Date(r.startedAt).getTime()) / 1000) : 0;
  usedSeconds.value = Math.max(0, elapsed);
  stage.value = 'work';
}

function exitWork() {
  ElMessageBox.confirm('退出后本次作答不会保存，确定退出吗？', '提示', { type: 'warning' })
    .then(() => { stage.value = 'list'; })
    .catch(() => {});
}

async function doSubmit(auto: boolean) {
  if (!auto) {
    try { await ElMessageBox.confirm('确定提交本次案例分析吗？', '提示', { type: 'warning' }); }
    catch { return; }
  }
  submitting.value = true;
  try {
    const r = await api.post(`/cases/records/${recordId}/submit`, {
      answers: cur.value.subQuestions.map((sq: any) => ({
        subQuestionIndex: sq.index, userAnswer: answers.value[sq.index] || '',
      })),
      uncertainSubIndexes: Object.keys(uncertainSubs.value).filter(k => uncertainSubs.value[Number(k)]).map(Number),
    });
    subQuestionsFull.value = r.subQuestions;
    answersResult.value = r.answers;
    maxScoreResult.value = r.maxScore;
    usedSecondsResult.value = r.usedSeconds;
    reviewForm.value = r.subQuestions.map((sq: any) => ({
      subQuestionIndex: sq.index, scoredPoints: [] as number[], score: 0, missedTypes: [] as string[],
    }));
    aiResult.value = null;
    reviewStatus.value = 'submitted';
    reviewReturnStage.value = 'list';
    stage.value = 'review';
    ElMessage.success('提交成功，请进行复盘');
  } finally { submitting.value = false; }
}

function getAnswer(idx: number): string {
  const a = answersResult.value.find((x: any) => x.subQuestionIndex === idx);
  return a?.userAnswer || '';
}

async function saveReview() {
  if (reviewReadOnly.value) return;
  reviewSaving.value = true;
  try {
    const r = await api.post(`/cases/records/${recordId}/review`, { review: reviewForm.value });
    reviewStatus.value = 'reviewed';
    ElMessage.success(`复盘已保存，得分 ${r.totalScore} / ${r.maxScore}`);
  } finally { reviewSaving.value = false; }
}

async function getAiAnalysis() {
  aiLoading.value = true;
  try {
    const r = await api.post(`/cases/records/${recordId}/ai-analysis`);
    aiResult.value = r;
    ElMessage.success('AI 分析完成');
  } finally { aiLoading.value = false; }
}

async function loadCompare() {
  const r = await api.get(`/cases/${caseId}/records`);
  compareRecords.value = r.items;
  stage.value = 'compare';
}

async function openHistory(caseFilter?: number) {
  historyCaseId.value = caseFilter;
  historyStatus.value = undefined;
  historyMissedType.value = undefined;
  historyPage.value = 1;
  stage.value = 'history';
  await loadHistory();
}

async function loadHistory() {
  historyLoading.value = true;
  try {
    const r = await api.get('/cases/records', {
      params: {
        page: historyPage.value,
        pageSize,
        caseId: historyCaseId.value,
        status: historyStatus.value,
        missedType: historyMissedType.value,
        subject: userStore.currentExam,
      },
    });
    historyRecords.value = r.items;
    historyTotal.value = r.total;
  } finally { historyLoading.value = false; }
}

function resetHistoryPage() {
  historyPage.value = 1;
  loadHistory();
}

async function openRecord(id: number) {
  detailReturnStage.value = stage.value === 'mistakes' ? 'mistakes' : 'history';
  detailLoading.value = true;
  try {
    recordDetail.value = await api.get(`/cases/records/${id}`);
    stage.value = 'detail';
  } finally { detailLoading.value = false; }
}

function returnFromDetail() {
  stage.value = detailReturnStage.value;
}

async function openMistakes() {
  stage.value = 'mistakes';
  await loadMistakes();
}

async function loadMistakes() {
  mistakesLoading.value = true;
  try {
    mistakeSummary.value = await api.get('/cases/mistakes/summary');
  } finally { mistakesLoading.value = false; }
}

async function redoCase(id: number) {
  await startCaseById(id);
}

async function continueReview(id: number) {
  detailLoading.value = true;
  try {
    const detail: CaseRecordDetail = await api.get(`/cases/records/${id}`);
    if (detail.status !== 'submitted') {
      ElMessage.info(detail.status === 'reviewed' ? '本次复盘已经完成，可在详情中只读查看' : '请先提交案例作答');
      return;
    }
    recordId = detail.recordId;
    caseId = detail.caseId;
    cur.value = { title: detail.title };
    subQuestionsFull.value = detail.subQuestions;
    answersResult.value = detail.answers;
    maxScoreResult.value = detail.maxScore;
    usedSecondsResult.value = detail.usedSeconds;
    reviewForm.value = detail.subQuestions.map(sq => {
      const stored = detail.review.find(item => item.subQuestionIndex === sq.index);
      return stored
        ? { ...stored, scoredPoints: [...(stored.scoredPoints || [])], missedTypes: [...(stored.missedTypes || [])] }
        : { subQuestionIndex: sq.index, scoredPoints: [] as number[], score: 0, missedTypes: [] as string[] };
    });
    aiResult.value = detail.aiAnalysis;
    reviewStatus.value = detail.status;
    reviewReturnStage.value = 'history';
    stage.value = 'review';
  } finally { detailLoading.value = false; }
}

async function addHistoricalAiAnalysis() {
  if (!recordDetail.value || recordDetail.value.aiAnalysis || recordDetail.value.status === 'in_progress') return;
  try {
    await ElMessageBox.confirm(
      '将调用当前配置的 AI 服务分析这次案例作答，可能产生模型费用。生成结果会保存为历史点评，确认继续吗？',
      '补充 AI 点评',
      { type: 'warning', confirmButtonText: '确认生成', cancelButtonText: '取消' },
    );
  } catch { return; }
  aiLoading.value = true;
  try {
    const result: StoredAiAnalysis = await api.post(`/cases/records/${recordDetail.value.recordId}/ai-analysis`);
    recordDetail.value.aiAnalysis = result;
    ElMessage.success('AI 点评已生成并保存');
  } finally { aiLoading.value = false; }
}

function leaveReview() {
  if (reviewReturnStage.value === 'history') {
    stage.value = 'history';
    loadHistory();
    return;
  }
  stage.value = 'list';
  loadCases();
}

function answerFor(index: number): string {
  return recordDetail.value?.answers.find(item => item.subQuestionIndex === index)?.userAnswer || '';
}

function reviewFor(index: number): CaseReview | undefined {
  return recordDetail.value?.review.find(item => item.subQuestionIndex === index);
}

function formatTime(sec: number): string {
  if (!sec) return '-';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}分${s}秒`;
}

function statusText(s: string): string {
  return ({ in_progress: '进行中', submitted: '已提交', reviewed: '已复盘' } as Record<CaseStatus, string>)[s as CaseStatus] || s;
}

function statusTagType(s: CaseStatus): 'success' | 'warning' | 'info' {
  if (s === 'reviewed') return 'success';
  if (s === 'submitted') return 'warning';
  return 'info';
}

function scoreText(record: Pick<RecordSummary, 'status' | 'totalScore' | 'maxScore'> | Pick<CaseRecordDetail, 'status' | 'totalScore' | 'maxScore'>): string {
  if (record.status === 'in_progress') return '尚未提交';
  if (record.status === 'submitted') return '待复盘';
  return `${record.totalScore} / ${record.maxScore}`;
}

function formatDate(value?: string | null): string {
  if (!value) return '-';
  return value.slice(0, 16).replace('T', ' ');
}
</script>

<style scoped>
.case-bg { background: #f5f7fa; border: 1px solid #e4e7ed; border-radius: 8px; padding: 14px 16px; max-height: 320px; overflow-y: auto; }
.sub-q { border-top: 1px dashed #e4e7ed; padding-top: 14px; }
.review-item { border: 1px solid #ebeef5; border-radius: 8px; padding: 14px 16px; }
.answer-box { background: #f0f9eb; border: 1px solid #b3e19d; border-radius: 8px; padding: 12px 14px; }
.ai-sub { border-left: 3px solid #e6a23c; padding-left: 12px; }
.record-summary { margin-left: 8px; font-size: 13px; }
.point-row { display: flex; align-items: flex-start; gap: 8px; margin: 6px 0; }
.tag-gap { margin-right: 6px; margin-bottom: 4px; }
.center-actions { text-align: center; padding-bottom: 12px; }
.mistake-stat { flex: 1; border: 1px solid #e4e7ed; border-radius: 8px; padding: 14px 16px; }
.mistake-stat b { display: block; font-size: 26px; margin-top: 6px; }
.mistake-grids { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 900px) { .mistake-grids { grid-template-columns: 1fr; } }
</style>
