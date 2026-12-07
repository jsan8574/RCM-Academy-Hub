// Tasks & Hours: the Technical Training team's deliverables and time across all programs.
// Every program name, bar and number opens that program's Tasks tab.
// What's shown is worked out in hours-view.js, which the leadership link uses too.
import { sb } from "../supabase.js";
import { esc, icons, openModal, toast } from "../ui.js";
import { fmtDay, today } from "../task-dates.js";
import { isOpen, isOverdue, setTaskView } from "./program-tasks.js";
import { PERIODS, hoursView, usedPrograms } from "../hours-view.js";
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
    sb.from("profiles").select("id, full_name, role, is_active").in("role", ["admin", "ld"]).order("full_name"),
    sb.from("programs").select("id, title, status, start_date, task_session_date").neq("status", "archived").order("title"),
    sb.from("session_delivery").select("*, step:program_steps(id, title, program_id, session_start)"),
  ]);
  // Each person's own holidays (update 34; empty until it's run)
  const { data: holidays } = await sb.from("staff_holidays").select("id, person_id, holiday_date, name").order("holiday_date");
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
  const data = { tasks, time, team, programs, holidays: holidays ?? [], deliveries: (deliveries ?? []).map((x) => ({ ...x, learners: covered[x.step_id] ?? 0 })) };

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

  main.querySelectorAll("[data-period]").forEach((b) => b.addEventListener("click", () => {
    filters.period = b.dataset.period;
    main.querySelectorAll("[data-period]").forEach((x) => x.classList.toggle("on", x === b));
    draw();
  }));
  main.querySelectorAll("[data-f]").forEach((el) => el.addEventListener("change", () => { filters[el.dataset.f] = el.value; draw(); }));
  draw();
  main.querySelector("[data-share]").addEventListener("click", () => shareHoursReport());
}
