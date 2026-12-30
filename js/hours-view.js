// Tasks & Hours, worked out and drawn once: used by the Tasks & Hours page (signed in)
// and by the leadership link (report.html#hours/<key>, no sign-in), so both show the same numbers.
// No database access here.
import { esc, icons } from "./ui.js";
import { TASK_STATUS, HOURS_PER_DAY, isOpen, isOverdue, today, addDays, parseDay, isoDay, fmtDay, fmtH, workDays } from "./task-dates.js";

export const PERIODS = { week: "This Week", month: "This Month", year: "This Year", all: "All Time" };

export function periodRange(p) {
  const t = parseDay(today());
  if (p === "week") { const s = new Date(t); s.setDate(t.getDate() - ((t.getDay() + 6) % 7)); const e = new Date(s); e.setDate(s.getDate() + 6); return [isoDay(s), isoDay(e)]; }
  if (p === "month") return [isoDay(new Date(t.getFullYear(), t.getMonth(), 1)), isoDay(new Date(t.getFullYear(), t.getMonth() + 1, 0))];
  if (p === "year") return [`${t.getFullYear()}-01-01`, `${t.getFullYear()}-12-31`];
  return [null, null];
}

// Archived programs (update 40): their hours still count, but their unfinished tasks
// aren't open or overdue any more
export const isArchived = (d, programId) => (d.programs ?? []).some((p) => p.id === programId && p.status === "archived");
export const countsTask = (d, t) => !isOpen(t) || !isArchived(d, t.program_id);
export const programLabel = (p) => `${p.title}${p.status === "archived" ? " (Archived)" : ""}`;

// Programs that have tasks or time (the ones worth listing in the Program filter)
export const usedPrograms = (d) => (d.programs ?? []).filter((p) =>
  (d.tasks ?? []).some((t) => t.program_id === p.id) || (d.time ?? []).some((e) => e.program_id === p.id) ||
  (d.staff_time ?? []).some((e) => e.program_id === p.id));

// ---------------------------------------------------------------------
// Daily time that isn't on a program task (update 42)
// ---------------------------------------------------------------------
export const TIME_KINDS = {
  admin: { label: "Admin Task", hint: "Regular work that keeps things running. Counts toward utilization.", reasons: [
    "Emails And Messages", "Team Meeting", "One-On-One Or Coaching", "Reports And Documentation", "Scheduling And Coordination",
    "Attendance And Records Updates", "Tool Or System Setup", "Own Training Or Upskilling", "Other Admin Work"] },
  adhoc: { label: "Ad Hoc", hint: "Unplanned requests. Counts toward utilization.", reasons: [
    "Leadership Request", "Learner Support", "Operations Or Floor Support", "Quick Content Update Or Fix", "Covering For A Teammate",
    "Urgent Meeting Or Call", "Troubleshooting", "Audit Or Compliance Request", "Other Ad Hoc Work"] },
  idle: { label: "Idle", hint: "Available, but not able to work. Shown in the report, not counted toward utilization.", reasons: [
    "Waiting For Approval Or Feedback", "Waiting For Materials Or Access", "System Downtime", "Power Or Internet Outage",
    "Session Cancelled Or Moved", "Between Sessions", "No Assigned Work", "Other Idle Time"] },
};
export const GENERAL = "General Operations";   // time that isn't for one program or project
export const hasGeneral = (d) => (d.staff_time ?? []).some((e) => !(d.programs ?? []).some((p) => p.id === e.program_id));

const r2 = (n) => Math.round(n * 100) / 100;
const mins = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };
export const shiftLength = (s) => (mins(s.end_time) - mins(s.start_time) + 1440) % 1440 / 60;   // a night shift ends the next day
export const shiftHours = (s) => r2(shiftLength(s) - (Number(s.unpaid_break ?? 0) + Number(s.paid_break ?? 0)) / 60);
export const fmtTime = (t) => new Date(2000, 0, 1, 0, mins(t)).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function fmtWorkDays(list) {
  if (list.length === 7) return "Every Day";
  // Days in a row read as a range, also across the weekend (Sun–Thu, Fri–Mon)
  const first = list.filter((v) => !list.includes((v + 6) % 7));
  if (first.length === 1 && list.length > 2) return `${DOW[first[0]]}–${DOW[(first[0] + list.length - 1) % 7]}`;
  return [...list].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((v) => DOW[v]).join(", ");   // Monday first
}
export const shiftText = (s) => `${fmtTime(s.start_time)} – ${fmtTime(s.end_time)}, ${fmtWorkDays(s.work_days)}`;
// The schedule a person followed on a day: the latest one that had started by then
export const shiftOn = (d, personId, day) => (d.shifts ?? []).filter((s) => s.person_id === personId && s.effective_from <= day)
  .sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0] ?? null;

// Every day from..to for one person: hours expected (their shift that day, or their market's work hours Mon–Fri),
// what was logged, and what is still not logged. filters.program limits the logged hours only.
export function personDays(d, p, from, to, program = "") {
  const known = new Set((d.programs ?? []).map((x) => x.id));
  const shifts = (d.shifts ?? []).filter((s) => s.person_id === p.id).sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  const std = workHours(d, p).hours;
  const off = {};
  for (const h of d.holidays ?? []) if (h.person_id === p.id) off[h.holiday_date] = h;
  const byDay = {};
  const put = (day, row) => { if (day >= from && day <= to) (byDay[day] ??= []).push(row); };
  for (const e of d.time ?? []) {
    if (e.person_id !== p.id || !known.has(e.program_id) || (program && e.program_id !== program)) continue;
    if (e.end_date < from || e.start_date > to) continue;
    for (const day of workDays(e.start_date, e.end_date, e.include_weekends)) put(day, { kind: "program", hours: Number(e.hours_per_day), e });
  }
  for (const e of d.staff_time ?? []) {
    if (e.person_id !== p.id || (program && (program === "general" ? known.has(e.program_id) : e.program_id !== program))) continue;
    put(e.work_date, { kind: e.kind, hours: Number(e.hours), e });
  }
  const out = [];
  for (const day of workDays(from, to, true)) {
    const s = shifts.find((x) => x.effective_from <= day), dow = parseDay(day).getDay();
    const works = s ? s.work_days.includes(dow) : dow !== 0 && dow !== 6;
    const full = works ? (s ? shiftHours(s) : std) : 0;
    const x = { day, works, shift: s ?? null, off: off[day] ?? null, expected: off[day] ? 0 : full, program: 0, admin: 0, adhoc: 0, idle: 0, rows: byDay[day] ?? [] };
    for (const row of x.rows) x[row.kind] += row.hours;
    x.worked = r2(x.program + x.admin + x.adhoc);
    x.gap = day > today() ? 0 : Math.max(0, r2(x.expected - x.worked - x.idle));
    out.push(x);
  }
  return out;
}

// One person's totals for a period. Expected hours and hours not logged count the days so far.
export function personTotals(d, p, days) {
  const t = { p, days: 0, off: [], expected: 0, program: 0, admin: 0, adhoc: 0, idle: 0, gap: 0, perDay: new Set() };
  for (const x of days) {
    for (const k of ["program", "admin", "adhoc", "idle"]) t[k] += x[k];
    if (x.day > today()) continue;
    t.gap += x.gap;
    if (x.off && x.works) t.off.push(x);
    if (x.expected) { t.days++; t.expected += x.expected; t.perDay.add(x.expected); }
  }
  for (const k of ["program", "admin", "adhoc", "idle", "gap", "expected"]) t[k] = r2(t[k]);
  t.worked = r2(t.program + t.admin + t.adhoc);
  t.pct = t.expected ? Math.round((t.worked / t.expected) * 100) : null;
  return t;
}

// The days a period covers (All Time starts at the first entry)
export function periodDays(d, filters) {
  const [from, to] = periodRange(filters.period);
  if (from) return [from, to];
  const starts = [...(d.time ?? []).map((e) => e.start_date), ...(d.staff_time ?? []).map((e) => e.work_date)].sort();
  const ends = [...(d.time ?? []).map((e) => e.end_date), ...(d.staff_time ?? []).map((e) => e.work_date), today()].sort();
  return [starts[0] ?? today(), ends.at(-1)];
}
export const activePeople = (d, filters) => (d.team ?? []).filter((p) => p.is_active && (!filters.person || p.id === filters.person));

export const relatedTo = (d, e) => { const p = (d.programs ?? []).find((x) => x.id === e.program_id); return p ? programLabel(p) : GENERAL; };

// Day by day: expected, logged by type and not logged, with each entry under its day.
// opts.actions(day) and opts.entry(row): buttons on the Daily View; opts.open: entries start open
export function dayTable(d, days, { actions = () => "", entry = () => "", open = false } = {}) {
  const taskName = Object.fromEntries((d.tasks ?? []).filter((t) => t.id).map((t) => [t.id, t.title]));
  const h = (n, cls = "") => `<td class="num ${cls}">${n ? fmtH(n) : '<span class="nil">–</span>'}</td>`;
  return `<div class="table-wrap day-wrap"><table class="data day-table" data-nosort>
    <thead><tr><th>Day</th><th class="num">Expected</th><th class="num">Program Work</th><th class="num">Admin</th><th class="num">Ad Hoc</th><th class="num">Idle</th><th class="num">Not Logged</th><th></th></tr></thead>
    ${days.map((x) => {
      const future = x.day > today();
      const note = x.off ? offLabel(x.off) : !x.works ? "Rest Day" : x.day === today() ? "Today" : "";
      const more = x.rows.length;
      return `<tbody data-day="${x.day}" class="${open && more ? "open" : ""} ${x.expected || more ? "" : "quiet"}">
        <tr class="day-row"><td class="day-name">${more ? `<button type="button" class="day-toggle" data-toggle aria-expanded="${open}" aria-label="Show entries"></button>` : '<span class="day-toggle"></span>'}
          <b>${esc(parseDay(x.day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }))}</b>${note ? ` <span class="muted small">${esc(note)}</span>` : ""}</td>
          ${h(x.expected)}${h(x.program)}${h(x.admin)}${h(x.adhoc)}${h(x.idle)}
          <td class="num">${future || !x.expected ? '<span class="nil">–</span>' : x.gap ? `<b class="gap">${fmtH(x.gap)}</b>` : `<span class="full" title="Every expected hour is accounted for">${icons.check}</span>`}</td>
          <td class="day-act">${future ? "" : actions(x)}</td></tr>
        ${x.rows.map((row) => `<tr class="day-entry"><td colspan="8"><div>
          <i class="tk ${row.kind}"></i>
          <span class="de-text"><b>${esc(row.kind === "program" ? taskName[row.e.task_id] ?? "Program Task" : row.e.reason)}</b>
            <span class="muted">${esc(row.kind === "program" ? "Program Work" : TIME_KINDS[row.kind].label)} · ${esc(relatedTo(d, row.e))}</span>
            ${row.e.details || (row.kind === "program" && row.e.notes) ? `<span class="de-note">${esc(row.e.details ?? row.e.notes)}</span>` : ""}</span>
          <span class="de-hours">${fmtH(row.hours)}</span><span class="de-act">${entry(row)}</span></div></td></tr>`).join("")}
      </tbody>`;
    }).join("")}</table></div>`;
}
export function wireDayTable(box) {
  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-toggle]");
    if (!b) return;
    b.setAttribute("aria-expanded", b.closest("tbody").classList.toggle("open"));
  });
}

const sessionDay = (x) => isoDay(new Date(x.step.session_start ?? x.actual_start ?? x.imported_at));

// Time off (update 34; types from update 36). All of it is left out of utilization.
export const TIME_OFF = { holiday: "Holiday", sick: "Sick Leave", vacation: "Vacation Leave", other: "Other Leave" };
// What a day off is called: a holiday's own name, otherwise the type of leave
export const offLabel = (h) => (!h.kind || h.kind === "holiday" ? h.name ?? "Holiday" : TIME_OFF[h.kind] ?? "Leave");

// Work hours a day for a team member: their market's shift minus unpaid and paid breaks (update 34),
// or the standard 8 h when their market has none set (or they have no market)
export const workHoursFor = (setting) => Number(setting.shift_hours) - Number(setting.unpaid_break ?? 0) - Number(setting.paid_break ?? 0);
export function workHours(d, p) {
  const market = p.market ?? d.markets?.[p.id] ?? null;
  const set = market && (d.work_hours ?? []).find((w) => w.market.toLowerCase() === market.toLowerCase());
  const hours = set ? workHoursFor(set) : HOURS_PER_DAY;
  return { market, hours: hours > 0 ? hours : HOURS_PER_DAY, label: set ? `${set.market} work hours` : market ? `${market} (not set, standard)` : "No market (standard)" };
}

// d: { tasks, time, team, programs, deliveries, holidays, work_hours, markets }; filters: { period, program, person }
// opts.linked: true in the app (names open the program's Tasks tab); false on the leadership link
// opts.tip(title, text): attributes for a hover explanation (leadership link only)
export function hoursView(d, filters, { linked = true, tip = () => "" } = {}) {
  const tasks = d.tasks ?? [], time = d.time ?? [], team = d.team ?? [];
  const progName = Object.fromEntries((d.programs ?? []).map((p) => [p.id, p.title]));
  const name = Object.fromEntries(team.map((p) => [p.id, p.full_name]));
  const [from, to] = periodRange(filters.period);
  const inRange = (x) => (!from || x >= from) && (!to || x <= to);
  const T = tasks.filter((t) => progName[t.program_id] !== undefined && countsTask(d, t) &&
    (!filters.program || t.program_id === filters.program) &&
    (!filters.person || (filters.person === "none" ? !t.owner_id : t.owner_id === filters.person)));
  const E = time.filter((e) => progName[e.program_id] !== undefined &&
    (!filters.program || e.program_id === filters.program) &&
    (!filters.person || e.person_id === filters.person));
  // Hours fall on the days they were worked, so a period only counts its own days
  const hoursOf = (e) => workDays(e.start_date, e.end_date, e.include_weekends).filter(inRange).length * Number(e.hours_per_day);
  // Admin Task and Ad Hoc time is work too, on its program or on General Operations; Idle is kept apart
  const O = (d.staff_time ?? []).filter((e) => inRange(e.work_date) && (!filters.person || e.person_id === filters.person) &&
    (!filters.program || (filters.program === "general" ? progName[e.program_id] === undefined : e.program_id === filters.program)));
  const byProgramH = {};
  let totalH = 0;
  for (const e of E) {
    const h = hoursOf(e);
    if (!h) continue;
    totalH += h;
    byProgramH[e.program_id] = (byProgramH[e.program_id] ?? 0) + h;
  }
  const programH = totalH;
  for (const e of O) {
    if (e.kind === "idle") continue;
    const k = progName[e.program_id] === undefined ? "general" : e.program_id;
    totalH += Number(e.hours);
    byProgramH[k] = (byProgramH[k] ?? 0) + Number(e.hours);
  }
  const open = T.filter(isOpen);
  const overdue = T.filter(isOverdue);
  const doneIn = T.filter((t) => t.status === "Done" && t.completed_at && inRange(isoDay(new Date(t.completed_at))));
  const dueIn = T.filter((t) => t.due_date && inRange(t.due_date));
  // Each person's expected hours so far: their shift on each day (or their market's work hours, Mon–Fri),
  // leaving out their own days off (updates 34, 36 and 42)
  const people = activePeople(d, filters);
  const [dFrom, dTo] = periodDays(d, filters);
  const util = people.map((p) => {
    const days = personDays(d, p, dFrom, dTo, filters.program);
    return { ...personTotals(d, p, days), list: days };
  }).sort((a, b) => b.worked - a.worked);
  const sumU = (k) => r2(util.reduce((a, u) => a + u[k], 0));
  const capH = sumU("expected");
  const perDay = new Set(util.flatMap((u) => [...u.perDay]));
  const ownShift = util.some((u) => u.list.some((x) => x.shift));
  const basis = perDay.size === 1 && !ownShift ? `${fmtH([...perDay][0])}/day, Mon–Fri` : "each person's shift";
  const teamPct = capH ? Math.round((totalH / capH) * 100) : 0;
  const offTotal = util.reduce((a, u) => a + u.off.length, 0);

  // Needs attention: each owner's overdue, due in the next 7 days, and blocked tasks
  const soon = addDays(today(), 7);
  const att = [];
  for (const o of [...new Set(open.map((t) => t.owner_id ?? "none"))]) {
    const mine = open.filter((t) => (t.owner_id ?? "none") === o);
    const who = o === "none" ? "Unassigned" : name[o] ?? "Former Member";
    const od = mine.filter(isOverdue), bl = mine.filter((t) => t.status === "Blocked" && !isOverdue(t)),
      up = mine.filter((t) => t.due_date && !isOverdue(t) && t.due_date <= soon && t.status !== "Blocked" && t.status !== "On Hold");
    for (const [list, kind] of [[od, "crit"], [bl, "crit"], [up, "warn"]]) {
      for (const t of list) att.push({ t, who, kind, label: list === od ? "Overdue" : list === bl ? "Blocked" : `Due ${fmtDay(t.due_date)}`, rank: list === od ? 0 : list === bl ? 1 : 2 });
    }
  }
  att.sort((a, b) => a.rank - b.rank || (a.t.due_date ?? "").localeCompare(b.t.due_date ?? ""));
  const shownAtt = att.slice(0, 12);

  const maxProg = Math.max(1, ...Object.values(byProgramH));
  const progRows = usedPrograms(d).filter((p) => !filters.program || p.id === filters.program).map((p) => {
    const mine = T.filter((t) => t.program_id === p.id);
    const c = Object.fromEntries(TASK_STATUS.map((s) => [s, mine.filter((t) => t.status === s).length]));
    return { p, c, total: mine.length, overdue: mine.filter(isOverdue).length, h: byProgramH[p.id] ?? 0 };
  }).filter((r) => r.total || r.h);
  const pct = (n) => `${Math.max(0, Math.min(100, n))}%`;
  // In the app, names open the program's Tasks tab (with the same filter); on the link they're plain text
  const go = (pid, status = "", owner = "") => `data-go="${pid}" data-status="${status}" data-owner="${owner}"`;
  const link = (pid, inner, cls = "link-btn dark", status = "", owner = "", page = "tasks") => linked
    ? `<a class="${cls}" href="#/programs/${pid}/${page}" ${go(pid, status, owner)}>${inner}</a>`
    : `<span class="${cls === "link-btn dark" ? "" : cls}">${inner}</span>`;
  const kpiBox = (kind, cls, inner, t) => linked && kind
    ? `<button class="card kpi thd-kpi ${cls}" data-kpi="${kind}">${inner}</button>`
    : `<div class="card kpi ${cls}" ${t ? `tabindex="0" ${t}` : ""}>${inner}</div>`;
  const info = linked ? "" : ' <svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
  const nProg = new Set(open.map((t) => t.program_id)).size;

  return `
    <div class="kpi-grid thd-kpis">
      ${kpiBox("open", "", `<span class="label">Open Tasks${info}</span><b>${open.length}</b><span class="muted small">across ${nProg} program${nProg === 1 ? "" : "s"}</span>`,
        tip("Open Tasks", "Tasks not finished yet: Not Started, In Progress, On Hold or Blocked. N/A tasks aren't counted."))}
      ${kpiBox("overdue", overdue.length ? "warn" : "", `<span class="label">Overdue${info}</span><b class="${overdue.length ? "hot" : ""}">${overdue.length}</b><span class="muted small">past their due date</span>`,
        tip("Overdue", "Open tasks whose due date has passed. Weekends don't count: a task due Friday is overdue from Monday. Tasks On Hold aren't counted as overdue."))}
      ${kpiBox("", "", `<span class="label">Done ${esc(PERIODS[filters.period])}${info}</span><b>${doneIn.length}</b><span class="muted small">${filters.period === "all" ? "tasks finished" : `of ${dueIn.length} due in this period`}</span>`,
        tip(`Done ${PERIODS[filters.period]}`, "Tasks marked Done in this period, compared with the tasks due in it."))}
      ${kpiBox("", "", `<span class="label">Hours Logged${info}</span><b>${fmtH(totalH)}</b><span class="muted small">${people.length ? `utilization ${teamPct}% (${basis})` : ""}</span>`,
        tip("Hours Logged", `Time the team logged in this period: program tasks (including live sessions they delivered or sat in on), admin tasks and ad hoc work. Idle time isn't counted. Utilization = hours logged ÷ expected hours so far: each member's shift minus breaks on their work days, minus their own days off.`))}
    </div>

    <section class="card ${shownAtt.length ? "thd-attention" : ""}" style="margin-top:12px">
      <h2 class="section-title">${shownAtt.length ? `${icons.flag} ` : ""}Needs Attention${att.length ? ` <span class="thd-count">${att.length}</span>` : ""}</h2>
      ${shownAtt.length ? `<div class="att-list">${shownAtt.map((a) => {
        const inner = `<span class="att-dot ${a.kind}">${a.rank === 1 ? icons.flag : icons.clock}</span>
          <span class="att-text"><strong>${esc(a.t.title)}</strong><span>${esc(a.who)} · ${esc(progName[a.t.program_id])}</span></span>
          <span class="pill ${a.kind}">${esc(a.label)}</span>`;
        return linked
          ? `<a class="att-item" href="#/programs/${a.t.program_id}/tasks" ${go(a.t.program_id, a.label === "Overdue" ? "overdue" : a.label === "Blocked" ? "Blocked" : "open", a.t.owner_id ?? "none")}>${inner}</a>`
          : `<div class="att-item">${inner}</div>`;
      }).join("")}</div>${att.length > shownAtt.length ? `<p class="muted small" style="margin:8px 0 0">+ ${att.length - shownAtt.length} more in the table below</p>` : ""}`
        : `<div class="all-clear"><span>${icons.check}</span><div><strong>All Clear</strong><span class="muted small">No overdue, blocked or due-this-week tasks.</span></div></div>`}
    </section>

    <div class="thd-two" style="margin-top:12px">
      <section class="card"><h2 class="section-title">Hours By Program</h2>
        ${Object.keys(byProgramH).length ? `<div class="thd-bars">${[...progRows.filter((r) => r.h), ...(byProgramH.general ? [{ general: true, p: { title: GENERAL }, h: byProgramH.general }] : [])].sort((a, b) => b.h - a.h).map((r) => {
          const inner = `<span>${esc(r.p.title)}</span><i><b style="width:${pct((r.h / maxProg) * 100)}"></b></i><em>${fmtH(r.h)}</em>`;
          return linked && !r.general ? `<a class="thd-bar" href="#/programs/${r.p.id}/tasks" ${go(r.p.id)}>${inner}</a>` : `<div class="thd-bar">${inner}</div>`;
        }).join("")}</div>`
          : `<p class="muted" style="margin:0">No time logged in this period.${linked ? " Use Log Time on any task." : ""}</p>`}
      </section>
      <section class="card"><div class="thd-card-head"><h2 class="section-title">Team Utilization</h2>
          ${linked ? `<span class="thd-card-actions"><button type="button" class="text-btn" data-workhours>${icons.clock} Work Hours</button><button type="button" class="text-btn" data-holidays>${icons.calendar} My Time Off</button></span>` : ""}</div>
        ${util.length ? `<div class="thd-bars">${util.map((u) => `
          <button type="button" class="thd-bar" data-person="${u.p.id}" title="${esc(utilTitle(u))}"><span>${esc(u.p.full_name)}${u.off.length ? ` <small class="muted">· ${u.off.length} day${u.off.length === 1 ? "" : "s"} off</small>` : ""}</span>${stack(u, Math.max(u.expected, u.worked + u.idle))}<em>${u.pct == null ? (u.worked ? "" : "Time Off") : `${u.pct}%`} ${u.pct == null && !u.worked ? "" : `· ${fmtH(u.worked)}`}</em></button>`).join("")}</div>
          <p class="muted small" style="margin:8px 0 0">Hours logged ÷ expected hours so far (${basis}${offTotal ? ", minus each person's own days off" : ""}). Point at a name for the details.</p>`
          : '<p class="muted" style="margin:0">No team members yet.</p>'}
      </section>
    </div>

    ${timeCard()}

    ${deliveryCard()}

    <h2 class="section-title" style="margin-top:18px">Task Status By Program</h2>
    ${progRows.length ? `<div class="table-wrap"><table class="data">
      <thead><tr><th>Program</th>${TASK_STATUS.map((s) => `<th>${s}</th>`).join("")}<th>Overdue</th><th>Hours ${esc(PERIODS[filters.period])}</th></tr></thead>
      <tbody>${progRows.map((r) => `<tr>
        <td>${link(r.p.id, `<b>${esc(r.p.title)}</b>`)}${r.p.status === "archived" ? ' <span class="muted small">· Archived</span>' : ""}</td>
        ${TASK_STATUS.map((s) => `<td>${r.c[s] ? link(r.p.id, r.c[s], "link-btn dark", s) : '<span class="muted">0</span>'}</td>`).join("")}
        <td>${r.overdue ? link(r.p.id, `<span class="pill crit">${r.overdue}</span>`, "", "overdue") : '<span class="muted">0</span>'}</td>
        <td data-sort="${r.h}">${fmtH(r.h)}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty"><div><strong>No Tasks Yet</strong>${linked ? "Open a program and use its Tasks tab to add the team's deliverables." : "Tasks will show here once they are added."}</div></div>`}`;

  function utilTitle(u) {
    const last = u.list.filter((x) => x.day <= today() && x.expected).at(-1);
    return [
      `Expected ${fmtH(u.expected)}: ${u.days} work day${u.days === 1 ? "" : "s"}, ${last?.shift ? shiftText(last.shift) : workHours(d, u.p).label}`,
      `Program work ${fmtH(u.program)}, admin tasks ${fmtH(u.admin)}, ad hoc ${fmtH(u.adhoc)}`,
      filters.program ? "" : `Idle ${fmtH(u.idle)}, not logged ${fmtH(u.gap)}`,
      u.off.length ? `Off: ${u.off.map((x) => `${fmtDay(x.day)} ${offLabel(x.off)}`).join(", ")}` : "",
    ].filter(Boolean).join("\n");
  }
  // One bar split by type; what's left of the track is time not logged
  function stack(u, whole) {
    return `<i class="time-bar">${["program", "admin", "adhoc", "idle"].map((k) => (u[k] ? `<b class="tk ${k}" style="width:${(u[k] / (whole || 1)) * 100}%"></b>` : "")).join("")}</i>`;
  }

  // How the expected hours were used, with every admin, ad hoc and idle entry behind it
  function timeCard() {
    if (filters.person === "none") return "";
    const sum = (k) => r2(O.filter((e) => e.kind === k).reduce((a, e) => a + Number(e.hours), 0));
    const u = { program: r2(programH), admin: sum("admin"), adhoc: sum("adhoc"), idle: sum("idle"), gap: filters.program ? 0 : sumU("gap") };
    const whole = u.program + u.admin + u.adhoc + u.idle + u.gap;
    const share = (n) => (!n || !whole ? "0%" : n / whole < 0.005 ? "<1%" : `${Math.round((n / whole) * 100)}%`);
    const parts = [["program", "Program Work", "Time on program and project tasks, including live sessions."], ["admin", "Admin Tasks", TIME_KINDS.admin.hint],
      ["adhoc", "Ad Hoc", TIME_KINDS.adhoc.hint], ["idle", "Idle", TIME_KINDS.idle.hint],
      ...(filters.program ? [] : [["gap", "Not Logged", "Expected hours with nothing logged yet, added up day by day."]])];
    const kinds = ["admin", "adhoc", "idle"].filter((k) => u[k]);
    const list = [...O].sort((a, b) => b.work_date.localeCompare(a.work_date) || (name[a.person_id] ?? "").localeCompare(name[b.person_id] ?? ""));
    const one = !linked && filters.person && !filters.program && ["week", "month"].includes(filters.period) ? util[0] : null;
    return `<section class="card time-card" style="margin-top:12px">
      <div class="thd-card-head"><h2 class="section-title">How The Time Was Used</h2>
        ${linked ? `<span class="thd-card-actions"><a class="text-btn" href="#/tasks/daily">${icons.calendar} Daily View</a></span>` : ""}</div>
      ${stack(u, whole)}
      <dl class="time-parts">${parts.map(([k, l, t]) => `<div ${tip(l, t)} ${linked ? `title="${esc(t)}"` : 'tabindex="0"'}><dt><i class="tk ${k}"></i>${l}</dt><dd><b>${fmtH(u[k])}</b> <span class="muted">${esc(share(u[k]))}</span></dd></div>`).join("")}</dl>
      ${kinds.length ? `<div class="time-reasons">${kinds.map((k) => {
        const by = {};
        for (const e of O) if (e.kind === k) by[e.reason] = (by[e.reason] ?? 0) + Number(e.hours);
        return `<div><h3>${k === "admin" ? "Admin Tasks" : TIME_KINDS[k].label}</h3><ul>${Object.entries(by).sort((a, b) => b[1] - a[1]).map(([r, n]) => `<li><span>${esc(r)}</span><b>${fmtH(n)}</b></li>`).join("")}</ul></div>`;
      }).join("")}</div>
      <details class="time-details"><summary>See Each Entry (${list.length})</summary>
        <div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th>Person</th><th>Type</th><th>Reason</th><th>Related To</th><th>Details</th><th>Hours</th></tr></thead>
        <tbody>${list.map((e) => `<tr><td style="white-space:nowrap" data-sort="${e.work_date}">${esc(fmtDay(e.work_date))}</td><td>${esc(name[e.person_id] ?? "Former Member")}</td>
          <td style="white-space:nowrap"><i class="tk ${e.kind}"></i>${TIME_KINDS[e.kind].label}</td><td>${esc(e.reason)}</td><td>${esc(relatedTo(d, e))}</td><td class="time-note">${esc(e.details ?? "")}</td><td data-sort="${e.hours}">${fmtH(e.hours)}</td></tr>`).join("")}</tbody></table></div></details>`
        : `<p class="muted small" style="margin:12px 0 0">No admin, ad hoc or idle time in this period.${linked ? " Add it in the Daily View." : ""}</p>`}
      ${one ? `<h3 class="time-day-title">Day By Day: ${esc(one.p.full_name)}</h3>${dayTable(d, one.list.filter((x) => x.day <= today()))}` : ""}
    </section>`;
  }

  // Live sessions: scheduled vs delivered, from imported Teams reports, with learners covered
  function deliveryCard() {
    const D = (d.deliveries ?? []).filter((x) => x.step && progName[x.step.program_id] !== undefined &&
      (!filters.program || x.step.program_id === filters.program) &&
      (!filters.person || (x.trainer_ids ?? []).includes(filters.person)) &&
      inRange(sessionDay(x)))
      .sort((a, b) => sessionDay(b).localeCompare(sessionDay(a)));
    if (!D.length) {
      return `<section class="card" style="margin-top:12px"><h2 class="section-title">Live Session Delivery</h2>
        <p class="muted" style="margin:0">No Teams attendance reports in this period.${linked ? " Import one from a Live Session's Attendance to see scheduled vs delivered time here." : ""}</p></section>`;
    }
    const diff = (x) => Number(x.actual_minutes) - Number(x.scheduled_minutes);
    const short = D.filter((x) => diff(x) < -10), long = D.filter((x) => diff(x) > 10);
    const pending = D.filter((x) => x.status === "needs_confirmation");
    const cancelled = short.filter((x) => /cancel/i.test(x.reason ?? ""));
    const sumH = (list, k) => list.reduce((a, x) => a + Number(x[k]) / 60, 0);
    const learners = D.reduce((a, x) => a + Number(x.learners ?? 0), 0);
    const reasons = {};
    for (const x of D) if (x.reason) reasons[x.reason] = (reasons[x.reason] ?? 0) + 1;
    const fmtM = (m) => { const n = Math.round(Math.abs(m)); return n >= 60 ? `${Math.floor(n / 60)}h ${n % 60}m` : `${n}m`; };
    const mini = (title, text, inner, cls = "") => `<div class="${cls}" ${tip(title, text)} ${linked ? "" : 'tabindex="0"'}>${inner}</div>`;
    return `<section class="card" style="margin-top:12px">
      <h2 class="section-title">Live Session Delivery</h2>
      <div class="thd-mini">
        ${mini("Sessions Reported", "Live sessions with a Teams attendance report, held in this period.", `<b>${D.length}</b><span>Sessions Reported</span>`)}
        ${mini("Scheduled", "Total scheduled length of these sessions.", `<b>${fmtH(sumH(D, "scheduled_minutes"))}</b><span>Scheduled</span>`)}
        ${mini("Delivered", "Total actual length, from the Teams reports.", `<b>${fmtH(sumH(D, "actual_minutes"))}</b><span>Delivered</span>`)}
        ${mini("Learners Covered", "Learners marked present, added up across these sessions. A learner who joined 3 sessions counts 3 times.", `<b>${learners}</b><span>Learners Covered</span>`)}
        ${mini("Ended Early", "Sessions more than 10 minutes shorter than scheduled.", `<b>${short.length}</b><span>Ended Early${cancelled.length ? ` (${cancelled.length} Cancelled)` : ""}</span>`)}
        ${mini("Ran Over", "Sessions more than 10 minutes longer than scheduled.", `<b>${long.length}</b><span>Ran Over</span>`)}
        ${mini("Needs Confirmation", "Sessions that differ from the schedule by more than 10 minutes and are waiting for a trainer to confirm the reason.", `<b>${pending.length}</b><span>Needs Confirmation</span>`, pending.length ? "hot" : "")}
      </div>
      ${Object.keys(reasons).length ? `<div class="ta-chips" style="margin-top:10px">${Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([r, n]) => `<span class="pill">${esc(r)}: ${n}</span>`).join("")}</div>` : ""}
      <div class="table-wrap" style="margin-top:10px"><table class="data">
        <thead><tr><th>Session</th><th>Date</th><th>Scheduled</th><th>Delivered</th><th>Difference</th>
          <th><span ${tip("Learners", "Learners marked present for this session, from the Teams report or marked by a trainer.")}>Learners${info}</span></th><th>Reason</th></tr></thead>
        <tbody>${D.map((x) => `<tr>
          <td class="name">${link(x.step.program_id, `<strong>${esc(x.step.title)}</strong>`, "link-btn dark", "", "", "journey")}<span>${esc(progName[x.step.program_id])}</span></td>
          <td style="white-space:nowrap" data-sort="${sessionDay(x)}">${esc(fmtDay(sessionDay(x)))}</td>
          <td data-sort="${x.scheduled_minutes}">${fmtM(x.scheduled_minutes)}</td><td data-sort="${x.actual_minutes}">${fmtM(x.actual_minutes)}</td>
          <td data-sort="${diff(x)}">${Math.abs(diff(x)) <= 10 ? '<span class="muted">On Schedule</span>' : `<span class="pill ${diff(x) < 0 ? "warn" : "teal"}">${fmtM(diff(x))} ${diff(x) < 0 ? "shorter" : "longer"}</span>`}</td>
          <td data-sort="${x.learners ?? 0}"><b>${x.learners ?? 0}</b></td>
          <td>${x.status === "needs_confirmation" ? '<span class="pill warn">Needs Confirmation</span>' : esc(x.reason ?? "")}${x.note ? `<div class="muted small">${esc(x.note)}</div>` : ""}</td>
        </tr>`).join("")}</tbody></table></div>
      <p class="muted small" style="margin:8px 0 0">Delivered hours are added to the trainers' time automatically (task “Deliver Live Session”). Admins and Trainers who sat in without teaching get their time as “Attend Live Session”.</p>
    </section>`;
  }
}
