<!--
  TASK-024 表格交互三件套：el-table 薄包装（列仍用 el-table-column 声明，插槽/属性/事件透传）。
  三件套口径：
  - 三态排序：列写 sortable="custom" :sort-orders="TRI_SORT_ORDERS"，点击「降 → 升 → 原序」；
    排序由本组件接管（sortable="custom" 时 el-table 不内部排序），原序=恢复传入 data 的原引用；
    数值列自动忽略千分位/%/正负号，「—」等缺失值恒排最后；textCols 声明的列按中文 localeCompare。
  - 最大值高亮：highlightCols 声明的数值列对当前数据求最大值，命中单元格加 .dt-cell-max（金色，色值为 CSS 变量）；
    数据不足 2 行 / 全 0 / 全缺失的列不高亮；数据变化（筛选/翻页）自动重算。
  - 长表折叠：行数 > foldThreshold（默认 12）默认折叠到约 8 行高度 + 底部渐隐遮罩 + 展开/收起按钮；
    手动展开后本次会话（模块级标记，跨路由跳转保留）不再自动折叠。
  注意：显式绑定的 :data / @sort-change / :cell-class-name 会覆盖同名透传，页面请勿再传这三个。
-->
<template>
  <div class="data-table">
    <div class="data-table__view" :class="{ 'is-folded': folded }" :style="viewStyle">
      <el-table ref="tableRef" v-bind="$attrs" :data="displayRows" :cell-class-name="cellClass" @sort-change="onSortChange">
        <template v-for="(_, name) in $slots" :key="name" #[name]="scope">
          <slot :name="name" v-bind="scope ?? {}" />
        </template>
      </el-table>
      <div v-if="folded" class="data-table__mask"></div>
    </div>
    <div v-if="foldable" class="data-table__foldbar">
      <el-button text size="small" @click="toggleFold">
        {{ folded ? `展开全部 ${dataLength} 行` : '收起' }}
      </el-button>
    </div>
  </div>
</template>

<script lang="ts">
/** 列声明用：三态点击顺序「降序 → 升序 → 原顺序」（el-table 原生默认是 升→降→原） */
export const TRI_SORT_ORDERS = ['descending', 'ascending', null];

/** 数值解析：支持 number 及 "1,234" "85%" "+3" 等字符串；「—」/空/非数值返回 NaN（排序与高亮共用） */
export function toNum(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string') {
    const s = v.replace(/[,，\s%+]+/g, '');
    if (!s || s === '—' || s === '-') return NaN;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

/* 会话级标记：必须在普通 <script> 块（模块作用域，仅执行一次）。
   写在 <script setup> 里会变成每实例一份，组件随路由销毁重建后标记丢失。 */
let sessionExpanded = false;
</script>

<script setup lang="ts">
import { computed, nextTick, ref, useAttrs, watch } from 'vue';

defineOptions({ inheritAttrs: false, name: 'DataTable' });

const props = withDefaults(defineProps<{
  /** 需要最大值高亮的数值列 prop 列表 */
  highlightCols?: string[];
  /** 按中文文本排序的列 prop 列表（未声明的排序列按数值解析） */
  textCols?: string[];
  /** 超过该行数默认折叠 */
  foldThreshold?: number;
  /** 折叠态可见行数（约） */
  foldVisibleRows?: number;
}>(), { foldThreshold: 12, foldVisibleRows: 8 });

const attrs = useAttrs();

/* ---------- 数据源（透传的 data） ---------- */
const rows = computed<any[]>(() => (attrs.data as any[]) || []);
const dataLength = computed(() => rows.value.length);

/* ---------- 三态排序（sortable="custom" 由本组件接管） ---------- */
const sortState = ref<{ prop: string; order: 'ascending' | 'descending' | null }>({ prop: '', order: null });
function onSortChange({ prop, order }: { prop?: string; order?: 'ascending' | 'descending' | null }) {
  sortState.value = { prop: prop || '', order: order || null };
}

function compareRows(a: any, b: any, prop: string, order: 'ascending' | 'descending'): number {
  if (props.textCols?.includes(prop)) {
    const r = String(a?.[prop] ?? '').localeCompare(String(b?.[prop] ?? ''), 'zh-Hans-CN');
    return order === 'descending' ? -r : r;
  }
  const x = toNum(a?.[prop]);
  const y = toNum(b?.[prop]);
  if (Number.isNaN(x) && Number.isNaN(y)) return 0;
  if (Number.isNaN(x)) return 1; // 缺失值（「—」等）无论升降序恒排最后
  if (Number.isNaN(y)) return -1;
  return order === 'descending' ? y - x : x - y;
}

const displayRows = computed<any[]>(() => {
  const { prop, order } = sortState.value;
  if (!prop || !order) return rows.value; // 第三态：恢复传入 data 的原引用（原序）
  const cmp = (a: any, b: any) => compareRows(a, b, prop, order);
  return [...rows.value].sort(cmp); // Array.sort 稳定：同值保持原序
});

/* ---------- 最大值高亮（对当前展示数据求每列最大值） ---------- */
const maxByCol = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {};
  const cols = props.highlightCols || [];
  if (!cols.length || displayRows.value.length < 2) return map;
  for (const col of cols) {
    let max = -Infinity;
    let has = false;
    for (const row of displayRows.value) {
      const n = toNum(row?.[col]);
      if (Number.isNaN(n)) continue;
      has = true;
      if (n > max) max = n;
    }
    if (has && max > 0) map[col] = max; // 全 0 / 全缺失列不高亮
  }
  return map;
});

function cellClass({ row, column }: { row: any; column?: { property?: string } }) {
  const prop = column?.property;
  if (prop && prop in maxByCol.value) {
    const n = toNum(row?.[prop]);
    if (!Number.isNaN(n) && n === maxByCol.value[prop]) return 'dt-cell-max';
  }
  return '';
}

/* ---------- 长表折叠 ---------- */
const tableRef = ref();
const foldable = computed(() => dataLength.value > props.foldThreshold);
const folded = ref(false);
const foldHeight = ref(0); // 折叠区高度：按实测首行行高 × 可见行数
const viewStyle = computed(() => (folded.value && foldHeight.value ? { '--dt-fold-h': `${foldHeight.value}px` } as any : undefined));

watch(dataLength, () => { if (!sessionExpanded) folded.value = foldable.value; }, { immediate: true });
watch([folded, dataLength], () => {
  if (!folded.value) return;
  nextTick(() => {
    const tr = tableRef.value?.$el?.querySelector('.el-table__body tbody tr') as HTMLElement | null;
    if (tr) foldHeight.value = tr.offsetHeight * props.foldVisibleRows;
  });
});

function toggleFold() {
  if (folded.value) {
    sessionExpanded = true;
    folded.value = false;
  } else {
    folded.value = true;
  }
}
</script>

<style scoped>
.data-table__view { position: relative; }
.data-table__view.is-folded :deep(.el-table__body-wrapper) {
  max-height: var(--dt-fold-h, 328px);
  overflow: hidden;
}
.data-table__view.is-folded :deep(.el-table__body-wrapper .el-scrollbar__wrap) { overflow: hidden; }
.data-table__mask {
  position: absolute;
  left: 1px; right: 1px; bottom: 0;
  height: 56px;
  background: linear-gradient(to bottom, var(--dt-mask-from, rgba(255, 255, 255, 0)), var(--dt-mask-to, #fff));
  pointer-events: none;
}
.data-table__foldbar { text-align: center; margin-top: 4px; }

/* 最大值高亮：金色底 + 金色描边 + 加粗，色值做成 CSS 变量便于换肤（TASK-025） */
:deep(.dt-cell-max) {
  background-color: var(--dt-max-bg, #fdf6e3);
  box-shadow: inset 0 0 0 1px var(--dt-max-border, #e6b800);
  font-weight: 700;
}
</style>
