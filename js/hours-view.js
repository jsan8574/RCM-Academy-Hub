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
  (d.tasks ?? []).some((t) => t.program_id === p.id) || (d.time ?? []).some((e) => e.program_id === p.id));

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
  const byProgramH = {}, byPersonH = {};
  let totalH = 0;
  for (const e of E) {
    const h = hoursOf(e);
    if (!h) continue;
    totalH += h;
    byProgramH[e.program_id] = (byProgramH[e.program_id] ?? 0) + h;
    if (e.person_id) byPersonH[e.person_id] = (byPersonH[e.person_id] ?? 0) + h;
  }
  const open = T.filter(isOpen);
  const overdue = T.filter(isOverdue);
  const doneIn = T.filter((t) => t.status === "Done" && t.completed_at && inRange(isoDay(new Date(t.completed_at))));
  const dueIn = T.filter((t) => t.due_date && inRange(t.due_date));
  // Capacity: working days so far in the period (or since the first entry, for All Time)
  const capFrom = from ?? (E.length ? E.map((e) => e.start_date).sort()[0] : today());
  const capTo = to && to < today() ? to : today();
  const capDays = workDays(capFrom, capTo).length || 1;
  const people = team.filter((p) => p.is_active && (!filters.person || p.id === filters.person));
  // Each person's own days off (holidays and leave, updates 34 and 36) on working days so far in the period are left out of their capacity
  const capSet = new Set(workDays(capFrom, capTo));
  const offDays = {};
  for (const x of d.holidays ?? []) if (capSet.has(x.holiday_date)) (offDays[x.person_id] ??= new Set()).add(x.holiday_date);
  const util = people.map((p) => {
    const off = offDays[p.id]?.size ?? 0, days = Math.max(0, capDays - off), h = byPersonH[p.id] ?? 0;
    const w = workHours(d, p);
    return { p, h, off, days, w, pct: days ? Math.round((h / (days * w.hours)) * 100) : null };
  }).sort((a, b) => b.h - a.h);
  const capH = util.reduce((a, u) => a + u.days * u.w.hours, 0);
  const sameHours = new Set(util.map((u) => u.w.hours)).size <= 1;
  const teamPct = capH ? Math.round((totalH / capH) * 100) : 0;
  const offTotal = util.reduce((a, u) => a + u.off, 0);

  // Needs attention: each owner's overdue, due in the next 7 days, and blocked tasks
  const soon = addDays(today(), 7);
  const att = [];
  for (const o of [...new Set(open.map((t) => t.owner_id ?? "none"))]) {
    const mine = open.filter((t) => (t.owner_id ?? "none") === o);
    const who = o === "none" ? "Unassigned" : name[o] ?? "Former Member";
    const od = mine.filter(isOverdue), bl = mine.filter((t) => t.status === "Blocked" && !isOverdue(t)),
      up = mine.filter((t) => t.due_date && t.due_date >= today() && t.due_date <= soon && t.status !== "Blocked" && t.status !== "On Hold");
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
        tip("Overdue", "Open tasks whose due date has passed. Tasks On Hold aren't counted as overdue."))}
      ${kpiBox("", "", `<span class="label">Done ${esc(PERIODS[filters.period])}${info}</span><b>${doneIn.length}</b><span class="muted small">${filters.period === "all" ? "tasks finished" : `of ${dueIn.length} due in this period`}</span>`,
        tip(`Done ${PERIODS[filters.period]}`, "Tasks marked Done in this period, compared with the tasks due in it."))}
      ${kpiBox("", "", `<span class="label">Hours Logged${info}</span><b>${fmtH(totalH)}</b><span class="muted small">${people.length ? `utilization ${teamPct}% (${sameHours ? `${fmtH(util[0]?.w.hours ?? HOURS_PER_DAY)}/day` : "work hours per market"}, Mon–Fri)` : ""}</span>`,
        tip("Hours Logged", `Time the team logged on tasks in this period, including live sessions they delivered or sat in on. Utilization = hours logged ÷ (each member's working days so far, minus their own days off (holidays and leave), × their market's work hours a day: shift minus breaks, or ${HOURS_PER_DAY} h if not set).`))}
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
        ${Object.keys(byProgramH).length ? `<div class="thd-bars">${progRows.filter((r) => r.h).sort((a, b) => b.h - a.h).map((r) => {
          const inner = `<span>${esc(r.p.title)}</span><i><b style="width:${pct((r.h / maxProg) * 100)}"></b></i><em>${fmtH(r.h)}</em>`;
          return linked ? `<a class="thd-bar" href="#/programs/${r.p.id}/tasks" ${go(r.p.id)}>${inner}</a>` : `<div class="thd-bar">${inner}</div>`;
        }).join("")}</div>`
          : `<p class="muted" style="margin:0">No time logged in this period.${linked ? " Use Log Time on any task." : ""}</p>`}
      </section>
      <section class="card"><div class="thd-card-head"><h2 class="section-title">Team Utilization</h2>
          ${linked ? `<span class="thd-card-actions"><button type="button" class="text-btn" data-workhours>${icons.clock} Work Hours</button><button type="button" class="text-btn" data-holidays>${icons.calendar} My Time Off</button></span>` : ""}</div>
        ${util.length ? `<div class="thd-bars">${util.map((u) => `
          <button type="button" class="thd-bar" data-person="${u.p.id}" title="${esc([`${u.w.label}: ${fmtH(u.w.hours)} a day × ${u.days} day${u.days === 1 ? "" : "s"} = ${fmtH(u.w.hours * u.days)}`,
            u.off ? `${u.off} day${u.off === 1 ? "" : "s"} off: ${[...offDays[u.p.id]].sort().map((x) => { const h = (d.holidays ?? []).find((y) => y.person_id === u.p.id && y.holiday_date === x); return `${fmtDay(x)} ${h ? offLabel(h) : ""}`.trim(); }).join(", ")}` : ""].filter(Boolean).join("\n"))}"><span>${esc(u.p.full_name)}${u.off ? ` <small class="muted">· ${u.off} day${u.off === 1 ? "" : "s"} off</small>` : ""}</span><i><b class="${u.pct > 100 ? "over" : ""}" style="width:${pct(u.pct ?? 0)}"></b></i><em>${u.pct == null ? "Time Off" : `${u.pct}%`} · ${fmtH(u.h)}</em></button>`).join("")}</div>
          <p class="muted small" style="margin:8px 0 0">Hours logged ÷ (${capDays} working day${capDays === 1 ? "" : "s"} so far${offTotal ? ", minus each person's own days off," : ""} × ${sameHours ? fmtH(util[0].w.hours) : "each person's work hours a day"}).${sameHours ? "" : " Point at a name for the details."}</p>`
          : '<p class="muted" style="margin:0">No team members yet.</p>'}
      </section>
    </div>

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
