/**
 * ISO-8601 周工具：与后端 study-plan.ts 的 isoWeekKey 同算法（本地时区、周一为一周起点），
 * 用于学习计划页的周切换与展示。后端仍以服务端计算的周键为准（GET /study-plans/week-summary）。
 */

/** 日期 → ISO 周键（如 2026-W49） */
export function isoWeekKey(input: Date = new Date()): string {
  const d = new Date(Date.UTC(input.getFullYear(), input.getMonth(), input.getDate()));
  const day = d.getUTCDay() || 7; // 周日=7
  d.setUTCDate(d.getUTCDate() + 4 - day); // 定位到本周四，保证落在本 ISO 年内
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** 周键 → 该周周一 0 点（本地时区）；非法周键返回 Invalid Date */
export function weekMonday(weekKey: string): Date {
  const m = /^(\d{4})-W(\d{2})$/.exec(weekKey);
  if (!m) return new Date(NaN);
  const year = Number(m[1]);
  const week = Number(m[2]);
  const jan4 = new Date(year, 0, 4); // 1 月 4 日必然落在本 ISO 年第 1 周
  const jan4Day = jan4.getDay() || 7;
  const monday = new Date(jan4);
  monday.setDate(jan4.getDate() - (jan4Day - 1) + (week - 1) * 7);
  return monday;
}

/** 周键 → 展示区间（如 11-30 ~ 12-06） */
export function weekRangeLabel(weekKey: string): string {
  const monday = weekMonday(weekKey);
  if (Number.isNaN(monday.getTime())) return '';
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const fmt = (d: Date) => `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `${fmt(monday)} ~ ${fmt(sunday)}`;
}

/** 周 key 前移/后移 N 周 */
export function shiftWeekKey(weekKey: string, weeks: number): string {
  const monday = weekMonday(weekKey);
  if (Number.isNaN(monday.getTime())) return isoWeekKey();
  monday.setDate(monday.getDate() + weeks * 7);
  return isoWeekKey(monday);
}
