// Share Report: a private link to one program's or project's report for leadership.
// Anyone with the link sees that report (no sign-in), with filters. Turn it off or replace it any time.
// The sender also chooses what the report includes and can add an update for leadership
// (kept even when the link is turned off or replaced).
import { sb } from "../supabase.js";
import { esc, toast, openModal, copyText, fmtDateTime, drafts, icons } from "../ui.js";
import "../rich-text.js";   // lists and links while typing

const linkFor = (token) => `${location.origin}${location.pathname.replace(/[^/]*$/, "")}report.html#${token}`;

const NOTES = [
  ["highlights", "Highlights", "Wins and milestones worth knowing about."],
  ["challenges", "Challenges", "What got in the way, and what it affected."],
  ["shout_outs", "Shout-Outs", "People who went above and beyond, and why."],
  ["pending_items", "Pending Items", "What is still open or waiting on someone."],
];

const actionRow = (i, a = {}) => `
  <div class="plan-row" data-plan-row>
    <input class="input" name="plan_action_${i}" value="${esc(a.action ?? "")}" placeholder="What will be done" aria-label="Action">
    <input class="input" name="plan_owner_${i}" value="${esc(a.owner ?? "")}" placeholder="Owner (optional)" aria-label="Owner">
    <input class="input" type="date" name="plan_due_${i}" value="${esc(a.due ?? "")}" aria-label="Target date (optional)" title="Target date (optional)">
    <button type="button" class="plan-del" data-plan-del aria-label="Remove this action" title="Remove">${icons.x}</button>
  </div>`;

export async function shareReport(program) {
  const project = program.program_type === "project";
  const key = `report:${program.id}`;
  const { data: saved, error: setErr } = await sb.from("report_settings")
    .select("show_tasks, show_hours, highlights, challenges, shout_outs, pending_items, action_plan")
    .eq("program_id", program.id).maybeSingle();
  const missing = setErr && /relation|schema cache|does not exist/i.test(setErr.message);
  const s = saved ?? { show_tasks: false, show_hours: true, action_plan: [] };

  // Enough action rows for what was saved, or for an unsaved draft
  const draftRows = Object.keys(drafts.read(key)?.values ?? {})
    .map((k) => Number(k.match(/^plan_action_(\d+)$/)?.[1] ?? -1)).reduce((a, b) => Math.max(a, b), -1) + 1;
  const rows = Math.max(s.action_plan?.length ?? 0, draftRows, 1);

  const { form, close } = openModal({
    title: "Share Report",
    wide: true,
    intro: `A link to <b>${esc(program.title)}</b>'s live report for leadership. No sign-in needed. They see only this ${project ? "project" : "program"}, and can filter it.`,
    body: `
      <div data-box><div class="empty"><div>Loading…</div></div></div>
      ${missing ? '<div class="notice">Run database update 28 to choose what the report includes and add an update for leadership.</div>' : setErr ? `<div class="notice">${esc(setErr.message)}</div>` : `
      <section class="share-sec">
        <h3 class="sub-title">What To Include</h3>
        <p class="muted small">The ${project ? "overview, objectives and tasks are" : "overview, objectives, learning journey and learner progress are"} always included.</p>
        <div class="checklist">
          ${project ? "" : `<label class="check-row"><input type="checkbox" name="show_tasks" ${s.show_tasks ? "checked" : ""}>
            <span><strong>Tasks</strong><span class="muted">The team's tasks for this program, with status, owner and due date.</span></span></label>`}
          <label class="check-row"><input type="checkbox" name="show_hours" ${s.show_hours ? "checked" : ""}>
            <span><strong>Hours Logged</strong><span class="muted">Time logged on each task, with totals by owner.</span></span></label>
        </div>
      </section>
      <section class="share-sec">
        <h3 class="sub-title">Update For Leadership <span class="muted small">(Optional)</span></h3>
        <p class="muted small">Fill in any of these. Empty ones are left out of the report.</p>
        <div class="form-grid share-notes">
          ${NOTES.map(([k, label, hint]) => `<label class="field">${label}
            <textarea class="input prose short" data-rich name="${k}" placeholder="${esc(hint)}">${esc(s[k] ?? "")}</textarea></label>`).join("")}
        </div>
        <h3 class="sub-title">Action Plan <span class="muted small">(Optional)</span></h3>
        <p class="muted small">Next steps, who owns them and, where one can be set, a target date.</p>
        <div class="plan-list" data-plan>${Array.from({ length: rows }, (_, i) => actionRow(i, s.action_plan?.[i])).join("")}</div>
        <button type="button" class="btn sm" data-plan-add>${icons.plus} Add Action</button>
      </section>`}`,
    submitLabel: setErr ? "" : "Save Report Details",
    cancelLabel: "Close",
    draft: setErr ? null : key,
    onSubmit: async (f) => {
      const plan = [...f.querySelectorAll("[data-plan-row]")].map((r) => {
        const [action, owner, due] = [...r.querySelectorAll("input")].map((el) => el.value.trim());
        return { action, owner: owner || null, due: due || null };
      });
      if (plan.some((a) => !a.action && (a.owner || a.due))) throw new Error("Each action plan row needs a description of what will be done.");
      const row = {
        program_id: program.id,
        show_tasks: project ? false : f.show_tasks.checked,
        show_hours: f.show_hours.checked,
        action_plan: plan.filter((a) => a.action),
        ...Object.fromEntries(NOTES.map(([k]) => [k, f[k].value.trim() || null])),
      };
      const { error } = await sb.from("report_settings").upsert(row, { onConflict: "program_id" });
      if (error) throw error;
      toast("Saved. The report shows these details now.");
    },
  });
  const box = form.querySelector("[data-box]");

  // Hours belong to tasks: a program's hours show only when its tasks do
  const tasksBox = form.querySelector('[name="show_tasks"]');
  const hoursBox = form.querySelector('[name="show_hours"]');
  const syncHours = () => {
    if (!tasksBox || !hoursBox) return;
    hoursBox.disabled = !tasksBox.checked;
    hoursBox.closest(".check-row").classList.toggle("off", !tasksBox.checked);
  };
  tasksBox?.addEventListener("change", syncHours);
  syncHours();

  // Action plan rows
  const plan = form.querySelector("[data-plan]");
  form.querySelector("[data-plan-add]")?.addEventListener("click", () => {
    const n = plan.querySelectorAll("[data-plan-row]").length;
    plan.insertAdjacentHTML("beforeend", actionRow(n));
    plan.lastElementChild.querySelector("input").focus();
  });
  plan?.addEventListener("click", (e) => {
    const del = e.target.closest("[data-plan-del]");
    if (!del) return;
    const rowsNow = plan.querySelectorAll("[data-plan-row]");
    if (rowsNow.length === 1) rowsNow[0].querySelectorAll("input").forEach((el) => { el.value = ""; });
    else del.closest("[data-plan-row]").remove();
    // Keep names in order so a saved draft matches the rows
    plan.querySelectorAll("[data-plan-row]").forEach((r, i) => {
      const [a, o, d] = r.querySelectorAll("input");
      a.name = `plan_action_${i}`; o.name = `plan_owner_${i}`; d.name = `plan_due_${i}`;
    });
    form.dispatchEvent(new Event("change"));
  });

  linkBox(box, { table: "report_links", col: "program_id", val: program.id, url: (t) => linkFor(t), update: 25 });
  return close;
}

// Share Tasks & Hours: one link for the whole department's tasks and hours.
// Leaders choose the period and filter by program or person, as on the Tasks & Hours page.
export function shareHoursReport() {
  const { form, close } = openModal({
    title: "Share Tasks & Hours",
    intro: "A link to the team's live Tasks &amp; Hours for leadership. No sign-in needed. They see the same figures as this page (tasks, hours, utilization and live session delivery), can switch the period and filter by program or person. No emails or task notes are shown.",
    body: '<div data-box><div class="empty"><div>Loading…</div></div></div>',
    submitLabel: "",
    cancelLabel: "Close",
  });
  linkBox(form.querySelector("[data-box]"), { table: "hours_report_links", col: null, url: (t) => linkFor(`hours/${t}`), update: 30 });
  return close;
}

// Share the Dashboard: one link for the whole department's Dashboard.
// Leaders choose the period and filters, as on the Dashboard page.
export function shareDashboardReport() {
  const { form, close } = openModal({
    title: "Share Link For Leadership",
    intro: "A link to the team's live Dashboard for leadership. No sign-in needed. They see the same figures, charts and tables as the Dashboard page, can switch the period and use the filters. No emails are shown, and Live Now isn't included.",
    body: '<div data-box><div class="empty"><div>Loading…</div></div></div>',
    submitLabel: "",
    cancelLabel: "Close",
  });
  linkBox(form.querySelector("[data-box]"), { table: "dashboard_report_links", col: null, url: (t) => linkFor(`dashboard/${t}`), update: 31 });
  return close;
}

// The link itself: create, copy, open, replace, turn off.
// col/val pick the row (a program's link); with col null it's the department's one row.
function linkBox(box, { table, col, val, url, update }) {
  const pick = (q) => (col ? q.eq(col, val) : q.not("token", "is", null));
  async function draw() {
    const { data, error } = await pick(sb.from(table).select("token, created_at, views, last_viewed_at")).maybeSingle();
    if (error) {
      box.innerHTML = `<div class="notice">${esc(/relation|schema cache|does not exist/i.test(error.message) ? `Run database update ${update} first.` : error.message)}</div>`;
      return;
    }
    if (!data) {
      box.innerHTML = `<button type="button" class="btn primary" data-make>Create Link</button>`;
      return;
    }
    const href = url(data.token);
    box.innerHTML = `
      <div class="field-row">
        <input class="input" readonly value="${esc(href)}" data-url>
        <button type="button" class="btn primary" data-copy>Copy Link</button>
      </div>
      <p class="muted small">${data.views ? `Opened ${data.views} time${data.views === 1 ? "" : "s"}, last ${esc(fmtDateTime(data.last_viewed_at))}.` : "Not opened yet."}
        <a href="${esc(href)}" target="_blank" rel="noopener">Open Report</a></p>
      <details class="fb-more" style="margin-top:12px">
        <summary>Link Options</summary>
        <p class="muted small">Anyone who has the link can open the report, so share it only with leadership.</p>
        <div class="row-actions">
          <button type="button" class="btn" data-new>Replace With A New Link</button>
          <button type="button" class="btn danger" data-off>Turn Off Link</button>
        </div>
      </details>`;
    box.querySelector("[data-url]").addEventListener("focus", (e) => e.target.select());
  }
  const row = col ? { [col]: val } : { views: 0 };   // the department comes from whoever creates it
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.matches("[data-copy]")) { copyText(box.querySelector("[data-url]").value); return; }
    b.disabled = true;
    let error = null;
    if (b.matches("[data-make]")) ({ error } = await sb.from(table).insert(row));
    if (b.matches("[data-off], [data-new]")) ({ error } = await pick(sb.from(table).delete()));
    if (!error && b.matches("[data-new]")) ({ error } = await sb.from(table).insert(row));
    if (error) { toast(error.message, "err"); b.disabled = false; return; }
    toast(b.matches("[data-off]") ? "Link turned off. It no longer opens the report." : b.matches("[data-new]") ? "New link ready. The old one no longer works." : "Link ready.");
    draw();
  });
  draw();
}
