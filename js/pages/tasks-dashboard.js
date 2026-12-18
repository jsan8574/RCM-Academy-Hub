// Tasks & Hours: the Technical Training team's deliverables and time across all programs.
// Every program name, bar and number opens that program's Tasks tab.
// What's shown is worked out in hours-view.js, which the leadership link uses too.
import { sb } from "../supabase.js";
import { esc, icons, openModal, toast, MARKETS, LIBS, loadScript, safeName } from "../ui.js";
import { fmtDay, today, workDays } from "../task-dates.js";
import { isOpen, isOverdue, setTaskView } from "./program-tasks.js";
import { PERIODS, hoursView, usedPrograms, workHoursFor, periodRange, TIME_OFF, countsTask, programLabel } from "../hours-view.js";
import { shareHoursReport } from "./report-link.js";

const filters = { period: "month", program: "", person: "" };

export async function renderTasksDashboard(main, { me } = {}) {
  main.innerHTML = `
    <header class="topbar">
      <div><h1>Tasks &amp; Hours</h1><p>The team's deliverables, deadlines and time across every program.</p></div>
      <div class="top-actions"><div class="seg seg-sm" role="group" aria-label="Period">
        ${Object.entries(PERIODS).map(([k, l]) => `<button type="button" data-period="${k}" class="${k === filters.period ? "on" : ""}">${l}</button>`).join("")}
      </div><button type="button" class="share-link" data-export>${icons.download} Export</button><button type="button" class="share-link" data-share>${icons.share} Share Report</button></div>
    </header>
    <div class="filter-bar"><span class="filter-label">${icons.filter}Filter</span><div class="filter-chips">
      <select class="chip-select" data-f="program" aria-label="Program"><option value="">All Programs</option></select>
      <select class="chip-select" data-f="person" aria-label="Person"><option value="">Everyone</option></select>
    </div></div>
    <div id="thd"><div class="empty"><div>Loading…</div></div></div>`;

  const [{ data: tasks, error }, { data: time }, { data: team }, { data: programs }, { data: deliveries }] = await Promise.all([
    sb.from("program_tasks").select("*"),
    sb.from("task_time").select("*"),
    sb.from("profiles").select("id, full_name, role, is_active, market").in("role", ["admin", "ld"]).order("full_name"),
    sb.from("programs").select("id, title, status, start_date, task_session_date").order("title"),   // archived too: their hours still count
    sb.from("session_delivery").select("*, step:program_steps(id, title, program_id, session_start)"),
  ]);
  // Each person's own holidays, and work hours per market (update 34; empty until it's run)
  const [{ data: holidays }, { data: workRows }] = await Promise.all([
    sb.from("staff_holidays").select("*").order("holiday_date"),
    sb.from("market_work_hours").select("market, shift_hours, unpaid_break, paid_break").order("market"),
  ]);
  const box = main.querySelector("#thd");
  if (error) { box.innerHTML = `<div class="empty"><div><strong>Couldn't Load Tasks</strong>${esc(error.message)}</div></div>`; return; }
  // Learners covered per session: learners marked present (completed) on each reported Live Session
  const ids = (deliveries ?? []).map((x) => x.step_id);
  const covered = {};
  for (let i = 0; i < ids.length; i += 100) {
    for (let from = 0; ; from += 1000) {
      const { data: rows } = await sb.from("step_progress").select("step_id").eq("status", "completed")
        .in("step_id", ids.slice(i, i + 100)).range(from, from + 999);
      for (const r of rows ?? []) covered[r.step_id] = (covered[r.step_id] ?? 0) + 1;
      if (!rows || rows.length < 1000) break;
    }
  }
  const data = { tasks, time, team, programs, holidays: holidays ?? [], work_hours: workRows ?? [], deliveries: (deliveries ?? []).map((x) => ({ ...x, learners: covered[x.step_id] ?? 0 })) };

  const used = usedPrograms(data);
  const progSel = main.querySelector('[data-f="program"]');
  progSel.insertAdjacentHTML("beforeend", used.map((p) => `<option value="${p.id}">${esc(programLabel(p))}</option>`).join(""));
  const personSel = main.querySelector('[data-f="person"]');
  personSel.insertAdjacentHTML("beforeend", (team ?? []).filter((p) => p.is_active).map((p) => `<option value="${p.id}">${esc(p.full_name)}</option>`).join("") + '<option value="none">Unassigned</option>');
  if (!used.some((p) => p.id === filters.program)) filters.program = "";
  progSel.value = filters.program;
  personSel.value = filters.person;

  const draw = () => { box.innerHTML = hoursView(data, filters); };

  // Clicking through to a program opens its Tasks tab with the same filter
  box.addEventListener("click", (e) => {
    const g = e.target.closest("[data-go]");
    if (g) setTaskView({ status: g.dataset.status, owner: g.dataset.owner || (filters.person || "") });
    if (e.target.closest("[data-holidays]")) { myHolidays(); return; }
    if (e.target.closest("[data-workhours]")) { workHoursModal(); return; }
    const p = e.target.closest("[data-person]");
    if (p) { filters.person = p.dataset.person; personSel.value = filters.person; draw(); }
    const k = e.target.closest("[data-kpi]");
    if (k) {
      const list = (k.dataset.kpi === "overdue" ? tasks.filter(isOverdue) : tasks.filter(isOpen)).filter((t) => countsTask(data, t))
        .filter((t) => (!filters.program || t.program_id === filters.program));
      const first = list[0];
      if (filters.program || (first && list.every((t) => t.program_id === first.program_id))) {
        setTaskView({ status: k.dataset.kpi, owner: filters.person });
        location.hash = `#/programs/${filters.program || first.program_id}/tasks`;
      } else {
        main.querySelector(".thd-two")?.previousElementSibling?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  });
  // My Time Off: each person enters their own holidays (they differ per market) and leave. Utilization leaves them out.
  async function reloadHolidays() {
    const { data: rows } = await sb.from("staff_holidays").select("*").order("holiday_date");
    data.holidays = rows ?? [];
    draw();
  }
  function myHolidays() {
    const mine = () => data.holidays.filter((h) => h.person_id === me?.id);
    const KIND_PILL = { holiday: "teal", sick: "warn", vacation: "prog", other: "" };
    const list = () => {
      const rows = mine();
      return rows.length ? `<ul class="hol-list">${rows.map((h) => {
        const kind = h.kind ?? "holiday";
        const note = kind === "holiday" || h.name === TIME_OFF[kind] ? (kind === "holiday" ? h.name : "") : h.name;
        return `<li class="${h.holiday_date < today() ? "past" : ""}">
          <span><b>${esc(fmtDay(h.holiday_date, true))}</b> <span class="pill ${KIND_PILL[kind]}">${TIME_OFF[kind]}</span> ${esc(note ?? "")}</span>
          <button type="button" class="text-btn icon-only" data-del="${h.id}" title="Remove" aria-label="Remove ${esc(fmtDay(h.holiday_date, true))}">${icons.trash}</button></li>`;
      }).join("")}</ul>`
        : '<p class="muted small" style="margin:0">Nothing added yet.</p>';
    };
    let add = async () => {};
    const { form } = openModal({
      title: "My Time Off",
      intro: "Add the days you're off: holidays for your market or the company, sick leave, vacation or other leave. These days are left out of your utilization, so you aren't measured against hours you weren't expected to work.",
      body: `
        <div class="form-grid hol-add">
          <label class="field">Type <select class="select" name="kind">${Object.entries(TIME_OFF).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
          <label class="field" data-note>Holiday <input class="input" name="name" maxlength="80" placeholder="e.g. Christmas Day, Diwali, Independence Day"></label>
          <label class="field">From <input class="input" type="date" name="holiday_date"></label>
          <label class="field"><span>To <span class="muted" style="font-weight:400">(for more than one day)</span></span> <input class="input" type="date" name="to_date"></label>
        </div>
        <button type="button" class="text-btn" data-add>${icons.plus} Add Time Off</button>
        <h3 class="hol-title">Your Time Off</h3>
        <div data-list>${list()}</div>`,
      submitLabel: "Done",
      cancelLabel: "",
      // Enter adds the day(s); Done with nothing typed closes
      onSubmit: async (f) => { if (f.holiday_date.value || f.name.value.trim()) { await add(); return false; } return true; },
    });
    const err = form.querySelector(".form-error");
    const fail = (m) => { err.textContent = m; err.hidden = false; };
    // A holiday needs its name; for leave, a note is optional
    const noteLabel = form.querySelector("[data-note]");
    form.kind.addEventListener("change", () => {
      const holiday = form.kind.value === "holiday";
      noteLabel.firstChild.textContent = holiday ? "Holiday " : "Note ";
      form.name.placeholder = holiday ? "e.g. Christmas Day, Diwali, Independence Day" : "Optional, e.g. Flu";
    });
    add = async () => {
      err.hidden = true;
      const kind = form.kind.value, from = form.holiday_date.value, to = form.to_date.value || from, note = form.name.value.trim();
      if (!from) return fail("Choose the date (or the first day).");
      if (to < from) return fail("The To date is before the From date.");
      if (kind === "holiday" && !note) return fail("Type the holiday's name.");
      // A range covers its working days (Mon–Fri); weekends aren't counted anyway
      const days = from === to ? [from] : workDays(from, to);
      if (!days.length) return fail("Those dates are a weekend. Choose working days.");
      if (days.length > 31) return fail("Add up to 31 working days at a time.");
      const taken = new Set(mine().map((h) => h.holiday_date));
      const fresh = days.filter((x) => !taken.has(x));
      if (!fresh.length) return fail(days.length === 1 ? "You already have time off on that date." : "You already have time off on all of those dates.");
      const rows = fresh.map((holiday_date) => ({ holiday_date, name: note || TIME_OFF[kind], ...(kind === "holiday" ? {} : { kind }) }));
      const { error: e1 } = await sb.from("staff_holidays").insert(rows);
      if (e1) {
        const missing = /exist|schema cache/i.test(e1.message);
        return fail(missing && /'kind'|"kind"|\bkind\b/.test(e1.message) ? "Run database update 36 first to add leave."
          : missing && /staff_holidays/.test(e1.message) ? "Run database update 34 first." : e1.message);
      }
      form.holiday_date.value = ""; form.to_date.value = ""; form.name.value = "";
      await reloadHolidays();
      form.querySelector("[data-list]").innerHTML = list();
      const skipped = days.length - fresh.length;
      toast(`${fresh.length} day${fresh.length === 1 ? "" : "s"} added.${skipped ? ` ${skipped} already entered.` : ""}`);
    };
    form.querySelector("[data-add]").addEventListener("click", () => add());
    form.querySelector("[data-list]").addEventListener("click", async (e) => {
      const b = e.target.closest("[data-del]");
      if (!b) return;
      const { error: e2 } = await sb.from("staff_holidays").delete().eq("id", b.dataset.del);
      if (e2) return fail(e2.message);
      await reloadHolidays();
      form.querySelector("[data-list]").innerHTML = list();
    });
  }

  // Work Hours: each market's shift, unpaid break and paid break (Admin changes them; everyone can look)
  function workHoursModal() {
    const isAdmin = me?.role === "admin";
    const staff = (team ?? []).filter((p) => p.is_active);
    const known = new Map();
    for (const m of [...MARKETS, ...staff.map((p) => p.market), ...data.work_hours.map((w) => w.market)]) {
      if (m && !known.has(m.toLowerCase())) known.set(m.toLowerCase(), m);
    }
    const markets = [...known.values()];
    const saved = (m) => data.work_hours.find((w) => w.market.toLowerCase() === m.toLowerCase());
    const num = (v) => (v == null || v === "" ? "" : Number(v));
    const who = (m) => staff.filter((p) => (p.market ?? "").toLowerCase() === m.toLowerCase()).map((p) => p.full_name);
    const noMarket = staff.filter((p) => !p.market).map((p) => p.full_name);
    const cell = (m, k, v) => isAdmin
      ? `<input class="input" type="number" min="0" max="24" step="0.25" name="${k}" value="${v}" aria-label="${esc(m)} ${k.replace("_", " ")}">`
      : `${v === "" ? "–" : `${v} h`}`;
    const { form } = openModal({
      title: "Work Hours",
      wide: true,
      intro: "Utilization is measured against each person's work hours a day: their market's shift minus the unpaid and paid breaks. Markets left empty use 8 h.",
      body: `
        <div class="table-wrap"><table class="data wh-table">
          <thead><tr><th>Market</th><th>Shift</th><th>Unpaid Break</th><th>Paid Break</th><th>Work Hours A Day</th></tr></thead>
          <tbody>${markets.map((m) => {
            const w = saved(m);
            return `<tr data-market="${esc(m)}">
              <td class="name"><strong>${esc(m)}</strong><span>${esc(who(m).join(", ") || "No team members")}</span></td>
              <td>${cell(m, "shift_hours", num(w?.shift_hours))}</td><td>${cell(m, "unpaid_break", num(w?.unpaid_break))}</td>
              <td>${cell(m, "paid_break", num(w?.paid_break))}</td><td data-net><b>${w ? `${workHoursFor(w)} h` : '<span class="muted">8 h (standard)</span>'}</b></td></tr>`;
          }).join("")}</tbody></table></div>
        <p class="muted small" style="margin:8px 0 0">In hours: 0.5 = 30 minutes. Example: Philippines shift 9, unpaid lunch 1, paid break 0.5 = 7.5 h of work a day.</p>
        ${noMarket.length ? `<div class="notice" style="margin-top:10px">No market set for ${esc(noMarket.join(", "))}, so they use 8 h. Set it under People → Edit.</div>` : ""}`,
      submitLabel: isAdmin ? "Save" : "Done",
      saved: true,
      cancelLabel: isAdmin ? "Cancel" : "",
      onSubmit: async (f) => {
        if (!isAdmin) return true;
        const upserts = [], removes = [];
        for (const tr of f.querySelectorAll("tr[data-market]")) {
          const m = tr.dataset.market;
          const v = (k) => tr.querySelector(`[name="${k}"]`).value.trim();
          if (!v("shift_hours")) { if (saved(m)) removes.push(saved(m).market); continue; }
          const row = { market: saved(m)?.market ?? m, shift_hours: Number(v("shift_hours")), unpaid_break: Number(v("unpaid_break") || 0), paid_break: Number(v("paid_break") || 0) };
          if (!(row.shift_hours > 0 && row.shift_hours <= 24)) throw new Error(`${m}: the shift must be between 0 and 24 hours.`);
          if (workHoursFor(row) <= 0) throw new Error(`${m}: the breaks are longer than the shift.`);
          upserts.push(row);
        }
        if (upserts.length) {
          const { error: e1 } = await sb.from("market_work_hours").upsert(upserts, { onConflict: "department_id,market" });
          if (e1) throw new Error(/market_work_hours/.test(e1.message) && /exist|schema cache/i.test(e1.message) ? "Run database update 34 first." : e1.message);
        }
        if (removes.length) {
          const { error: e2 } = await sb.from("market_work_hours").delete().in("market", removes);
          if (e2) throw new Error(e2.message);
        }
        const { data: rows } = await sb.from("market_work_hours").select("market, shift_hours, unpaid_break, paid_break").order("market");
        data.work_hours = rows ?? [];
        draw();
        toast("Work hours saved.");
        return true;
      },
    });
    // Live total as Admin types
    form.querySelectorAll("tr[data-market]").forEach((tr) => tr.addEventListener("input", () => {
      const v = (k) => Number(tr.querySelector(`[name="${k}"]`).value || 0);
      const net = v("shift_hours") ? workHoursFor({ shift_hours: v("shift_hours"), unpaid_break: v("unpaid_break"), paid_break: v("paid_break") }) : null;
      tr.querySelector("[data-net]").innerHTML = net == null ? '<span class="muted">8 h (standard)</span>' : net > 0 ? `<b>${Math.round(net * 100) / 100} h</b>` : '<span class="pill crit">Breaks too long</span>';
    }));
  }

  main.querySelectorAll("[data-period]").forEach((b) => b.addEventListener("click", () => {
    filters.period = b.dataset.period;
    main.querySelectorAll("[data-period]").forEach((x) => x.classList.toggle("on", x === b));
    draw();
  }));
  main.querySelectorAll("[data-f]").forEach((el) => el.addEventListener("change", () => { filters[el.dataset.f] = el.value; draw(); }));
  draw();
  main.querySelector("[data-share]").addEventListener("click", () => shareHoursReport());
  main.querySelector("[data-export]").addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try { await exportExcel(data, filters); toast("Excel downloaded."); }
    catch (err) { toast(err.message, "err"); }
    finally { b.disabled = false; }
  });
}

// Export: every task (with its hours) and every time entry, following the Program and Person filters.
// The period limits the Time Log and the "Hours In Period" column; tasks are listed whatever their dates.
async function exportExcel(d, f) {
  await loadScript(LIBS.xlsx);
  const X = window.XLSX;
  const prog = Object.fromEntries((d.programs ?? []).map((p) => [p.id, p]));
  const name = Object.fromEntries((d.team ?? []).map((p) => [p.id, p.full_name]));
  const taskById = Object.fromEntries((d.tasks ?? []).map((t) => [t.id, t]));
  const [from, to] = periodRange(f.period);
  const inRange = (x) => (!from || x >= from) && (!to || x <= to);
  const day = (v) => (v ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00` : v) : "");
  const r2 = (n) => Math.round(n * 100) / 100;
  const periodH = (e) => workDays(e.start_date, e.end_date, e.include_weekends).filter(inRange).length * Number(e.hours_per_day);
  const T = (d.tasks ?? []).filter((t) => prog[t.program_id] && (!f.program || t.program_id === f.program) &&
    (!f.person || (f.person === "none" ? !t.owner_id : t.owner_id === f.person)));
  const E = (d.time ?? []).filter((e) => prog[e.program_id] && (!f.program || e.program_id === f.program) &&
    (!f.person || e.person_id === f.person));
  const timeOf = (id) => E.filter((e) => e.task_id === id);
  const label = PERIODS[f.period];
  const wb = X.utils.book_new();
  const add = (sheet, rows, widths) => {
    const ws = rows.length ? X.utils.json_to_sheet(rows, { cellDates: true }) : X.utils.aoa_to_sheet([["Nothing to show for these filters."]]);
    ws["!cols"] = widths.map((w) => ({ wch: w }));
    X.utils.book_append_sheet(wb, ws, sheet);
  };
  const byDue = (a, b) => prog[a.program_id].title.localeCompare(prog[b.program_id].title) || (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999");
  add("Tasks", [...T].sort(byDue).map((t) => ({
    Program: prog[t.program_id].title, Task: t.title, Category: t.category ?? "", Owner: t.owner_id ? name[t.owner_id] ?? "Former Member" : "Unassigned",
    Status: t.status, Overdue: isOverdue(t) ? "Yes" : "No", "Due Date": day(t.due_date), "Completed On": day(t.completed_at),
    "Hours (All Time)": r2(timeOf(t.id).reduce((a, e) => a + Number(e.total_hours), 0)),
    [`Hours (${label})`]: r2(timeOf(t.id).reduce((a, e) => a + periodH(e), 0)),
    "Time Entries": timeOf(t.id).length, Details: t.details ?? "", "Created On": day(t.created_at),
  })), [30, 40, 16, 22, 13, 9, 12, 13, 14, 16, 11, 50, 12]);
  const byPerson = (a, b) => (name[a.person_id] ?? "").localeCompare(name[b.person_id] ?? "") || a.start_date.localeCompare(b.start_date);
  add("Time Log", E.filter((e) => f.period === "all" || periodH(e) > 0).sort(byPerson).map((e) => ({
    Person: e.person_id ? name[e.person_id] ?? "Former Member" : "", Program: prog[e.program_id].title, Task: taskById[e.task_id]?.title ?? "",
    Category: taskById[e.task_id]?.category ?? "", From: day(e.start_date), To: day(e.end_date), "Working Days": e.working_days,
    "Hours A Day": Number(e.hours_per_day), "Total Hours": Number(e.total_hours), [`Hours (${label})`]: r2(periodH(e)),
    "Includes Weekends": e.include_weekends ? "Yes" : "No", Source: e.source === "teams" ? "Teams Report" : "Logged Manually",
    Notes: e.notes ?? "", "Logged By": e.logged_by ? name[e.logged_by] ?? "" : "", "Logged On": day(e.created_at),
  })), [22, 30, 40, 16, 12, 12, 12, 11, 11, 16, 16, 16, 40, 22, 12]);
  const who = f.person === "none" ? "Unassigned" : f.person ? name[f.person] : "";
  const parts = ["Tasks & Hours", label, f.program && prog[f.program]?.title, who, today()].filter(Boolean);
  X.writeFile(wb, `${safeName(parts.join(" - "))}.xlsx`);
}
