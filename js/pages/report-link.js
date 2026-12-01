// Share Report: a private link to one program's or project's report for leadership.
// Anyone with the link sees that report (no sign-in), with filters. Turn it off or replace it any time.
import { sb } from "../supabase.js";
import { esc, toast, openModal, copyText, fmtDateTime } from "../ui.js";

const linkFor = (token) => `${location.origin}${location.pathname.replace(/[^/]*$/, "")}report.html#${token}`;

export async function shareReport(program) {
  const { form, close } = openModal({
    title: "Share Report",
    intro: `A link to <b>${esc(program.title)}</b>'s live report for leadership. No sign-in needed. They see only this ${program.program_type === "project" ? "project" : "program"}, and can filter it.`,
    body: '<div data-box><div class="empty"><div>Loading…</div></div></div>',
    submitLabel: "",
    cancelLabel: "Close",
  });
  const box = form.querySelector("[data-box]");

  async function draw() {
    const { data, error } = await sb.from("report_links").select("token, created_at, views, last_viewed_at").eq("program_id", program.id).maybeSingle();
    if (error) {
      box.innerHTML = `<div class="notice">${esc(/relation|schema cache|does not exist/i.test(error.message) ? "Run database update 25 first." : error.message)}</div>`;
      return;
    }
    if (!data) {
      box.innerHTML = `<button type="button" class="btn primary" data-make>Create Link</button>`;
      return;
    }
    const url = linkFor(data.token);
    box.innerHTML = `
      <div class="field-row">
        <input class="input" readonly value="${esc(url)}" data-url>
        <button type="button" class="btn primary" data-copy>Copy Link</button>
      </div>
      <p class="muted small">${data.views ? `Opened ${data.views} time${data.views === 1 ? "" : "s"}, last ${esc(fmtDateTime(data.last_viewed_at))}.` : "Not opened yet."}
        <a href="${esc(url)}" target="_blank" rel="noopener">Open Report</a></p>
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

  box.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.matches("[data-copy]")) { copyText(box.querySelector("[data-url]").value); return; }
    b.disabled = true;
    let error = null;
    if (b.matches("[data-make]")) ({ error } = await sb.from("report_links").insert({ program_id: program.id }));
    if (b.matches("[data-off], [data-new]")) ({ error } = await sb.from("report_links").delete().eq("program_id", program.id));
    if (!error && b.matches("[data-new]")) ({ error } = await sb.from("report_links").insert({ program_id: program.id }));
    if (error) { toast(error.message, "err"); b.disabled = false; return; }
    toast(b.matches("[data-off]") ? "Link turned off. It no longer opens the report." : b.matches("[data-new]") ? "New link ready. The old one no longer works." : "Link ready.");
    draw();
  });
  draw();
  return close;
}
