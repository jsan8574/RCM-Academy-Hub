// Leadership report: one program's or project's report, opened from a private link
// (report.html#<key>). No sign-in. The database returns only that program's data.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { esc, icons, LIKERT, PROGRAM_STATUS, PROGRAM_TYPE, STEP_TYPE } from "./ui.js";
import { PERIODS, hoursView, usedPrograms, programLabel, hasGeneral, GENERAL, wireDayTable } from "./hours-view.js";

const root = document.getElementById("root");
const DAY = 86400000;
const NOT_SET = "Not Set";
const filters = {};

const day = (s) => (s ? new Date(`${String(s).slice(0, 10)}T00:00:00`) : null);
const fmt = (s) => (s ? day(s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
const fmtTime = (s) => new Date(s).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const meter = (p) => `<span class="meter${p < 40 ? " low" : ""}"><i style="width:${p}%"></i></span>${p}%`;
const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`);
const lines = (s) => (s ?? "").split(/\r?\n/).map((l) => l.replace(/^[-•*\d.)\s]+/, "").trim()).filter(Boolean);
function workingDays(a, b) {
  let n = 0;
  for (const d = day(a); d <= day(b); d.setDate(d.getDate() + 1)) if (d.getDay() % 6) n++;
  return n;
}

// ---------------------------------------------------------------------
// Plain-language meanings, shown when leaders hover (or tap) a figure,
// and listed in "How To Read This Report"
// ---------------------------------------------------------------------
const INFO = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
const tip = (title, text) => `data-tip-title="${esc(title)}" data-tip="${esc(text)}"`;
const DEF = {
  sessions: "Live sessions that have taken place so far.",
  attendRate: "Present learners ÷ seats. A seat is one learner expected at one session, so 10 learners × 3 sessions = 30 seats.",
  present: "Learners whose attendance is confirmed: they stayed 75% or more of the session (Teams report), or a trainer marked them present.",
  partial: "Learners who stayed 25–74% of the session. The trainer records a short reason for each, such as joining late or leaving early.",
  absent: "Learners who didn't join, or stayed under 25% of the session.",
  learnerTime: "Every learner's time in the session added up, from the Teams reports. It isn't the session length: 6 learners who each stayed 1.5 hours add up to 9 hours.",
  responses: "Learners who submitted the survey, out of the active learners it is assigned to. Answers are shown without names.",
  rating: "The average star rating, from 1 (lowest) to 5 (highest).",
  agree: "The share of answers that were Agree or Strongly Agree.",
  nps: "Net Promoter Score: % who answered 9–10 minus % who answered 0–6, from −100 to +100. Above 0 is good, above 50 is excellent.",
  learners: "People enrolled in this program who are still taking part. Anyone who dropped out is listed in the table but not counted in the figures.",
  completed: "Learners who finished every required step of the learning journey. Optional steps aren't needed. The % is out of active learners (drop-outs not counted).",
  throughput: "Of everyone who was ever enrolled, including those who dropped out, the share who completed the program. It shows how many people made it all the way through.",
  progress: "The average share of required steps finished, across active learners. 50% means learners are, on average, halfway through the journey.",
  overdue: "Active learners who haven't completed and are past their due date (their own date if they were given extra time).",
  didNotComplete: "The program has ended, so these learners can no longer finish. They didn't complete every required step, for example they missed a live session and no make-up session was held. The % is out of active learners.",
  score: "The average of graded assessment scores. Surveys and ungraded steps aren't included.",
  aPassed: "Learners who passed, out of the active learners each assessment is assigned to. Learners the team marked as completed count as passed.",
  aScore: "The average of each learner's best score. Learners who haven't taken it yet aren't included.",
  aFirstTry: "Learners who passed on their first attempt, out of the learners who took it.",
  aStill: "Learners who haven't passed yet: they took it and didn't reach the pass mark, or haven't taken it.",
  aSpread: "Each learner's best score, grouped by range.",
  aQuestion: "How often learners answered this question correctly, across every submitted attempt. Matching and crossword answers count by the share of points earned.",
  stepDone: "Learners who completed this step, out of the active learners it is assigned to.",
  rowProgress: "Required steps finished, out of the required steps assigned to this learner.",
};
const L_STATUS = {
  Completed:     { pill: "good", color: "#4a9a4e", text: "Finished every required step." },
  "Completed Late": { pill: "good", color: "#8cbf6e", text: "The program had ended, but the learner was given extra time (Allow To Finish) and then finished every required step. Counted in Completed." },
  "In Progress": { pill: "prog", color: "#2677b8", text: "Started, not finished yet, and not close to the due date." },
  "Due Soon":    { pill: "warn", color: "#e6a532", text: "Not finished, and due within the next 7 days." },
  Overdue:       { pill: "crit", color: "#d0504a", text: "Not finished, and past the due date." },
  "Not Started": { pill: "",     color: "#b4c4d2", text: "Enrolled, but hasn't started any step yet." },
  "Finishing Late": { pill: "warn", color: "#b9853a", text: "The program has ended, but the learner was given extra time to finish some steps, and that time hasn't run out yet." },
  "Did Not Complete": { pill: "crit", color: "#9e3a35", text: "The program has ended and the learner didn't finish every required step, for example they missed a live session and no make-up session was held. This is final." },
  "Dropped Out": { pill: "",     color: "#7d8c9a", hatch: true, text: "Left the program. Listed for reference with the reason, and not counted in the figures." },
};
const T_STATUS = {
  Done:          { pill: "good", color: "#4a9a4e", text: "Finished." },
  "In Progress": { pill: "prog", color: "#2677b8", text: "Being worked on, and not past its due date." },
  "Not Started": { pill: "",     color: "#b4c4d2", text: "Not started yet, and not past its due date." },
  "On Hold":     { pill: "teal", color: "#7d8c9a", hatch: true, text: "Paused on purpose. Not counted as overdue." },
  Blocked:       { pill: "warn", color: "#e6a532", text: "Can't move forward until something else is resolved." },
  Overdue:       { pill: "crit", color: "#d0504a", text: "Not finished, and past its due date." },
};
const STEP_DONE_RULES = [
  ["Module or Document", "the learner opens it and marks it done"],
  ["Live Session", "attendance is confirmed (from Teams or by the trainer)"],
  ["Assessment", "the learner passes with the required score"],
  ["Survey", "the learner submits it"],
  ["Upload", "the trainer approves the file"],
];

async function start() {
  // #<key> = one program's report; #hours/<key> = the department's Tasks & Hours;
  // #dashboard/<key> = the department's Dashboard
  const hash = location.hash.replace(/^#/, "").trim();
  const kind = hash.match(/^(hours|dashboard)\//)?.[1] ?? "";
  const token = kind ? hash.slice(kind.length + 1) : hash;
  const rpc = { hours: "hours_report_data", dashboard: "dashboard_report_data" }[kind] ?? "report_data";
  let data = null;
  const call = async (name) => {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: SUPABASE_KEY, "content-type": "application/json" },
      body: JSON.stringify({ p_token: token }),
    });
    return r.ok ? r.json() : null;
  };
  if (/^[0-9a-f]{64}$/.test(token)) {
    try {
      // A program's report also gets its live-session attendance (update 32) and survey results
      // (update 33); each is skipped if that update hasn't been run yet
      const extra = (name) => (kind ? null : call(name).catch(() => null));
      const [main, sessions, surveys, more, late, tests, time] = await Promise.all([call(rpc), extra("report_session_data"), extra("report_survey_data"),
        kind === "hours" ? call("hours_report_extras").catch(() => null) : null,   // holidays + work hours (update 34)
        kind === "hours" ? null : call("report_extension_data").catch(() => null),   // steps reopened after the program ended (update 35)
        extra("report_assessment_data"),
        kind === "hours" ? call("hours_report_daily").catch(() => null) : null]);   // shifts, admin, ad hoc and idle time (update 42);   // assessment results (update 39)
      data = main;
      if (data && more && typeof more === "object") Object.assign(data, { holidays: more.holidays ?? [], markets: more.markets ?? {}, work_hours: more.work_hours ?? [] });
      if (data && time && typeof time === "object") Object.assign(data, { shifts: time.shifts ?? [], staff_time: time.staff_time ?? [] });
      if (data && Array.isArray(sessions)) data.sessions = sessions;
      if (data && Array.isArray(surveys)) data.surveys = surveys;
      if (data && Array.isArray(late)) data.extensions = late;
      if (data && Array.isArray(tests)) data.assessments = tests;
    } catch { /* shown below */ }
  }
  if (!data) {
    root.innerHTML = `<main class="report"><div class="empty card"><div><strong>This Report Link Isn't Available</strong>
      It may have been turned off or replaced. Please ask for a new link.</div></div></main>`;
    return;
  }
  if (kind === "dashboard") {
    document.title = `Training Dashboard · ${data.brand?.team_name ?? "Report"}`;
    root.innerHTML = '<main class="report dash-report"></main>';
    (await import("./pages/dashboard.js")).renderSharedDashboard(root.querySelector("main"), data);
  } else if (kind === "hours") renderHours(data); else render(data);
}

// ---------------------------------------------------------------------
// Tasks & Hours (the department's link): same figures as the Tasks & Hours page
// ---------------------------------------------------------------------
const hoursFilters = { period: "month", program: "", person: "" };
function renderHours(d) {
  const brand = d.brand ?? {};
  const used = usedPrograms(d);
  document.title = `Tasks & Hours · ${brand.team_name ?? "Report"}`;
  root.innerHTML = `
    <main class="report hours-report">
      <header class="topbar">
        <div>
          <p class="report-brand">${esc([brand.platform_name, brand.team_name].filter(Boolean).join(" · "))}</p>
          <h1>Tasks &amp; Hours</h1>
          <p>The team's deliverables, deadlines and time across every program.</p>
        </div>
        <div class="top-actions">
          <span class="muted small">Updated ${esc(new Date(d.generated_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }))}</span>
          <div class="seg seg-sm" role="group" aria-label="Period">
            ${Object.entries(PERIODS).map(([k, l]) => `<button type="button" data-period="${k}" class="${k === hoursFilters.period ? "on" : ""}">${l}</button>`).join("")}
          </div>
          <button type="button" class="text-btn" data-print>${icons.print} Print</button>
        </div>
      </header>
      <details class="card report-legend">
        <summary>${INFO} How To Read This Report <span class="muted small">Tip: point at any figure to see what it means.</span></summary>
        <div class="legend-grid">
          <div><h3>Figures</h3><dl class="legend-list">
            <div><dt>Hours Logged</dt><dd>Time the team logged on program tasks, admin tasks and ad hoc work, counted on the days it was worked. Delivered live sessions are added automatically from the Teams reports.</dd></div>
            <div><dt>Utilization</dt><dd>Hours logged ÷ expected hours so far. Expected hours are each person's shift minus breaks (for example 9 − 1 − 0.5 = 7.5 h) on their work days, minus their own days off. Over 100% means more than a full day's work was logged.</dd></div>
            <div><dt>Admin Tasks And Ad Hoc</dt><dd>Regular admin work and unplanned requests that aren't on a program's task list. They count toward utilization. “${GENERAL}” means the time wasn't for one program or project.</dd></div>
            <div><dt>Idle</dt><dd>Time a person was available but couldn't work, with the reason. Shown, but not counted toward utilization.</dd></div>
            <div><dt>Not Logged</dt><dd>Expected hours with nothing logged yet, added up day by day.</dd></div>
            <div><dt>Learners Covered</dt><dd>Learners marked present at each live session, from the Teams report or marked by a trainer.</dd></div>
          </dl></div>
          <div><h3>Task Statuses</h3><dl class="legend-list">
            ${Object.entries(T_STATUS).map(([k, x]) => `<div><dt>${swatch(x)}${esc(k)}</dt><dd>${esc(x.text)}</dd></div>`).join("")}
            <div><dt>N/A</dt><dd>No longer needed. Not counted.</dd></div>
          </dl></div>
        </div>
      </details>
      <div class="filter-bar" style="margin-top:14px"><div class="filter-chips">
        ${used.length > 1 || hasGeneral(d) ? `<select class="chip-select" data-hf="program" aria-label="Program"><option value="">All Programs</option>${used.map((p) => `<option value="${p.id}">${esc(programLabel(p))}</option>`).join("")}${hasGeneral(d) ? `<option value="general">${GENERAL}</option>` : ""}</select>` : ""}
        <select class="chip-select" data-hf="person" aria-label="Person"><option value="">Everyone</option>${(d.team ?? []).filter((p) => p.is_active).map((p) => `<option value="${p.id}">${esc(p.full_name)}</option>`).join("")}<option value="none">Unassigned</option></select>
      </div></div>
      <div data-hours style="margin-top:12px"></div>
    </main>`;
  const box = root.querySelector("[data-hours]");
  const draw = () => { box.innerHTML = hoursView(d, hoursFilters, { linked: false, tip }); };
  wireDayTable(box);
  root.querySelector("[data-print]").addEventListener("click", () => print());
  root.querySelectorAll("[data-period]").forEach((b) => b.addEventListener("click", () => {
    hoursFilters.period = b.dataset.period;
    root.querySelectorAll("[data-period]").forEach((x) => x.classList.toggle("on", x === b));
    draw();
  }));
  root.querySelectorAll("[data-hf]").forEach((el) => el.addEventListener("change", () => { hoursFilters[el.dataset.hf] = el.value; draw(); }));
  box.addEventListener("click", (e) => {
    const p = e.target.closest("[data-person]");
    if (p) { hoursFilters.person = p.dataset.person; root.querySelector('[data-hf="person"]').value = p.dataset.person; draw(); }
  });
  draw();
}

function render(d) {
  const p = d.program;
  const brand = d.brand ?? {};
  const project = p.type === "project";
  d.hours = d.options?.hours !== false;
  setStatuses(d);   // the notice and legend need each learner's status
  document.title = `${p.title} · Report`;
  const dates = p.start_date && p.due_date
    ? `${fmt(p.start_date)} – ${fmt(p.due_date)} · ${plural(workingDays(p.start_date, p.due_date), "working day")}`
    : p.due_date ? `Due ${fmt(p.due_date)}` : "";
  const showLearners = !project && d.learners.length;
  root.innerHTML = `
    <main class="report">
      <header class="topbar">
        <div>
          <p class="report-brand">${esc([brand.platform_name, brand.team_name].filter(Boolean).join(" · "))}</p>
          <h1>${esc(p.title)}</h1>
          <p>${[PROGRAM_TYPE[p.type] ?? "", p.client ? esc(p.client) : "", `<span class="pill ${PROGRAM_STATUS[p.status]?.pill ?? ""}">${PROGRAM_STATUS[p.status]?.label ?? esc(p.status)}</span>`]
            .filter(Boolean).join(" · ")}</p>
          <p class="muted small">${[dates, p.owner ? `Owner: ${esc(p.owner)}` : ""].filter(Boolean).join(" · ")}</p>
        </div>
        <div class="top-actions">
          <span class="muted small">Updated ${esc(new Date(d.generated_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }))}</span>
          <button type="button" class="text-btn" data-print>${icons.print} Print</button>
        </div>
      </header>
      ${isClosed(p) && showLearners ? `<div class="notice info report-closed">${icons.check}<span>This program has ended${p.due_date ? ` (${fmt(p.due_date)})` : ""}. Learners who didn't finish every required step are shown as <b>Did Not Complete</b>. This is final, not overdue.${d.learners.some((l) => l.status === "Finishing Late") ? " Learners given extra time to finish some steps are shown as <b>Finishing Late</b> until their time runs out." : ""}</span></div>` : ""}
      ${legendSection(d, showLearners)}
      ${aboutSection(d)}
      ${notesSection(d)}
      ${showLearners ? learnersSection(d) : ""}
      ${!project ? attendanceSection(d) : ""}
      ${!project ? assessmentSection(d) : ""}
      ${!project ? surveySection(d) : ""}
      ${!project && d.steps.length ? journeySection(d) : ""}
      ${d.tasks.length ? tasksSection(d) : ""}
      ${project && !d.tasks.length ? '<div class="empty card"><div><strong>No Tasks Yet</strong>Tasks will show here once they are added.</div></div>' : ""}
      ${!project && !d.learners.length ? '<div class="empty card"><div><strong>No Learners Yet</strong>Progress will show here once learners are enrolled.</div></div>' : ""}
    </main>`;
  root.querySelector("[data-print]").addEventListener("click", () => print());
  wire(d);
}

// ---------------------------------------------------------------------
// How To Read This Report
// ---------------------------------------------------------------------
const swatch = (s) => `<i class="sw${s.hatch ? " hatch" : ""}" style="--c:${s.color}"></i>`;
function legendSection(d, showLearners) {
  const defs = (rows) => `<dl class="legend-list">${rows.map(([t, x, sw]) => `<div><dt>${sw ?? ""}${esc(t)}</dt><dd>${esc(x)}</dd></div>`).join("")}</dl>`;
  return `
    <details class="card report-legend">
      <summary>${INFO} How To Read This Report <span class="muted small">Tip: point at any figure or bar to see what it means.</span></summary>
      <div class="legend-grid">
        ${showLearners ? `
          <div><h3>Figures</h3>${defs([
            ["Learners", DEF.learners], ["Completed", DEF.completed], ["Throughput", DEF.throughput],
            ["Average Progress", DEF.progress], isClosed(d.program) ? ["Did Not Complete", DEF.didNotComplete] : ["Overdue", DEF.overdue], ["Average Score", DEF.score]])}</div>
          <div><h3>Learner Statuses</h3>${defs(Object.entries(statusDefs(isClosed(d.program), d)).map(([k, s]) => [k, s.text, swatch(s)]))}</div>
          <div><h3>When A Step Counts As Completed</h3>${defs(STEP_DONE_RULES)}
            <p class="muted small">A trainer can also mark a step completed for a learner, for example after an offline session.</p></div>` : ""}
        ${(d.sessions ?? []).length ? `
          <div><h3>Live Session Attendance</h3>${defs([["Present", DEF.present], ["Partial", DEF.partial], ["Absent", DEF.absent],
            ["Attendance Rate", DEF.attendRate], ["Total Learner Time", DEF.learnerTime]])}</div>` : ""}
        ${(d.assessments ?? []).length ? `
          <div><h3>Assessment Results</h3>${defs([["Passed", DEF.aPassed], ["Average Score", DEF.aScore], ["First-Try Pass", DEF.aFirstTry],
            ["Still To Pass", DEF.aStill], ["Answered Correctly", DEF.aQuestion]])}</div>` : ""}
        ${(d.surveys ?? []).length ? `
          <div><h3>Survey Results</h3>${defs([["Responses", DEF.responses], ["Average Rating", DEF.rating],
            ["Agree", DEF.agree], ["Net Promoter Score", DEF.nps]])}</div>` : ""}
        ${d.tasks.length ? `
          <div><h3>Task Statuses</h3>${defs([...Object.entries(T_STATUS).map(([k, s]) => [k, s.text, swatch(s)]),
            ["N/A", "No longer needed. Not counted in the figures."]])}</div>` : ""}
      </div>
    </details>`;
}

// ---------------------------------------------------------------------
// Overview, objectives, and the team's update for leadership
// ---------------------------------------------------------------------
function aboutSection(d) {
  const p = d.program;
  const objectives = lines(p.objectives);
  if (!p.overview && !objectives.length) return "";
  return `
    <section class="report-section">
      <h2>About This ${p.type === "project" ? "Project" : "Program"}</h2>
      <div class="card about-grid ${p.overview && objectives.length ? "" : "one"}">
        ${p.overview ? `<div><h3>Overview</h3><p class="prose-text">${esc(p.overview)}</p>
          ${p.audience ? `<p class="muted small"><b>Audience:</b> ${esc(p.audience)}</p>` : ""}</div>` : ""}
        ${objectives.length ? `<div><h3>Objectives</h3><ul class="objectives">${objectives.map((o) => `<li>${esc(o)}</li>`).join("")}</ul></div>` : ""}
      </div>
    </section>`;
}

const NOTE_PARTS = [
  ["highlights", "Highlights", "star"], ["challenges", "Challenges", "alert"],
  ["shout_outs", "Shout-Outs", "heart"], ["pending_items", "Pending Items", "clock"],
];
const NOTE_ICON = {
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
};
function notesSection(d) {
  const n = d.notes;
  if (!n) return "";
  const parts = NOTE_PARTS.filter(([k]) => n[k]);
  const plan = (n.action_plan ?? []).filter((a) => a.action);
  if (!parts.length && !plan.length) return "";
  return `
    <section class="report-section">
      <h2>Update From The Team <span class="muted small">${n.updated_at ? `· ${esc(fmt(n.updated_at))}` : ""}</span></h2>
      ${parts.length ? `<div class="note-grid" style="--n:${parts.length}">${parts.map(([k, label, ic]) => `
        <div class="card note-card note-${ic}">
          <h3><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NOTE_ICON[ic]}</svg>${label}</h3>
          ${noteBody(n[k])}
        </div>`).join("")}</div>` : ""}
      ${plan.length ? `
        <h3 class="sub-title">Action Plan</h3>
        <div class="table-wrap"><table class="data" data-nosort>
          <thead><tr><th style="width:40px">#</th><th>Action</th><th>Owner</th><th>Target Date</th></tr></thead>
          <tbody>${plan.map((a, i) => `<tr><td class="muted">${i + 1}</td><td><strong>${esc(a.action)}</strong></td>
            <td>${esc(a.owner ?? "")}</td><td>${a.due ? esc(fmt(a.due)) : '<span class="muted">To be set</span>'}</td></tr>`).join("")}</tbody>
        </table></div>` : ""}
    </section>`;
}
// Several lines read as a list; one paragraph stays a paragraph
function noteBody(text) {
  const ls = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return ls.length > 1
    ? `<ul>${ls.map((l) => `<li>${esc(l.replace(/^[-•*]\s*/, ""))}</li>`).join("")}</ul>`
    : `<p>${esc(ls[0] ?? "")}</p>`;
}

// ---------------------------------------------------------------------
// Charts: a 100% status bar with a legend, and the throughput funnel
// ---------------------------------------------------------------------
function statusBar(counts, defs, total, noun) {
  const keys = Object.keys(defs).filter((k) => counts[k]);
  if (!total) return '<p class="muted small">Nothing to show for these filters.</p>';
  const label = (k) => `${k}: ${plural(counts[k], noun)} (${pct(counts[k], total)}%)`;
  return `
    <div class="stackbar" role="img" aria-label="${esc(keys.map(label).join(", "))}">
      ${keys.map((k) => `<span class="${defs[k].hatch ? "hatch" : ""}" style="flex:${counts[k]};--c:${defs[k].color}" ${tip(label(k), defs[k].text)}></span>`).join("")}
    </div>
    <ul class="chart-legend">
      ${Object.keys(defs).map((k) => `<li ${tip(label(k), defs[k].text)} tabindex="0" class="${counts[k] ? "" : "zero"}">${swatch(defs[k])}<span>${k}</span><b>${counts[k] ?? 0}</b><span class="muted">${pct(counts[k] ?? 0, total)}%</span></li>`).join("")}
    </ul>`;
}

function funnel(rows) {
  const all = rows.length;
  const started = rows.filter((l) => l.started || l.pct > 0).length;
  const done = rows.filter((l) => l.status === "Completed" || l.status === "Completed Late").length;
  const dropped = rows.filter((l) => l.status === "Dropped Out").length;
  const bars = [
    ["Enrolled", all, "Everyone enrolled in the program, including anyone who later dropped out."],
    ["Started", started, "Enrolled learners who started at least one step (drop-outs included if they had started)."],
    ["Completed", done, DEF.throughput],
  ];
  return `
    <div class="funnel">
      ${bars.map(([k, n, text]) => `
        <div class="funnel-row" ${tip(`${k}: ${n} (${pct(n, all)}%)`, text)} tabindex="0">
          <span class="funnel-label">${k}</span>
          <span class="funnel-track"><i style="width:${all ? Math.max(pct(n, all), n ? 2 : 0) : 0}%"></i></span>
          <b>${n}</b><span class="muted">${pct(n, all)}%</span>
        </div>`).join("")}
    </div>
    <p class="muted small" style="margin:8px 0 0">${dropped ? `${plural(dropped, "learner")} dropped out along the way.` : "No one has dropped out."}</p>`;
}

// ---------------------------------------------------------------------
// Training programs: learners
// ---------------------------------------------------------------------
const GROUPS = { department: "Department", designation: "Designation", market: "Market", manager: "Reporting Manager" };
// A program marked Completed (or Archived) has ended: anyone who hadn't finished is final, not overdue
const isClosed = (p) => ["completed", "archived"].includes(p.status);
const CLOSED_STATUSES = ["Completed", "Did Not Complete", "Dropped Out"];
const LATE_STATUSES = ["Completed Late", "Finishing Late"];   // only listed when someone has them
const ENDED_ONLY = ["Did Not Complete", ...LATE_STATUSES];
const statusDefs = (closed, d) => Object.fromEntries(Object.entries(L_STATUS).filter(([k]) => (closed
  ? CLOSED_STATUSES.includes(k) || (LATE_STATUSES.includes(k) && (d?.learners ?? []).some((l) => l.status === k))
  : !ENDED_ONLY.includes(k))));
const isoToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
// ext: the learner's steps reopened after the program ended (Allow To Finish, update 35)
function learnerStatus(l, closed, ext) {
  if (l.dropped_at) return "Dropped Out";
  if (l.pct >= 100) return closed && ext?.steps.some((s) => s.required && s.done) ? "Completed Late" : "Completed";
  if (closed) return ext && ext.until >= isoToday() && ext.steps.some((s) => !s.done) ? "Finishing Late" : "Did Not Complete";
  const due = l.due ? new Date(`${l.due}T23:59:59`).getTime() : null;
  if (due && due < Date.now()) return "Overdue";
  if (due && due - Date.now() <= 7 * DAY) return "Due Soon";
  return l.started ? "In Progress" : "Not Started";
}

function setStatuses(d) {
  d.closed = isClosed(d.program);
  const extBy = Object.fromEntries((d.extensions ?? []).map((x) => [x.name, x]));
  d.learners.forEach((l) => { l.ext = extBy[l.name] ?? null; l.status = learnerStatus(l, d.closed, l.ext); });
}
function learnersSection(d) {
  setStatuses(d);
  // Live sessions each learner missed (absent, or partial), from Live Session Attendance
  for (const x of d.sessions ?? []) {
    for (const nm of x.absent_people ?? []) (d.missed ??= {})[nm] = [...(d.missed?.[nm] ?? []), x.title];
    for (const pp of x.partial_people ?? []) (d.missed ??= {})[pp.name] = [...(d.missed?.[pp.name] ?? []), `${x.title} (partial)`];
    for (const nm of x.recording_people ?? []) (d.missed ??= {})[nm] = [...(d.missed?.[nm] ?? []), `${x.title} (watched the recording)`];
  }
  d.learners.sort((a, b) => !!a.dropped_at - !!b.dropped_at);   // drop-outs last
  const opts = (k) => [...new Set(d.learners.map((l) => l[k] || NOT_SET))].sort((a, b) => (a === NOT_SET) - (b === NOT_SET) || a.localeCompare(b));
  const groupSelects = Object.entries(GROUPS).filter(([k]) => opts(k).length > 1 || opts(k)[0] !== NOT_SET)
    .map(([k, label]) => `<select class="select" data-lf="${k}"><option value="">All ${label}s</option>${opts(k).map((v) => `<option>${esc(v)}</option>`).join("")}</select>`).join("");
  const th = (label, text) => `<th><span class="th-tip" ${tip(label, text)}>${label} ${INFO}</span></th>`;
  return `
    <section class="report-section">
      <h2>Learner Progress</h2>
      <div class="toolbar">
        <input class="input search" type="search" placeholder="Search learners" data-lf="q">
        <select class="select" data-lf="status"><option value="">All Statuses</option>${Object.keys(statusDefs(d.closed, d)).map((s) => `<option>${s}</option>`).join("")}</select>
        ${groupSelects}
        <span class="count" data-lcount></span>
      </div>
      <div data-lkpi></div>
      <div class="chart-grid">
        <div class="card chart-card"><h3>Where Learners Are</h3><p class="muted small">Every learner by status, as a share of all enrolled.</p><div data-lstatus></div></div>
        <div class="card chart-card"><h3>Throughput</h3><p class="muted small">How many learners made it from enrollment to completion.</p><div data-lfunnel></div></div>
      </div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Learner</th>${th("Status", "Where the learner is. See How To Read This Report for each status.")}${th("Progress", DEF.rowProgress)}${th("Avg Score", DEF.score)}<th>Due</th><th>Last Activity</th></tr></thead>
        <tbody data-lrows></tbody>
      </table></div>
    </section>`;
}

// Allow To Finish: which steps were reopened, and until when
function lateNote(l) {
  if (!l.ext) return "";
  const left = l.ext.steps.filter((s) => !s.done).map((s) => s.title);
  if (l.status === "Finishing Late") return `<div class="muted small">Extra time until ${esc(fmt(l.ext.until))}: ${esc(left.join(", "))}</div>`;
  if (l.status === "Completed Late") return `<div class="muted small">Finished with extra time (until ${esc(fmt(l.ext.until))})</div>`;
  if (l.status === "Did Not Complete") return `<div class="muted small">Extra time ended ${esc(fmt(l.ext.until))}${left.length ? `; not finished: ${esc(left.join(", "))}` : ""}</div>`;
  return "";
}

function drawLearners(d) {
  const f = filters;
  const q = (f.q ?? "").toLowerCase();
  const rows = d.learners.filter((l) =>
    (!q || l.name.toLowerCase().includes(q)) && (!f.status || l.status === f.status) &&
    Object.keys(GROUPS).every((k) => !f[k] || (l[k] || NOT_SET) === f[k]));
  // Drop-outs are listed but don't count toward the figures (throughput includes them)
  const active = rows.filter((l) => l.status !== "Dropped Out");
  const n = active.length;
  const counts = {};
  rows.forEach((l) => { counts[l.status] = (counts[l.status] ?? 0) + 1; });
  const count = (s) => counts[s] ?? 0;
  const doneN = count("Completed") + count("Completed Late");   // late finishers count as completed
  const scores = active.map((l) => l.avg_score).filter((v) => v != null);
  const kpi = (title, def, body, cls = "") => `<div class="card kpi ${cls}" tabindex="0" ${tip(title, def)}><span class="label">${title} ${INFO}</span>${body}</div>`;
  root.querySelector("[data-lcount]").textContent = `${rows.length} of ${plural(d.learners.length, "learner")}`;
  root.querySelector("[data-lkpi]").innerHTML = `
    <div class="kpi-grid five">
      ${kpi("Learners", DEF.learners, `<b>${n}</b><span class="muted small">${d.closed ? [`${doneN} completed`, count("Finishing Late") && `${count("Finishing Late")} finishing late`, `${count("Did Not Complete")} did not complete`].filter(Boolean).join(" · ") : `${count("In Progress") + count("Due Soon")} in progress · ${count("Not Started")} not started`}${count("Dropped Out") ? ` · ${count("Dropped Out")} dropped out` : ""}</span>`)}
      ${kpi("Completed", DEF.completed, `<b>${doneN} <small>${pct(doneN, n)}%</small></b><span class="muted small">of active learners${count("Completed Late") ? ` · ${count("Completed Late")} late` : ""}</span>`)}
      ${kpi("Throughput", DEF.throughput, `<b>${pct(doneN, rows.length)}%</b><span class="muted small">${doneN} of ${plural(rows.length, "learner")} ever enrolled</span>`, "accent")}
      ${kpi("Average Progress", DEF.progress, `<b>${n ? Math.round(active.reduce((a, l) => a + l.pct, 0) / n) : 0}%</b><span class="muted small">${scores.length ? `average score ${Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)}%` : "no scores yet"}</span>`)}
      ${d.closed
        ? kpi("Did Not Complete", DEF.didNotComplete, `<b>${count("Did Not Complete")} <small>${pct(count("Did Not Complete"), n)}%</small></b><span class="muted small">program ended · final</span>`, count("Did Not Complete") ? "warn" : "")
        : kpi("Overdue", DEF.overdue, `<b>${count("Overdue")}</b><span class="muted small">${count("Due Soon")} due within 7 days</span>`, count("Overdue") ? "warn" : "")}
    </div>`;
  root.querySelector("[data-lstatus]").innerHTML = statusBar(counts, statusDefs(d.closed, d), rows.length, "learner");
  root.querySelector("[data-lfunnel]").innerHTML = funnel(rows);
  root.querySelector("[data-lrows]").innerHTML = rows.length ? rows.map((l) => `
    <tr><td class="name"><strong>${esc(l.name)}</strong><span>${esc([l.designation, l.market].filter(Boolean).join(" · "))}</span></td>
      <td><span class="pill ${L_STATUS[l.status].pill}" ${tip(l.status, L_STATUS[l.status].text)}>${l.status}</span>${l.drop_reason ? `<div class="muted small">${esc(l.drop_reason)}</div>` : ""}${l.status === "Did Not Complete" && d.missed?.[l.name] ? `<div class="muted small">Missed: ${esc(d.missed[l.name].join(", "))}</div>` : ""}${lateNote(l)}</td>
      <td data-sort="${l.pct}">${meter(l.pct)} <span class="muted small">${l.done} of ${l.total}</span></td>
      <td>${l.avg_score == null ? "" : `${l.avg_score}%`}</td>
      <td data-sort="${(l.status === "Finishing Late" ? l.ext.until : l.due) ?? ""}">${l.status === "Finishing Late" ? `${fmt(l.ext.until)} <span class="muted small">(extra time)</span>` : fmt(l.due)}</td>
      <td data-sort="${l.last_activity ?? ""}">${l.last_activity ? fmt(l.last_activity) : ""}</td></tr>`).join("")
    : '<tr><td colspan="6" class="muted">No learners match these filters.</td></tr>';
}

// ---------------------------------------------------------------------
// Learning journey: the program's agenda, with completion for each step
// ---------------------------------------------------------------------
// ---------------------------------------------------------------------
// Live Session Attendance (update 32): one row per session that has happened
// ---------------------------------------------------------------------
function attendanceSection(d) {
  const S = d.sessions ?? [];
  if (!S.length) return "";
  const sum = (k) => S.reduce((a, x) => a + Number(x[k] ?? 0), 0);
  const seats = sum("assigned"), present = sum("present"), partial = sum("partial"), absent = sum("absent"), caughtUp = sum("recording");
  const reasons = {};
  for (const x of S) for (const [r, n] of Object.entries(x.reasons ?? {})) reasons[r] = (reasons[r] ?? 0) + Number(n);
  const kpi = (title, def, body, cls = "") => `<div class="card kpi ${cls}" tabindex="0" ${tip(title, def)}><span class="label">${title} ${INFO}</span>${body}</div>`;
  const when = (x) => x.session_start
    ? `${fmtTime(x.session_start)}${x.session_end ? ` – ${new Date(x.session_end).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : ""}` : "";
  const th = (label, text) => `<th><span class="th-tip" ${tip(label, text)}>${label} ${INFO}</span></th>`;
  return `
    <section class="report-section">
      <h2>Live Session Attendance</h2>
      <p class="muted small" style="margin:-4px 0 10px">Who attended each live session, from the Teams attendance reports.</p>
      <div class="kpi-grid five">
        ${kpi("Sessions", DEF.sessions, `<b>${S.length}</b><span class="muted small">${S.filter((x) => x.has_report).length} with a Teams report</span>`)}
        ${kpi("Attendance Rate", DEF.attendRate, `<b>${pct(present, seats)}%</b><span class="muted small">${present} of ${seats} seats present${caughtUp ? ` · ${caughtUp} caught up on the recording` : ""}</span>`, "accent")}
        ${kpi("Partial Attendance", DEF.partial, `<b>${partial}</b><span class="muted small">${partial ? `${pct(partial, seats)}% of seats` : "none"}</span>`, partial ? "warn" : "")}
        ${kpi("Absent", DEF.absent, `<b>${absent}</b><span class="muted small">${pct(absent, seats)}% of seats</span>`, absent ? "warn" : "")}
        ${kpi("Total Learner Time", DEF.learnerTime, `<b>${fmtMin(sum("minutes"))}</b><span class="muted small">all learners' time added up</span>`)}
      </div>
      ${Object.keys(reasons).length ? `<div class="reason-chips"><span class="muted small">Partial attendance reasons:</span>${Object.entries(reasons).sort((a, b) => b[1] - a[1])
        .map(([r, n]) => `<span class="pill ${r === "No Reason Yet" ? "" : "warn"}">${esc(r)}: ${n}</span>`).join("")}</div>` : ""}
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Session</th>${th("Present", DEF.present)}${th("Partial", DEF.partial)}${th("Absent", DEF.absent)}${th("Total Learner Time", DEF.learnerTime)}<th>Partial And Absent Learners</th></tr></thead>
        <tbody>${S.map((x) => `<tr>
          <td class="name"><strong>${esc(x.title)}</strong><span>${esc(when(x))}${x.has_report ? "" : " · No Teams report yet"}</span></td>
          <td data-sort="${x.present}">${meter(pct(x.present, x.assigned))} <span class="muted small">${x.present} of ${x.assigned}</span></td>
          <td data-sort="${x.partial}">${x.partial ? `<b>${x.partial}</b>` : '<span class="muted">0</span>'}</td>
          <td data-sort="${x.absent}">${x.absent ? `<b>${x.absent}</b>` : '<span class="muted">0</span>'}</td>
          <td data-sort="${x.minutes}">${x.has_report ? `${fmtMin(Number(x.minutes))}${Number(x.present) + Number(x.partial) > 1 ? `<div class="muted small">${Number(x.present) + Number(x.partial)} learners × about ${fmtMin(Math.round(Number(x.minutes) / (Number(x.present) + Number(x.partial))))}</div>` : ""}` : '<span class="muted">–</span>'}</td>
          <td class="who">${(x.partial_people ?? []).map((p) => `<div><b>${esc(p.name)}</b> <span class="muted small">Partial · ${fmtMin(Number(p.minutes))} · ${esc(p.reason)}</span></div>`).join("")}
            ${(x.absent_people ?? []).length ? `<div><span class="muted small">Absent: ${esc(x.absent_people.join(", "))}</span></div>` : ""}
            ${(x.recording_people ?? []).length ? `<div><span class="muted small">Watched the recording instead: ${esc(x.recording_people.join(", "))}</span></div>` : ""}
            ${!(x.partial_people ?? []).length && !(x.absent_people ?? []).length && !(x.recording_people ?? []).length ? '<span class="muted small">Everyone present</span>' : ""}</td>
        </tr>`).join("")}</tbody>
      </table></div>
    </section>`;
}

// ---------------------------------------------------------------------
// Assessment Results (update 39): pass rate, scores and the hardest questions
// ---------------------------------------------------------------------
function assessmentSection(d) {
  const A = d.assessments ?? [];
  if (!A.length) return "";
  const sum = (k) => A.reduce((a, x) => a + Number(x[k] ?? 0), 0);
  const seats = sum("assigned"), passed = sum("passed"), took = sum("took"), firstTry = sum("first_try");
  const scored = A.filter((x) => x.avg_best != null);
  const avg = scored.length ? Math.round(scored.reduce((a, x) => a + Number(x.avg_best) * x.took, 0) / scored.reduce((a, x) => a + x.took, 0)) : null;
  const notTaken = A.reduce((a, x) => a + (x.not_taken ?? []).length, 0);
  const kpi = (title, def, body, cls = "") => `<div class="card kpi ${cls}" tabindex="0" ${tip(title, def)}><span class="label">${title} ${INFO}</span>${body}</div>`;
  const BANDS = ["90–100%", "80–89%", "70–79%", "60–69%", "Under 60%"];
  const bars = (counts, total, mark) => `<div class="bars-h">${BANDS.map((l, i) => {
    const p = pct(counts[i], total);
    const below = mark != null && [100, 89, 79, 69, 59][i] < Number(mark);   // the whole range is under the pass mark
    return `<div class="bar-row"><span class="bar-name">${l}</span><div class="hbar-track${below ? " below" : ""}"><i style="width:${p}%"></i></div><b>${counts[i]}</b><span class="muted small">${p}%</span></div>`;
  }).join("")}</div>`;
  const qRow = (q) => `<li tabindex="0" ${tip(`${q.rate ?? 0}% answered correctly`, DEF.aQuestion)}>
      <span class="aq-text">${esc(q.question)}</span>
      <span class="aq-rate">${meter(Number(q.rate ?? 0))}</span>
      <span class="muted small">${q.correct} of ${q.answered}${q.partly ? ` · ${q.partly} partly` : ""}</span></li>`;
  return `
    <section class="report-section">
      <h2>Assessment Results</h2>
      <p class="muted small" style="margin:-4px 0 10px">How learners did on each assessment. Learners' answers and the correct answers are never shown.</p>
      <div class="kpi-grid">
        ${kpi("Passed", DEF.aPassed, `<b>${pct(passed, seats)}%</b><span class="muted small">${passed} of ${plural(seats, "learner")}${A.length > 1 ? ` across ${A.length} assessments` : ""}</span>`, "accent")}
        ${kpi("Average Score", DEF.aScore, `<b>${avg == null ? "–" : `${avg}%`}</b><span class="muted small">${avg == null ? "no attempts yet" : "best attempt"}</span>`)}
        ${kpi("First-Try Pass", DEF.aFirstTry, `<b>${took ? `${pct(firstTry, took)}%` : "–"}</b><span class="muted small">${took ? `${firstTry} of ${took} who took it` : "no attempts yet"}</span>`)}
        ${kpi("Still To Pass", DEF.aStill, `<b>${seats - passed}</b><span class="muted small">${notTaken ? `${notTaken} haven't taken it yet` : "everyone has taken it"}</span>`, seats - passed ? "warn" : "")}
      </div>
      ${A.map((x) => {
        const qs = (x.questions ?? []).filter((q) => q.answered).slice().sort((a, b) => Number(a.rate) - Number(b.rate));
        const meta = [x.pass_mark != null ? `Pass mark ${Number(x.pass_mark)}%` : "", x.max_attempts ? `Up to ${plural(x.max_attempts, "attempt")}` : "",
          x.avg_minutes != null ? `About ${Math.max(1, Math.round(Number(x.avg_minutes)))} min per attempt` : ""].filter(Boolean).join(" · ");
        return `
        <div class="card survey-report assess-report">
          <div class="card-head">
            <h3>${esc(x.title)}</h3>
            <span class="muted small">${esc(meta)}</span>
          </div>
          <div class="assess-figs">
            <div tabindex="0" ${tip("Passed", DEF.aPassed)}><b>${x.passed}<small> / ${x.assigned}</small></b><span>Passed</span></div>
            <div><b>${x.took}<small> / ${x.assigned}</small></b><span>Took It</span></div>
            <div tabindex="0" ${tip("Average Score", DEF.aScore)}><b>${x.avg_best == null ? "–" : `${x.avg_best}%`}</b><span>Average Score</span></div>
            <div><b>${x.high == null ? "–" : `${x.high}%`}</b><span>Highest</span></div>
            <div><b>${x.low == null ? "–" : `${x.low}%`}</b><span>Lowest</span></div>
            <div tabindex="0" ${tip("First-Try Pass", DEF.aFirstTry)}><b>${x.took ? `${pct(x.first_try, x.took)}%` : "–"}</b><span>First-Try Pass</span></div>
            <div><b>${x.attempts}</b><span>Attempts</span></div>
          </div>
          ${x.took ? `<div class="survey-grid">
            <div class="survey-q"><div class="survey-q-head"><strong>Score Spread</strong><span class="muted small" tabindex="0" ${tip("Score Spread", DEF.aSpread)}>best score per learner ${INFO}</span></div>
              ${bars(x.bands ?? [], x.took, x.pass_mark)}</div>
            <div class="survey-q"><div class="survey-q-head"><strong>Questions, Hardest First</strong><span class="muted small">answered correctly</span></div>
              ${qs.length ? `<ol class="aq-list">${qs.slice(0, 5).map(qRow).join("")}</ol>
                ${qs.length > 5 ? `<details class="more-answers"><summary class="text-btn">Show All ${qs.length} Questions</summary><ol class="aq-list" start="6">${qs.slice(5).map(qRow).join("")}</ol></details>` : ""}`
                : '<p class="muted small">No question details for these attempts.</p>'}</div>
          </div>` : '<p class="muted">No one has taken this assessment yet.</p>'}
          ${(x.not_passed ?? []).length || (x.not_taken ?? []).length ? `<div class="assess-who">
            ${(x.not_passed ?? []).length ? `<div><span class="muted small">Not passed yet:</span> ${x.not_passed.map((p) => `<span class="who-chip"><b>${esc(p.name)}</b> <span class="muted small">${p.best}% · ${plural(p.tries, "attempt")}</span></span>`).join("")}</div>` : ""}
            ${(x.not_taken ?? []).length ? `<div><span class="muted small">Not taken yet:</span> <span class="small">${esc(x.not_taken.join(", "))}</span></div>` : ""}
          </div>` : ""}
        </div>`;
      }).join("")}
    </section>`;
}

// ---------------------------------------------------------------------
// Survey Results (update 33): a summary of each built-in survey, no names
// ---------------------------------------------------------------------
function surveySection(d) {
  const S = d.surveys ?? [];
  if (!S.length) return "";
  const bars = (labels, counts, total) => `<div class="bars-h">${labels.map((l, i) => {
    const p = pct(counts[i], total);
    return `<div class="bar-row"><span class="bar-name">${esc(l)}</span><div class="hbar-track"><i style="width:${p}%"></i></div><b>${counts[i]}</b><span class="muted small">${p}%</span></div>`;
  }).join("")}</div>`;
  const stat = (big, title, def, note) => `<div class="big-stat" tabindex="0" ${tip(title, def)}><b>${big}</b><span class="muted small">${note} ${INFO}</span></div>`;
  const summary = (q, list) => {
    const ans = list.map((a) => a?.[q.id]).filter((v) => v != null && v !== "" && !(Array.isArray(v) && !v.length));
    if (!ans.length) return { n: 0, html: '<p class="muted small">No answers yet.</p>' };
    const n = ans.length;
    const count = (f) => ans.filter(f).length;
    let html;
    if (q.qtype === "rating") {
      const avg = ans.reduce((a, v) => a + Number(v), 0) / n;
      html = `${stat(`${avg.toFixed(1)}<small> / 5</small>`, "Average Rating", DEF.rating, `average of ${plural(n, "answer")}`)}
        ${bars(["5 Stars", "4 Stars", "3 Stars", "2 Stars", "1 Star"], [5, 4, 3, 2, 1].map((k) => count((v) => Number(v) === k)), n)}`;
    } else if (q.qtype === "likert") {
      const agree = count((v) => Number(v) >= 3);
      html = `${stat(`${pct(agree, n)}%`, "Agree", DEF.agree, "agree or strongly agree")}
        ${bars(LIKERT.slice().reverse(), [4, 3, 2, 1, 0].map((k) => count((v) => Number(v) === k)), n)}`;
    } else if (q.qtype === "nps") {
      const pro = count((v) => Number(v) >= 9), det = count((v) => Number(v) <= 6);
      const score = Math.round(((pro - det) / n) * 100);
      html = `${stat(`${score > 0 ? "+" : ""}${score}`, "Net Promoter Score", DEF.nps, "Net Promoter Score")}
        ${bars(["Promoters (9–10)", "Passives (7–8)", "Detractors (0–6)"], [pro, n - pro - det, det], n)}`;
    } else if (q.qtype === "single" || q.qtype === "multi") {
      html = bars(q.options ?? [], (q.options ?? []).map((_, i) => count((v) => (Array.isArray(v) ? v.map(Number).includes(i) : Number(v) === i))), n);
    } else {
      const text = ans.map((v) => String(v).trim()).filter(Boolean).reverse();
      const li = (t) => `<li><div class="prose-text">${esc(t)}</div></li>`;
      html = `<ul class="text-answers">${text.slice(0, 5).map(li).join("")}</ul>
        ${text.length > 5 ? `<details class="more-answers"><summary class="text-btn">Show All ${text.length} Comments</summary><ul class="text-answers">${text.slice(5).map(li).join("")}</ul></details>` : ""}`;
    }
    return { n, html };
  };
  return `
    <section class="report-section">
      <h2>Survey Results</h2>
      <p class="muted small" style="margin:-4px 0 10px">What learners said in each survey. Answers are shown without names.</p>
      ${S.map((sv) => {
        const list = sv.answers ?? [];
        let lastSection = null;
        return `
        <div class="card survey-report">
          <div class="card-head">
            <h3>${esc(sv.title)}</h3>
            <span class="muted small" tabindex="0" ${tip("Responses", DEF.responses)}>${list.length <= sv.assigned ? `${list.length} of ${sv.assigned} learners answered (${pct(list.length, sv.assigned)}%)` : plural(list.length, "response")}${sv.last_response ? ` · last ${esc(fmt(sv.last_response))}` : ""} ${INFO}</span>
          </div>
          ${list.length ? `<div class="survey-grid">${(sv.questions ?? []).map((q, i) => {
            const { n, html } = summary(q, list);
            const sec = q.section && q.section !== lastSection ? `<h4 class="survey-sec">${esc(q.section)}</h4>` : "";
            lastSection = q.section;
            return `${sec}<div class="survey-q"><div class="survey-q-head"><strong>${i + 1}. ${esc(q.question)}</strong><span class="muted small">${plural(n, "answer")}</span></div>${html}</div>`;
          }).join("")}</div>` : '<p class="muted">No answers yet.</p>'}
        </div>`;
      }).join("")}
    </section>`;
}

function journeySection(d) {
  const when = (s) => {
    if (s.session_start) return `${fmtTime(s.session_start)}${s.session_end ? ` – ${new Date(s.session_end).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : ""}`;
    if (s.due_at) return `Due ${fmt(s.due_at)}`;
    return "";
  };
  return `
    <section class="report-section">
      <h2>Learning Journey</h2>
      <p class="muted small" style="margin:-4px 0 10px">The steps learners go through, in order, and how many have completed each one.</p>
      <ol class="agenda card">
        ${d.steps.map((s, i) => {
          const p = pct(s.completed, s.assigned);
          return `
          <li>
            <span class="agenda-num">${i + 1}</span>
            <div class="agenda-main">
              <strong>${esc(s.title)}</strong>
              <span class="agenda-meta">${[esc(STEP_TYPE[s.type]?.short ?? s.type), s.required ? "" : "Optional", when(s) && esc(when(s)), s.standard_minutes ? `About ${fmtMin(s.standard_minutes)}` : ""].filter(Boolean).join(" · ")}</span>
              ${s.description ? `<p>${esc(s.description)}</p>` : ""}
            </div>
            <div class="agenda-done" ${tip(`${s.completed} of ${s.assigned} completed (${p}%)`, DEF.stepDone)} tabindex="0">
              ${s.assigned ? `${meter(p)}<span class="muted small">${s.completed} of ${s.assigned} completed${s.avg_score == null ? "" : ` · avg score ${s.avg_score}%`}</span>` : '<span class="muted small">Not assigned yet</span>'}
            </div>
          </li>`;
        }).join("")}
      </ol>
    </section>`;
}

// ---------------------------------------------------------------------
// Projects (and any program's tasks): task list with owners and hours
// ---------------------------------------------------------------------
const isOpen = (t) => t.status !== "Done" && t.status !== "N/A";
const isOverdue = (t) => isOpen(t) && t.status !== "On Hold" && t.due_date && t.due_date < todayKey();
const taskState = (t) => (isOverdue(t) ? "Overdue" : t.status);

function tasksSection(d) {
  const owners = [...new Set(d.tasks.map((t) => t.owner || NOT_SET))].sort();
  const cats = [...new Set(d.tasks.map((t) => t.category || NOT_SET))].sort();
  return `
    <section class="report-section">
      <h2>Tasks${d.hours ? " & Hours" : ""}</h2>
      <div class="toolbar">
        <input class="input search" type="search" placeholder="Search tasks" data-tf="q">
        <select class="select" data-tf="status"><option value="">All Statuses</option><option value="open">Open</option><option value="overdue">Overdue</option>
          ${["Not Started", "In Progress", "On Hold", "Blocked", "Done", "N/A"].map((s) => `<option>${s}</option>`).join("")}</select>
        ${owners.length > 1 ? `<select class="select" data-tf="owner"><option value="">All Owners</option>${owners.map((o) => `<option>${esc(o)}</option>`).join("")}</select>` : ""}
        ${cats.length > 1 ? `<select class="select" data-tf="category"><option value="">All Categories</option>${cats.map((c) => `<option>${esc(c)}</option>`).join("")}</select>` : ""}
        <span class="count" data-tcount></span>
      </div>
      <div data-tkpi></div>
      <div class="card chart-card" style="margin-bottom:16px"><h3>Task Status</h3><p class="muted small">Every task by status (N/A tasks aren't counted).</p><div data-tstatus></div></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Task</th><th>Status</th><th>Owner</th><th>Due</th>${d.hours ? "<th>Hours</th>" : ""}</tr></thead>
        <tbody data-trows></tbody>
      </table></div>
      <div data-towners></div>
    </section>`;
}

function drawTasks(d) {
  const f = filters;
  const q = (f.tq ?? "").toLowerCase();
  const rows = d.tasks.filter((t) =>
    (!q || t.title.toLowerCase().includes(q)) &&
    (!f.tstatus || (f.tstatus === "open" ? isOpen(t) : f.tstatus === "overdue" ? isOverdue(t) : t.status === f.tstatus)) &&
    (!f.towner || (t.owner || NOT_SET) === f.towner) &&
    (!f.tcategory || (t.category || NOT_SET) === f.tcategory));
  const counted = rows.filter((t) => t.status !== "N/A");
  const done = counted.filter((t) => t.status === "Done").length;
  const overdue = rows.filter(isOverdue).length;
  const blocked = rows.filter((t) => t.status === "Blocked").length;
  const hours = rows.reduce((a, t) => a + Number(t.hours || 0), 0);
  const h = (x) => `${Math.round(x * 10) / 10} h`;
  const counts = {};
  counted.forEach((t) => { const k = taskState(t); counts[k] = (counts[k] ?? 0) + 1; });
  const kpi = (title, def, body, cls = "") => `<div class="card kpi ${cls}" tabindex="0" ${tip(title, def)}><span class="label">${title} ${INFO}</span>${body}</div>`;
  root.querySelector("[data-tcount]").textContent = `${rows.length} of ${plural(d.tasks.length, "task")}`;
  root.querySelector("[data-tkpi]").innerHTML = `
    <div class="kpi-grid">
      ${kpi("Done", "Tasks finished, out of all tasks (N/A tasks aren't counted).", `<b>${done} <small>of ${counted.length}</small></b><span class="muted small">${meter(pct(done, counted.length))}</span>`)}
      ${kpi("Open", "Tasks not finished yet: not started, in progress, on hold or blocked.", `<b>${rows.filter(isOpen).length}</b><span class="muted small">${rows.filter((t) => t.status === "In Progress").length} in progress</span>`)}
      ${kpi("Overdue", T_STATUS.Overdue.text, `<b>${overdue}</b><span class="muted small">${blocked} blocked</span>`, overdue || blocked ? "warn" : "")}
      ${d.hours
        ? kpi("Hours Logged", "Time the team logged on these tasks.", `<b>${h(hours)}</b><span class="muted small">across these tasks</span>`)
        : kpi("Blocked", T_STATUS.Blocked.text, `<b>${blocked}</b><span class="muted small">waiting on something else</span>`)}
    </div>`;
  root.querySelector("[data-tstatus]").innerHTML = statusBar(counts, T_STATUS, counted.length, "task");
  root.querySelector("[data-trows]").innerHTML = rows.length ? rows.map((t) => `
    <tr><td class="name"><strong>${esc(t.title)}</strong><span>${esc(t.category ?? "")}</span></td>
      <td><span class="pill ${T_STATUS[taskState(t)]?.pill ?? ""}">${esc(taskState(t))}</span></td>
      <td>${esc(t.owner ?? "")}</td>
      <td data-sort="${t.due_date ?? ""}">${fmt(t.due_date)}${t.status === "Done" && t.completed_at ? `<div class="muted small">done ${fmt(t.completed_at)}</div>` : ""}</td>
      ${d.hours ? `<td>${Number(t.hours) ? h(Number(t.hours)) : ""}</td>` : ""}</tr>`).join("")
    : `<tr><td colspan="${d.hours ? 5 : 4}" class="muted">No tasks match these filters.</td></tr>`;

  // By owner
  const by = new Map();
  for (const t of rows) {
    const k = t.owner || NOT_SET;
    const o = by.get(k) ?? { tasks: 0, done: 0, overdue: 0, hours: 0 };
    o.tasks++; if (t.status === "Done") o.done++; if (isOverdue(t)) o.overdue++; o.hours += Number(t.hours || 0);
    by.set(k, o);
  }
  root.querySelector("[data-towners]").innerHTML = by.size > 1 ? `
    <h2>By Owner</h2>
    <div class="table-wrap"><table class="data">
      <thead><tr><th>Owner</th><th>Tasks</th><th>Done</th><th>Overdue</th>${d.hours ? "<th>Hours</th>" : ""}</tr></thead>
      <tbody>${[...by.entries()].sort((a, b) => b[1].tasks - a[1].tasks).map(([k, o]) => `
        <tr><td class="name"><strong>${esc(k)}</strong></td><td>${o.tasks}</td><td data-sort="${pct(o.done, o.tasks)}">${meter(pct(o.done, o.tasks))}</td>
          <td>${o.overdue || ""}</td>${d.hours ? `<td>${o.hours ? h(o.hours) : ""}</td>` : ""}</tr>`).join("")}</tbody>
    </table></div>` : "";
}

// ---------------------------------------------------------------------
// Hover / tap explanations
// ---------------------------------------------------------------------
const tipBox = Object.assign(document.createElement("div"), { className: "tipbox", role: "tooltip", hidden: true });
document.body.append(tipBox);
let tipFor = null;
function showTip(el) {
  if (tipFor === el) return;
  tipFor = el;
  tipBox.innerHTML = `<strong>${esc(el.dataset.tipTitle ?? "")}</strong>${esc(el.dataset.tip)}`;
  tipBox.hidden = false;
  const r = el.getBoundingClientRect();
  const w = tipBox.offsetWidth, hgt = tipBox.offsetHeight;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
  const top = r.bottom + 8 + hgt > innerHeight && r.top - hgt - 8 > 0 ? r.top - hgt - 8 : r.bottom + 8;
  tipBox.style.left = `${left}px`;
  tipBox.style.top = `${top}px`;
}
function hideTip() { tipFor = null; tipBox.hidden = true; }
document.addEventListener("mouseover", (e) => { const el = e.target.closest("[data-tip]"); if (el) showTip(el); else hideTip(); });
document.addEventListener("focusin", (e) => { const el = e.target.closest("[data-tip]"); if (el) showTip(el); else hideTip(); });
document.addEventListener("click", (e) => { const el = e.target.closest("[data-tip]"); if (el) { tipFor = null; showTip(el); } else hideTip(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideTip(); });
addEventListener("scroll", hideTip, { passive: true });

function wire(d) {
  root.querySelectorAll("[data-lf]").forEach((el) => el.addEventListener("input", () => { filters[el.dataset.lf] = el.value; drawLearners(d); }));
  root.querySelectorAll("[data-tf]").forEach((el) => el.addEventListener("input", () => { filters[`t${el.dataset.tf}`] = el.value; drawTasks(d); }));
  if (root.querySelector("[data-lrows]")) drawLearners(d);
  if (root.querySelector("[data-trows]")) drawTasks(d);
}

window.addEventListener("hashchange", start);
start();
