// Tasks & Hours → Daily View: expected hours against what was logged, day by day.
// Hours not logged can be accounted for as Admin Task, Ad Hoc or Idle, and each person sets
// their own shift here. The same figures feed the overview, the Excel export and the leadership link.
import { sb } from "../supabase.js";
import { esc, icons, openModal, toast, PROGRAM_STATUS } from "../ui.js";
import { today, addDays, parseDay, isoDay, fmtDay, fmtH } from "../task-dates.js";
import { openTimeLog } from "./program-tasks.js";
import { TIME_KINDS, GENERAL, personDays, personTotals, dayTable, wireDayTable, workHours, shiftOn, shiftText, shiftHours, shiftLength,
  fmtTime, fmtWorkDays, offLabel } from "../hours-view.js";

const view = { person: null, span: "week", day: null };
const r2 = (n) => Math.round(n * 100) / 100;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const needs42 = (e) => (/staff_time|staff_shifts/.test(e.message) && /exist|schema cache/i.test(e.message) ? "Run database update 42 first." : e.message);

function range() {
  const t = parseDay(view.day ?? today());
  if (view.span === "month") return [isoDay(new Date(t.getFullYear(), t.getMonth(), 1)), isoDay(new Date(t.getFullYear(), t.getMonth() + 1, 0))];
  const mon = addDays(isoDay(t), -((t.getDay() + 6) % 7));
  return [mon, addDays(mon, 6)];
}
function move(n) {
  const [from] = range();
  if (view.span === "week") view.day = addDays(from, 7 * n);
  else { const t = parseDay(from); view.day = isoDay(new Date(t.getFullYear(), t.getMonth() + n, 1)); }
}

// data: the page's data; reload(): loads time and shifts again; timeOff(): opens My Time Off
export function renderDailyHours(box, { data, me, reload, timeOff }) {
  const staff = (data.team ?? []).filter((p) => p.is_active);
  if (view.person !== "all" && !staff.some((p) => p.id === view.person)) view.person = staff.some((p) => p.id === me?.id) ? me.id : "all";
  const canEdit = (id) => id === me?.id || me?.role === "admin";
  const person = () => staff.find((p) => p.id === view.person);
  const refresh = async () => { await reload(); draw(); };

  function draw() {
    const [from, to] = range();
    const p = person();
    const label = view.span === "month" ? parseDay(from).toLocaleDateString(undefined, { month: "long", year: "numeric" })
      : `${fmtDay(from)} – ${fmtDay(to, true)}`;
    const mine = p?.id === me?.id;
    box.innerHTML = `
      <div class="daily-bar">
        <select class="select" data-who aria-label="Person"><option value="all">Everyone</option>${staff.map((x) => `<option value="${x.id}" ${x.id === view.person ? "selected" : ""}>${esc(x.full_name)}${x.id === me?.id ? " (Me)" : ""}</option>`).join("")}</select>
        <div class="daily-nav"><button type="button" class="text-btn icon-only" data-move="-1" aria-label="Previous ${view.span}">${icons.back}</button>
          <strong>${esc(label)}</strong>
          <button type="button" class="text-btn icon-only" data-move="1" aria-label="Next ${view.span}">${icons.next}</button>
          <button type="button" class="text-btn" data-today>Today</button></div>
        <div class="daily-span" role="group" aria-label="Show">${["week", "month"].map((k) => `<button type="button" data-span="${k}" class="${view.span === k ? "on" : ""}" aria-pressed="${view.span === k}">${k === "week" ? "Week" : "Month"}</button>`).join("")}</div>
        ${p && canEdit(p.id) ? `<div class="daily-actions"><button type="button" class="text-btn" data-shift>${icons.clock} ${mine ? "My Shift" : "Shift"}</button>
          ${mine ? `<button type="button" class="text-btn" data-timeoff>${icons.calendar} My Time Off</button>` : ""}</div>` : ""}
      </div>
      ${p ? onePerson(p, from, to) : everyone(from, to)}`;
  }

  function onePerson(p, from, to) {
    const days = personDays(data, p, from, to), t = personTotals(data, p, days);
    const last = to < today() ? to : from > today() ? from : today();
    const s = shiftOn(data, p.id, last), std = workHours(data, p);
    const fact = (l, v, cls = "") => `<div class="${cls}"><dt>${l}</dt><dd>${v}</dd></div>`;
    return `
      <p class="daily-shift">${s ? `<b>${esc(shiftText(s))}</b> · ${fmtH(shiftHours(s))} of work a day after breaks`
        : `No shift set${p.id === me?.id ? " yet" : ""}. Using ${std.market ? `${esc(std.market)} work hours` : "standard hours"}: ${fmtH(std.hours)} a day, Mon–Fri.${canEdit(p.id) ? ` <button type="button" class="link-btn dark" data-shift>Set ${p.id === me?.id ? "My " : ""}Shift</button>` : ""}`}</p>
      <dl class="daily-facts">
        ${fact("Expected So Far", fmtH(t.expected))}${fact("Program Work", fmtH(t.program))}${fact("Admin Tasks", fmtH(t.admin))}${fact("Ad Hoc", fmtH(t.adhoc))}
        ${fact("Idle", fmtH(t.idle))}${fact("Not Logged", fmtH(t.gap), t.gap ? "gap" : "")}${fact("Utilization", t.pct == null ? "–" : `${t.pct}%`, "main")}
      </dl>
      ${dayTable(data, days, {
        open: view.span === "week",
        actions: (x) => (canEdit(p.id) ? `<button type="button" class="text-btn ${x.gap ? "" : "soft"}" data-add="${x.day}">${icons.plus} ${x.gap ? `Account For ${fmtH(x.gap)}` : "Add Time"}</button>` : ""),
        entry: (row) => {
          if (row.kind === "program") return `<button type="button" class="text-btn icon-only" data-task="${row.e.task_id}" title="Open Time Spent" aria-label="Adjust this time">${icons.edit}</button>`;
          return canEdit(p.id) ? `<button type="button" class="text-btn icon-only" data-edit="${row.e.id}" title="Edit" aria-label="Edit this entry">${icons.edit}</button>
            <button type="button" class="text-btn icon-only" data-del="${row.e.id}" title="Delete" aria-label="Delete this entry">${icons.trash}</button>` : "";
        },
      })}
      <p class="muted small daily-note">Admin tasks and ad hoc work count toward utilization. Idle time is shown but doesn't count. Night shifts belong to the day they start.</p>`;
  }

  // Everyone: hours not logged per person per day. A day opens that person's Daily View.
  function everyone(from, to) {
    const rows = staff.map((p) => { const days = personDays(data, p, from, to); return { p, days, t: personTotals(data, p, days) }; });
    if (!rows.length) return '<div class="empty"><div><strong>No Team Members Yet</strong></div></div>';
    const list = rows[0].days.map((x) => x.day);
    const cell = (p, x) => {
      const who = `${p.full_name}, ${fmtDay(x.day)}`;
      if (x.day > today()) return '<td class="num"><span class="nil">–</span></td>';
      if (x.off) return `<td class="num"><span class="muted small" title="${esc(offLabel(x.off))}">Off</span></td>`;
      if (!x.works) return `<td class="num"><span class="nil" title="Rest day">–</span></td>`;
      return `<td class="num"><button type="button" class="day-cell ${x.gap ? "gap" : "full"}" data-open="${p.id}" data-day="${x.day}" title="${esc(`${who}: ${fmtH(x.worked)} logged, ${fmtH(x.idle)} idle, ${fmtH(x.gap)} not logged`)}">${x.gap ? r2(x.gap) : icons.check}</button></td>`;
    };
    return `<p class="daily-shift grid-intro">Hours not logged each day, against each person's expected hours. Choose a day to see it.</p>
      <div class="table-wrap day-wrap"><table class="data day-grid ${view.span}" data-nosort><thead><tr><th>Person</th><th class="num">Not Logged</th><th class="num">Utilization</th>
        ${list.map((x) => { const d = parseDay(x); return `<th class="num ${x === today() ? "now" : ""}">${view.span === "week" ? `${d.toLocaleDateString(undefined, { weekday: "short" })} ` : ""}${d.getDate()}</th>`; }).join("")}</tr></thead>
        <tbody>${rows.map(({ p, days, t }) => `<tr><td class="who"><button type="button" class="link-btn dark" data-open="${p.id}">${esc(p.full_name)}</button></td>
          <td class="num"><b>${fmtH(t.gap)}</b></td><td class="num">${t.pct == null ? "–" : `${t.pct}%`}</td>${days.map((x) => cell(p, x)).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  // -------------------------------------------------------------------
  // Add or change one entry
  // -------------------------------------------------------------------
  function entryModal(p, day, entry = null) {
    const mine = p.id === me?.id;
    const dayOf = (x) => personDays(data, p, x, x)[0];
    const start = entry?.kind ?? "admin";
    const progs = (data.programs ?? []).filter((x) => x.status !== "archived" || x.id === entry?.program_id);
    const opts = (list) => list.map((x) => `<option value="${x.id}" ${x.id === entry?.program_id ? "selected" : ""}>${esc(x.title)}${x.status === "live" ? "" : ` (${PROGRAM_STATUS[x.status]?.label ?? x.status})`}</option>`).join("");
    const projects = progs.filter((x) => x.program_type === "project"), programs = progs.filter((x) => x.program_type !== "project");
    const gap = dayOf(day).gap;
    const { form } = openModal({
      title: entry ? "Edit Time" : "Account For Time",
      intro: mine ? "" : `For ${esc(p.full_name)}`,
      body: `
        <fieldset class="kind-pick"><legend>Type</legend>${Object.entries(TIME_KINDS).map(([k, v]) => `<label><input type="radio" name="kind" value="${k}" ${k === start ? "checked" : ""}> <span>${v.label}</span></label>`).join("")}</fieldset>
        <p class="hint" data-kindhint style="margin:-4px 0 0"></p>
        <div class="two">
          <label class="field"><span data-reasonlabel>What Was It?</span> <select class="select" name="reason"></select></label>
          <label class="field">Related To <select class="select" name="program"><option value="">${GENERAL}</option>
            ${programs.length ? `<optgroup label="Programs">${opts(programs)}</optgroup>` : ""}${projects.length ? `<optgroup label="Projects">${opts(projects)}</optgroup>` : ""}</select></label>
        </div>
        <p class="hint" style="margin:-6px 0 0">Not for one program or project? Keep “${GENERAL}”.</p>
        <label class="field"><span data-detaillabel>Details</span> <textarea class="input prose short" name="details" maxlength="1000" placeholder="What was done, for whom, and the result">${esc(entry?.details ?? "")}</textarea>
          <span class="hint">Shown in the Tasks &amp; Hours report. Leave out patient information.</span></label>
        <div class="${entry ? "two" : "three"}">
          <label class="field">Date <input class="input" type="date" name="day" value="${day}" max="${today()}"></label>
          ${entry ? "" : `<label class="field"><span>To <span class="muted" style="font-weight:400">(for more than one day)</span></span> <input class="input" type="date" name="to" max="${today()}"></label>`}
          <div class="field hours-field"><label for="st-hours">Hours</label><div class="stepper"><button type="button" data-step="-0.25" aria-label="15 minutes less">−</button>
            <input class="input" id="st-hours" type="number" name="hours" min="0.25" max="24" step="0.25" value="${entry ? Number(entry.hours) : gap || 1}"><button type="button" data-step="0.25" aria-label="15 minutes more">+</button></div></div>
        </div>
        <p class="day-sum" data-sum></p>`,
      submitLabel: entry ? "Save Changes" : "Add Time",
      saved: !!entry,
      onSubmit: async (f) => {
        const kind = f.kind.value, reason = f.reason.value, details = f.details.value.trim(), hours = Number(f.hours.value);
        const from = f.day.value, to = f.to?.value || from;
        if (!from) throw new Error("Choose the date.");
        if (to < from) throw new Error("The To date is before the first date.");
        if (to > today()) throw new Error("Time can be added up to today.");
        if (!(hours > 0 && hours <= 24)) throw new Error("Enter hours between 0.25 and 24.");
        if (/^Other /.test(reason) && !details) throw new Error("Please add a few details for “Other”.");
        if (parseDay(to) - parseDay(from) > 62 * 864e5) throw new Error("Add up to two months at a time.");
        // More than one day: the person's work days only, not rest days or days off
        const days = from === to ? [dayOf(from)] : personDays(data, p, from, to).filter((x) => x.expected > 0);
        if (!days.length) throw new Error("There are no work days between those dates.");
        const over = days.find((x) => x.worked + x.idle - (entry && entry.work_date === x.day ? Number(entry.hours) : 0) + hours > 24);
        if (over) throw new Error(`${fmtDay(over.day)} would have more than 24 hours.`);
        const row = { kind, reason, details: details || null, hours, program_id: f.program.value || null };
        const { data: saved, error } = entry ? await sb.from("staff_time").update({ ...row, work_date: from }).eq("id", entry.id).select("id")
          : await sb.from("staff_time").insert(days.map((x) => ({ ...row, work_date: x.day, person_id: p.id }))).select("id");
        if (error) throw new Error(needs42(error));
        if (!saved?.length) throw new Error("That entry couldn't be changed. Refresh the page and try again.");
        toast(entry ? "Time updated." : `${fmtH(hours * days.length)} added${days.length > 1 ? ` across ${plural(days.length, "day")}` : ""}.`);
        await refresh();
      },
    });
    const fillReasons = (keep) => {
      const k = form.kind.value, list = TIME_KINDS[k].reasons;
      form.reason.innerHTML = [...list, ...(keep && !list.includes(keep) ? [keep] : [])].map((x) => `<option ${x === keep ? "selected" : ""}>${esc(x)}</option>`).join("");
      form.querySelector("[data-kindhint]").textContent = TIME_KINDS[k].hint;
      form.querySelector("[data-reasonlabel]").textContent = k === "idle" ? "Why?" : "What Was It?";
    };
    const sync = () => {
      const from = form.day.value, to = form.to?.value || from, hours = Number(form.hours.value) || 0;
      form.querySelector("[data-detaillabel]").textContent = /^Other /.test(form.reason.value) ? "Details" : "Details (Optional)";
      const sum = form.querySelector("[data-sum]");
      if (!from || to < from || parseDay(to) - parseDay(from) > 62 * 864e5) { sum.textContent = ""; return; }
      if (from !== to) {
        const n = personDays(data, p, from, to).filter((x) => x.expected > 0).length;
        sum.innerHTML = `${plural(n, "work day")} × ${fmtH(hours)} = <b>${fmtH(n * hours)}</b>. Rest days and days off are skipped.`;
        return;
      }
      const x = dayOf(from), before = x.worked + x.idle - (entry && entry.work_date === from ? Number(entry.hours) : 0), left = r2(x.expected - before);
      sum.innerHTML = !x.expected ? `${x.off ? esc(offLabel(x.off)) : "Rest day"}: no hours expected. This is extra time.`
        : `Brings ${esc(fmtDay(from))} to <b>${fmtH(before + hours)}</b> of ${fmtH(x.expected)} expected.${left > 0 && left !== hours ? ` <button type="button" class="link-btn dark" data-fill="${left}">Use ${fmtH(left)}</button>` : ""}`;
    };
    form.addEventListener("click", (e) => {
      const st = e.target.closest("[data-step]"), fill = e.target.closest("[data-fill]");
      if (!st && !fill) return;
      const now = Number(form.hours.value) || 0;
      form.hours.value = fill ? fill.dataset.fill : Math.min(24, Math.max(0.25, r2((Number(st.dataset.step) > 0 ? Math.floor(now * 4 + 1e-6) + 1 : Math.ceil(now * 4 - 1e-6) - 1) / 4)));
      form.hours.dispatchEvent(new Event("input", { bubbles: true }));
    });
    form.addEventListener("change", (e) => { if (e.target.name === "kind") fillReasons(); sync(); });
    form.addEventListener("input", sync);
    fillReasons(entry?.reason);
    sync();
  }

  // -------------------------------------------------------------------
  // My Shift: start, end, breaks, work days, and the date it starts from
  // -------------------------------------------------------------------
  function shiftModal(p) {
    const mine = p.id === me?.id;
    const all = () => (data.shifts ?? []).filter((s) => s.person_id === p.id).sort((a, b) => b.effective_from.localeCompare(a.effective_from));
    const cur = shiftOn(data, p.id, today()) ?? all()[0];
    const w = (data.work_hours ?? []).find((x) => x.market.toLowerCase() === (p.market ?? "").toLowerCase());
    const pad = (n) => String(n).padStart(2, "0");
    const endFor = (h) => { const m = (9 * 60 + Math.round(h * 60)) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
    const v = cur ? { start: cur.start_time.slice(0, 5), end: cur.end_time.slice(0, 5), unpaid: cur.unpaid_break, paid: cur.paid_break, days: cur.work_days }
      : { start: "09:00", end: endFor(w ? Number(w.shift_hours) : 9), unpaid: w ? Math.round(w.unpaid_break * 60) : 60, paid: w ? Math.round(w.paid_break * 60) : 0, days: [1, 2, 3, 4, 5] };
    const history = () => (all().length ? `<ul class="hol-list">${all().map((s) => `<li><span><b>From ${esc(fmtDay(s.effective_from, true))}</b> ${esc(shiftText(s))} · ${fmtH(shiftHours(s))} a day</span>
      <button type="button" class="text-btn icon-only" data-rm="${s.id}" title="Remove" aria-label="Remove the schedule from ${esc(fmtDay(s.effective_from, true))}">${icons.trash}</button></li>`).join("")}</ul>`
      : `<p class="muted small" style="margin:0">None yet.</p>`);
    const { form } = openModal({
      title: mine ? "My Shift" : `Shift: ${p.full_name}`,
      intro: "The schedule sets the hours expected each day. Use local time.",
      body: `
        <div class="two">
          <label class="field">Starts <input class="input" type="time" name="start" value="${v.start}"></label>
          <label class="field">Ends <input class="input" type="time" name="end" value="${v.end}"></label>
        </div>
        <div class="two">
          <label class="field">Unpaid Break (Minutes) <input class="input" type="number" name="unpaid" min="0" max="480" step="5" value="${v.unpaid}"></label>
          <label class="field">Paid Break (Minutes) <input class="input" type="number" name="paid" min="0" max="480" step="5" value="${v.paid}"></label>
        </div>
        <fieldset class="kind-pick day-pick"><legend>Work Days</legend>${[1, 2, 3, 4, 5, 6, 0].map((n) => `<label><input type="checkbox" name="dow" value="${n}" ${v.days.includes(n) ? "checked" : ""}> <span>${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][n]}</span></label>`).join("")}</fieldset>
        <label class="field">Starting From <input class="input" type="date" name="from" value="${all().length ? today() : `${today().slice(0, 8)}01`}">
          <span class="hint">Earlier days keep the schedule they had, so past reports don't change.</span></label>
        <p class="day-sum" data-sum></p>
        <h3 class="hol-title">Saved Schedules</h3><div data-history>${history()}</div>`,
      submitLabel: "Save Shift",
      onSubmit: async (f) => {
        const c = read();
        if (c.problem) throw new Error(c.problem);
        if (!f.from.value) throw new Error("Choose the date this schedule starts from.");
        const { error } = await sb.from("staff_shifts").upsert({ person_id: p.id, effective_from: f.from.value, ...c.row }, { onConflict: "person_id,effective_from" });
        if (error) throw new Error(needs42(error));
        toast("Shift saved.");
        await refresh();
      },
    });
    function read() {
      const row = { start_time: form.start.value, end_time: form.end.value, unpaid_break: Number(form.unpaid.value || 0), paid_break: Number(form.paid.value || 0),
        work_days: [...form.querySelectorAll('[name="dow"]:checked')].map((x) => Number(x.value)) };
      const bad = (n) => !Number.isInteger(n) || n < 0 || n > 480;
      const problem = !row.start_time || !row.end_time ? "Enter when the shift starts and ends." : row.start_time === row.end_time ? "The shift starts and ends at the same time."
        : bad(row.unpaid_break) || bad(row.paid_break) ? "Enter breaks in whole minutes, up to 480." : shiftHours(row) <= 0 ? "The breaks are longer than the shift."
        : !row.work_days.length ? "Choose at least one work day." : "";
      return { row, problem };
    }
    const sync = () => {
      const { row, problem } = read(), sum = form.querySelector("[data-sum]");
      sum.innerHTML = problem ? esc(problem)
        : `${fmtH(shiftLength(row))} shift${row.end_time < row.start_time ? " (ends the next day)" : ""} − ${plural(row.unpaid_break + row.paid_break, "break minute")} = <b>${fmtH(shiftHours(row))} expected a day</b>, ${esc(fmtWorkDays(row.work_days))}`;
    };
    form.addEventListener("input", sync);
    form.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-rm]");
      if (!b) return;
      b.disabled = true;
      const { error } = await sb.from("staff_shifts").delete().eq("id", b.dataset.rm);
      if (error) { b.disabled = false; toast(needs42(error), "err"); return; }
      await refresh();
      form.querySelector("[data-history]").innerHTML = history();
      toast("Schedule removed.");
    });
    sync();
  }

  function removeEntry(entry) {
    openModal({
      title: "Delete This Entry?", intro: `${esc(fmtDay(entry.work_date, true))} · ${TIME_KINDS[entry.kind].label} · ${esc(entry.reason)} · ${fmtH(entry.hours)}`,
      body: "", submitLabel: "Delete", danger: true,
      onSubmit: async () => {
        const { error } = await sb.from("staff_time").delete().eq("id", entry.id);
        if (error) throw new Error(needs42(error));
        toast("Entry deleted.");
        await refresh();
      },
    });
  }

  wireDayTable(box);
  box.addEventListener("change", (e) => { if (e.target.matches("[data-who]")) { view.person = e.target.value; draw(); } });
  box.addEventListener("click", (e) => {
    const on = (a) => e.target.closest(`[data-${a}]`);
    let b;
    if ((b = on("move"))) { move(Number(b.dataset.move)); draw(); }
    else if (on("today")) { view.day = today(); draw(); }
    else if ((b = on("span"))) { view.span = b.dataset.span; draw(); }
    else if (on("shift")) shiftModal(person());
    else if (on("timeoff")) timeOff(refresh);
    else if ((b = on("open"))) { view.person = b.dataset.open; if (b.dataset.day) { view.day = b.dataset.day; view.span = "week"; } draw(); }
    else if ((b = on("add"))) entryModal(person(), b.dataset.add);
    else if ((b = on("edit"))) { const x = data.staff_time.find((y) => y.id === b.dataset.edit); entryModal(person(), x.work_date, x); }
    else if ((b = on("del"))) removeEntry(data.staff_time.find((y) => y.id === b.dataset.del));
    else if ((b = on("task"))) {
      const t = data.tasks.find((x) => x.id === b.dataset.task), g = data.programs.find((x) => x.id === t?.program_id);
      if (t && g) openTimeLog(t, g, staff, refresh);
    }
  });
  draw();
}
