<template>
  <div class="page">
    <div class="flex gap" style="margin-bottom:14px">
      <div class="stat-card" style="background:linear-gradient(135deg,#e6a23c,#ebb563);flex:1">
        <div class="label">我的积分</div><div class="num">{{ summary.points }}</div><div class="icon">⭐</div>
      </div>
      <div class="stat-card" style="background:linear-gradient(135deg,#409eff,#36a3f7);flex:1">
        <div class="label">获得明细条数</div><div class="num">{{ summary.total }}</div><div class="icon">📜</div>
      </div>
      <div class="stat-card" style="background:linear-gradient(135deg,#67c23a,#85ce61);flex:1">
        <div class="label">可兑换题库</div><div class="num">{{ exchangeable.length }}</div><div class="icon">🔓</div>
      </div>
    </div>

    <el-alert type="info" :closable="false" style="margin-bottom:14px"
      title="积分规则（v1）：题目通过审核（人工核实/确认）后，上传者每题 +1 分；同一题终身只发一次，取消核实不回扣。AI 补解析对贡献人免费。"
      description="积分可用于兑换题库解锁（按题库定价扣分）。权益体系为预留扩展点，暂未开放具体权益。" />

    <div class="card" style="margin-bottom:14px">
      <div class="between mb">
        <b>可兑换题库</b>
        <el-button size="small" @click="load">刷新</el-button>
      </div>
      <el-table :data="exchangeable" empty-text="暂无可兑换的题库（题库所有者设置积分定价后会出现在这里）">
        <el-table-column prop="name" label="题库" min-width="180" />
        <el-table-column prop="subject" label="科目" width="130" />
        <el-table-column prop="questionCount" label="题量" width="90" />
        <el-table-column label="兑换价" width="110">
          <template #default="{ row }"><el-tag type="warning">{{ row.exchangePoints }} 分</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="130">
          <template #default="{ row }">
            <el-popconfirm :title="`确定用 ${row.exchangePoints} 积分兑换《${row.name}》？`" @confirm="doExchange(row)">
              <template #reference>
                <el-button size="small" type="primary" :disabled="summary.points < row.exchangePoints">兑换解锁</el-button>
              </template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </el-table>
      <div class="text-muted mt" style="font-size:12px">兑换后该题库对你可见（等同共享库阅读权限），重复兑换不会重复扣分。</div>
    </div>

    <div class="card">
      <div class="mb"><b>积分明细</b></div>
      <DataTable :data="summary.logs" :highlight-cols="['delta']" :text-cols="['createdAt']">
        <template #empty><EmptyState description="暂无积分记录" /></template>
        <el-table-column label="变动" width="100" prop="delta" sortable="custom" :sort-orders="TRI_SORT_ORDERS">
          <template #default="{ row }">
            <el-tag size="small" :type="row.delta > 0 ? 'success' : 'danger'">{{ row.delta > 0 ? '+' : '' }}{{ row.delta }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="reason" label="原因" min-width="240" />
        <el-table-column label="类型" width="140">
          <template #default="{ row }">
            <el-tag size="small" effect="plain">{{ refName(row.refType) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="时间" width="170" prop="createdAt" sortable="custom" :sort-orders="TRI_SORT_ORDERS">
          <template #default="{ row }">{{ String(row.createdAt).replace('T', ' ').slice(0, 19) }}</template>
        </el-table-column>
      </DataTable>
      <div class="flex" style="justify-content:flex-end;margin-top:12px">
        <el-pagination v-model:current-page="page" :page-size="20" :total="summary.total" layout="total, prev, pager, next" @current-change="load" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../api';
import DataTable, { TRI_SORT_ORDERS } from '../components/DataTable.vue';
import EmptyState from '../components/EmptyState.vue';

const summary = reactive<any>({ points: 0, total: 0, logs: [] });
const exchangeable = ref<any[]>([]);
const page = ref(1);
const refName = (t: string) => ({ 'question-verify': '审核加分', 'bank-exchange': '兑换扣分', entitlement: '权益' }[t] || t);

async function load() {
  const r = await api.get('/points', { params: { page: page.value, pageSize: 20 } });
  Object.assign(summary, r);
  exchangeable.value = await api.get('/points/exchangeable');
}
async function doExchange(row: any) {
  const r = await api.post('/points/exchange', { bankId: row.id });
  if (r.alreadyUnlocked) ElMessage.info('该题库此前已兑换过，未重复扣分');
  else ElMessage.success(`兑换成功，消耗 ${r.pointsSpent} 积分`);
  load();
}
onMounted(load);
</script>

<style scoped>
.stat-card { border-radius: 10px; padding: 18px 20px; color: #fff; position: relative; min-height: 92px; }
.stat-card .label { font-size: 13px; opacity: 0.9; }
.stat-card .num { font-size: 30px; font-weight: 700; margin-top: 6px; }
.stat-card .icon { position: absolute; right: 18px; top: 18px; font-size: 30px; opacity: 0.85; }
</style>
