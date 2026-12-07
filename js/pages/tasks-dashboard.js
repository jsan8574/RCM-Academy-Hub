// Tasks & Hours: the Technical Training team's deliverables and time across all programs.
// Every program name, bar and number opens that program's Tasks tab.
// What's shown is worked out in hours-view.js, which the leadership link uses too.
import { sb } from "../supabase.js";
import { esc, icons, openModal, toast, MARKETS } from "../ui.js";
import { fmtDay, today } from "../task-dates.js";
import { isOpen, isOverdue, setTaskView } from "./program-tasks.js";
import { PERIODS, hoursView, usedPrograms, workHoursFor } from "../hours-view.js";
import { shareHoursReport } from "./report-link.js";

const filters = { period: "month", program: "", person: "" };

export async function renderTasksDashboard(main, { me } = {}) {
  main.innerHTML = `
    <header class="topbar">
      <div><h1>Tasks &amp; Hours</h1><p>The team's deliverables, deadlines and time across every program.</p></div>
      <div class="top-actions"><div class="seg seg-sm" role="group" aria-label="Period">
        ${Object.entries(PERIODS).map(([k, l]) => `<button type="button" data-period="${k}" class="${k === filters.period ? "on" : ""}">${l}</button>`).join("")}
      </div><button type="button" class="share-link" data-share>${icons.share} Share Report</button></div>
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
    sb.from("programs").select("id, title, status, start_date, task_session_date").neq("status", "archived").order("title"),
    sb.from("session_delivery").select("*, step:program_steps(id, title, program_id, session_start)"),
  ]);
  // Each person's own holidays, and work hours per market (update 34; empty until it's run)
  const [{ data: holidays }, { data: workRows }] = await Promise.all([
    sb.from("staff_holidays").select("id, person_id, holiday_date, name").order("holiday_date"),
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
  progSel.insertAdjacentHTML("beforeend", used.map((p) => `<option value="${p.id}">${esc(p.title)}</option>`).join(""));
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
      const list = (k.dataset.kpi === "overdue" ? tasks.filter(isOverdue) : tasks.filter(isOpen))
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
  // My Holidays: each person enters their own (holidays differ per market). Utilization leaves them out.
  async function reloadHolidays() {
    const { data: rows } = await sb.from("staff_holidays").select("id, person_id, holiday_date, name").order("holiday_date");
    data.holidays = rows ?? [];
    draw();
  }
  function myHolidays() {
    const mine = () => data.holidays.filter((h) => h.person_id === me?.id);
    const list = () => {
      const rows = mine();
      return rows.length ? `<ul class="hol-list">${rows.map((h) => `<li class="${h.holiday_date < today() ? "past" : ""}">
          <span><b>${esc(fmtDay(h.holiday_date, true))}</b> ${esc(h.name)}</span>
          <button type="button" class="text-btn icon-only" data-del="${h.id}" title="Remove" aria-label="Remove ${esc(h.name)}">${icons.trash}</button></li>`).join("")}</ul>`
        : '<p class="muted small" style="margin:0">No holidays added yet.</p>';
    };
    let add = async () => {};
    const { form } = openModal({
      title: "My Holidays",
      intro: "Add the holidays you're off, for your market or the company. Those days are left out of your utilization, so you aren't measured against hours you weren't expected to work.",
      body: `
        <div class="form-grid hol-add">
          <label class="field">Date <input class="input" type="date" name="holiday_date"></label>
          <label class="field">Holiday <input class="input" name="name" maxlength="80" placeholder="e.g. Christmas Day, Diwali, Independence Day"></label>
        </div>
        <button type="button" class="text-btn" data-add>${icons.plus} Add Holiday</button>
        <h3 class="hol-title">Your Holidays</h3>
        <div data-list>${list()}</div>`,
      submitLabel: "Done",
      cancelLabel: "",
      // Enter in the date or name adds the holiday; Done with both empty closes
      onSubmit: async (f) => { if (f.holiday_date.value || f.name.value.trim()) { await add(); return false; } return true; },
    });
    const err = form.querySelector(".form-error");
    const fail = (m) => { err.textContent = m; err.hidden = false; };
    add = async () => {
      err.hidden = true;
      const day = form.holiday_date.value, name = form.name.value.trim();
      if (!day || !name) return fail("Choose the date and type the holiday's name.");
      if (mine().some((h) => h.holiday_date === day)) return fail("You already have a holiday on that date.");
      const { error: e1 } = await sb.from("staff_holidays").insert({ holiday_date: day, name });
      if (e1) return fail(/staff_holidays/.test(e1.message) && /exist|schema cache/i.test(e1.message) ? "Run database update 34 first." : e1.message);
      form.holiday_date.value = ""; form.name.value = "";
      await reloadHolidays();
      form.querySelector("[data-list]").innerHTML = list();
      toast("Holiday added.");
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
}
