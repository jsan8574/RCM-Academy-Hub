// Leadership report: one program's or project's report, opened from a private link
// (report.html#<key>). No sign-in. The database returns only that program's data.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { esc, PROGRAM_STATUS, PROGRAM_TYPE, STEP_TYPE } from "./ui.js";

const root = document.getElementById("root");
const DAY = 86400000;
const NOT_SET = "Not Set";
const filters = {};

const day = (s) => (s ? new Date(`${String(s).slice(0, 10)}T00:00:00`) : null);
const fmt = (s) => (s ? day(s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const meter = (p) => `<span class="meter${p < 40 ? " low" : ""}"><i style="width:${p}%"></i></span>${p}%`;
function workingDays(a, b) {
  let n = 0;
  for (const d = day(a); d <= day(b); d.setDate(d.getDate() + 1)) if (d.getDay() % 6) n++;
  return n;
}

async function start() {
  const token = location.hash.replace(/^#/, "").trim();
  let data = null;
  if (/^[0-9a-f]{64}$/.test(token)) {
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/report_data`, {
        method: "POST",
        headers: { apikey: SUPABASE_KEY, "content-type": "application/json" },
        body: JSON.stringify({ p_token: token }),
      });
      if (r.ok) data = await r.json();
    } catch { /* shown below */ }
  }
  if (!data) {
    root.innerHTML = `<main class="report"><div class="empty card"><div><strong>This Report Link Isn't Available</strong>
      It may have been turned off or replaced. Please ask for a new link.</div></div></main>`;
    return;
  }
  render(data);
}

function render(d) {
  const p = d.program;
  const brand = d.brand ?? {};
  const project = p.type === "project";
  document.title = `${p.title} · Report`;
  const dates = p.start_date && p.due_date
    ? `${fmt(p.start_date)} – ${fmt(p.due_date)} · ${plural(workingDays(p.start_date, p.due_date), "working day")}`
    : p.due_date ? `Due ${fmt(p.due_date)}` : "";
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
          <button class="btn" data-print>Print</button>
        </div>
      </header>
      ${project || !d.learners.length ? "" : learnersSection(d)}
      ${d.tasks.length ? tasksSection(d) : ""}
      ${project && !d.tasks.length ? '<div class="empty card"><div><strong>No Tasks Yet</strong>Tasks will show here once they are added.</div></div>' : ""}
      ${!project && !d.learners.length && !d.tasks.length ? '<div class="empty card"><div><strong>No Learners Yet</strong>Progress will show here once learners are enrolled.</div></div>' : ""}
    </main>`;
  root.querySelector("[data-print]").addEventListener("click", () => print());
  wire(d);
}

// ---------------------------------------------------------------------
// Training programs: learners and steps
// ---------------------------------------------------------------------
const GROUPS = { department: "Department", designation: "Designation", market: "Market", manager: "Reporting Manager" };
function learnerStatus(l) {
  if (l.dropped_at) return "Dropped Out";
  if (l.pct >= 100) return "Completed";
  const due = l.due ? new Date(`${l.due}T23:59:59`).getTime() : null;
  if (due && due < Date.now()) return "Overdue";
  if (due && due - Date.now() <= 7 * DAY) return "Due Soon";
  return l.started ? "In Progress" : "Not Started";
}
const L_PILL = { Completed: "good", Overdue: "crit", "Due Soon": "warn", "In Progress": "prog", "Not Started": "", "Dropped Out": "" };

function learnersSection(d) {
  d.learners.forEach((l) => { l.status = learnerStatus(l); });
  d.learners.sort((a, b) => !!a.dropped_at - !!b.dropped_at);   // drop-outs last
  const opts = (k) => [...new Set(d.learners.map((l) => l[k] || NOT_SET))].sort((a, b) => (a === NOT_SET) - (b === NOT_SET) || a.localeCompare(b));
  const groupSelects = Object.entries(GROUPS).filter(([k]) => opts(k).length > 1 || opts(k)[0] !== NOT_SET)
    .map(([k, label]) => `<select class="select" data-lf="${k}"><option value="">All ${label}s</option>${opts(k).map((v) => `<option>${esc(v)}</option>`).join("")}</select>`).join("");
  return `
    <section class="report-section">
      <h2>Learners</h2>
      <div class="toolbar">
        <input class="input search" type="search" placeholder="Search learners" data-lf="q">
        <select class="select" data-lf="status"><option value="">All Statuses</option>${Object.keys(L_PILL).map((s) => `<option>${s}</option>`).join("")}</select>
        ${groupSelects}
        <span class="count" data-lcount></span>
      </div>
      <div data-lkpi></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Learner</th><th>Status</th><th>Progress</th><th>Avg Score</th><th>Due</th><th>Last Activity</th></tr></thead>
        <tbody data-lrows></tbody>
      </table></div>
      <h2>Steps</h2>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Step</th><th>Type</th><th>Completed</th><th>Avg Score</th></tr></thead>
        <tbody>${d.steps.map((s) => `
          <tr><td class="name"><strong>${esc(s.title)}</strong>${s.required ? "" : "<span>Optional</span>"}</td>
            <td>${esc(STEP_TYPE[s.type]?.short ?? s.type)}</td>
            <td>${meter(pct(s.completed, s.assigned))} <span class="muted small">${s.completed} of ${s.assigned}</span></td>
            <td>${s.avg_score == null ? "" : `${s.avg_score}%`}</td></tr>`).join("")}</tbody>
      </table></div>
    </section>`;
}

function drawLearners(d) {
  const f = filters;
  const q = (f.q ?? "").toLowerCase();
  const rows = d.learners.filter((l) =>
    (!q || l.name.toLowerCase().includes(q)) && (!f.status || l.status === f.status) &&
    Object.keys(GROUPS).every((k) => !f[k] || (l[k] || NOT_SET) === f[k]));
  // Drop-outs are listed but don't count toward the figures
  const active = rows.filter((l) => l.status !== "Dropped Out");
  const n = active.length;
  const count = (s) => rows.filter((l) => l.status === s).length;
  const scores = active.map((l) => l.avg_score).filter((v) => v != null);
  root.querySelector("[data-lcount]").textContent = `${n} of ${plural(d.learners.length, "learner")}`;
  root.querySelector("[data-lkpi]").innerHTML = `
    <div class="kpi-grid">
      <div class="card kpi"><span class="label">Learners</span><b>${n}</b><span class="muted small">${count("In Progress") + count("Due Soon")} in progress · ${count("Not Started")} not started${count("Dropped Out") ? ` · ${count("Dropped Out")} dropped out` : ""}</span></div>
      <div class="card kpi"><span class="label">Completed</span><b>${count("Completed")} <small>${pct(count("Completed"), n)}%</small></b><span class="muted small">finished every required step</span></div>
      <div class="card kpi"><span class="label">Average Progress</span><b>${n ? Math.round(active.reduce((a, l) => a + l.pct, 0) / n) : 0}%</b><span class="muted small">${scores.length ? `average score ${Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)}%` : "no scores yet"}</span></div>
      <div class="card kpi ${count("Overdue") ? "warn" : ""}"><span class="label">Overdue</span><b>${count("Overdue")}</b><span class="muted small">${count("Due Soon")} due within 7 days</span></div>
    </div>`;
  root.querySelector("[data-lrows]").innerHTML = rows.length ? rows.map((l) => `
    <tr><td class="name"><strong>${esc(l.name)}</strong><span>${esc([l.designation, l.market].filter(Boolean).join(" · "))}</span></td>
      <td><span class="pill ${L_PILL[l.status]}">${l.status}</span>${l.drop_reason ? `<div class="muted small">${esc(l.drop_reason)}</div>` : ""}</td>
      <td>${meter(l.pct)} <span class="muted small">${l.done} of ${l.total}</span></td>
      <td>${l.avg_score == null ? "" : `${l.avg_score}%`}</td>
      <td>${fmt(l.due)}</td>
      <td>${l.last_activity ? fmt(l.last_activity) : ""}</td></tr>`).join("")
    : '<tr><td colspan="6" class="muted">No learners match these filters.</td></tr>';
}

// ---------------------------------------------------------------------
// Projects (and any program's tasks): task list with owners and hours
// ---------------------------------------------------------------------
const T_PILL = { "Not Started": "", "In Progress": "prog", Done: "good", Blocked: "crit", "N/A": "" };
const isOpen = (t) => t.status !== "Done" && t.status !== "N/A";
const isOverdue = (t) => isOpen(t) && t.due_date && t.due_date < todayKey();

function tasksSection(d) {
  const owners = [...new Set(d.tasks.map((t) => t.owner || NOT_SET))].sort();
  const cats = [...new Set(d.tasks.map((t) => t.category || NOT_SET))].sort();
  return `
    <section class="report-section">
      <h2>Tasks</h2>
      <div class="toolbar">
        <input class="input search" type="search" placeholder="Search tasks" data-tf="q">
        <select class="select" data-tf="status"><option value="">All Statuses</option><option value="open">Open</option><option value="overdue">Overdue</option>
          ${Object.keys(T_PILL).map((s) => `<option>${s}</option>`).join("")}</select>
        ${owners.length > 1 ? `<select class="select" data-tf="owner"><option value="">All Owners</option>${owners.map((o) => `<option>${esc(o)}</option>`).join("")}</select>` : ""}
        ${cats.length > 1 ? `<select class="select" data-tf="category"><option value="">All Categories</option>${cats.map((c) => `<option>${esc(c)}</option>`).join("")}</select>` : ""}
        <span class="count" data-tcount></span>
      </div>
      <div data-tkpi></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Task</th><th>Status</th><th>Owner</th><th>Due</th><th>Hours</th></tr></thead>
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
  root.querySelector("[data-tcount]").textContent = `${rows.length} of ${plural(d.tasks.length, "task")}`;
  root.querySelector("[data-tkpi]").innerHTML = `
    <div class="kpi-grid">
      <div class="card kpi"><span class="label">Done</span><b>${done} <small>of ${counted.length}</small></b><span class="muted small">${meter(pct(done, counted.length))}</span></div>
      <div class="card kpi"><span class="label">Open</span><b>${rows.filter(isOpen).length}</b><span class="muted small">${rows.filter((t) => t.status === "In Progress").length} in progress</span></div>
      <div class="card kpi ${overdue || blocked ? "warn" : ""}"><span class="label">Overdue</span><b>${overdue}</b><span class="muted small">${blocked} blocked</span></div>
      <div class="card kpi"><span class="label">Hours Logged</span><b>${h(hours)}</b><span class="muted small">across these tasks</span></div>
    </div>`;
  root.querySelector("[data-trows]").innerHTML = rows.length ? rows.map((t) => `
    <tr><td class="name"><strong>${esc(t.title)}</strong><span>${esc(t.category ?? "")}</span></td>
      <td><span class="pill ${isOverdue(t) ? "crit" : T_PILL[t.status] ?? ""}">${isOverdue(t) ? "Overdue" : esc(t.status)}</span></td>
      <td>${esc(t.owner ?? "")}</td>
      <td>${fmt(t.due_date)}${t.status === "Done" && t.completed_at ? `<div class="muted small">done ${fmt(t.completed_at)}</div>` : ""}</td>
      <td>${Number(t.hours) ? h(Number(t.hours)) : ""}</td></tr>`).join("")
    : '<tr><td colspan="5" class="muted">No tasks match these filters.</td></tr>';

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
      <thead><tr><th>Owner</th><th>Tasks</th><th>Done</th><th>Overdue</th><th>Hours</th></tr></thead>
      <tbody>${[...by.entries()].sort((a, b) => b[1].tasks - a[1].tasks).map(([k, o]) => `
        <tr><td class="name"><strong>${esc(k)}</strong></td><td>${o.tasks}</td><td>${meter(pct(o.done, o.tasks))}</td>
          <td>${o.overdue || ""}</td><td>${o.hours ? h(o.hours) : ""}</td></tr>`).join("")}</tbody>
    </table></div>` : "";
}

function wire(d) {
  root.querySelectorAll("[data-lf]").forEach((el) => el.addEventListener("input", () => { filters[el.dataset.lf] = el.value; drawLearners(d); }));
  root.querySelectorAll("[data-tf]").forEach((el) => el.addEventListener("input", () => { filters[`t${el.dataset.tf}`] = el.value; drawTasks(d); }));
  if (root.querySelector("[data-lrows]")) drawLearners(d);
  if (root.querySelector("[data-trows]")) drawTasks(d);
}

window.addEventListener("hashchange", start);
start();
