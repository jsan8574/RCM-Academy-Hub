// Plain calendar-day helpers for tasks and hours (no time zones). No database access,
// so the public leadership report can use them too.
export const TASK_STATUS = ["Not Started", "In Progress", "On Hold", "Blocked", "Done", "N/A"];
export const HOURS_PER_DAY = 8;   // capacity used for utilization

const pad = (n) => String(n).padStart(2, "0");
export const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDay = (s) => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
export const today = () => isoDay(new Date());
export const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return isoDay(d); };
export const fmtDay = (s, year = false) => (s ? parseDay(s).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) }) : "");
export const fmtH = (h) => `${Math.round(Number(h || 0) * 100) / 100} h`;
// Every day from..to, skipping Sat/Sun unless weekends count
export function workDays(from, to, weekends = false) {
  const out = [];
  if (!from || !to || to < from) return out;
  for (let d = parseDay(from); isoDay(d) <= to; d.setDate(d.getDate() + 1)) {
    if (weekends || (d.getDay() !== 0 && d.getDay() !== 6)) out.push(isoDay(d));
  }
  return out;
}
export const isOpen = (t) => t.status !== "Done" && t.status !== "N/A";
// Work days (Mon–Fri) since a due date: due Friday is 0 on Saturday and Sunday, 1 on Monday.
// The reminder emails use the same rule (private.work_days_late, update 43).
export const daysOverdue = (due) => (due ? workDays(addDays(due, 1), today()).length : 0);
// On Hold tasks are paused on purpose, so they never show as overdue
export const isOverdue = (t) => isOpen(t) && t.status !== "On Hold" && daysOverdue(t.due_date) > 0;

