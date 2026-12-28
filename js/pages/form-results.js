// Results for one assessment (scores, attempts, Admin score changes) or survey
// (summary per question, every response, names only when shared).
//   #/programs/<program>/results/<step>
import { sb } from "../supabase.js";
import { brand, esc, toast, openModal, icons, fmtDate, fmtDateTime, QTYPE, LIKERT, LIBS, loadScript, safeName, downloadBlob } from "../ui.js";
import { reviewItems, reviewPdf, reviewFileName, loadPdfLib } from "../answer-review.js";
import { imageData } from "../question-image.js";

export async function renderFormResults(main, program, stepId, me) {
  main.innerHTML = '<div class="empty" style="margin-top:24px"><div>Loading…</div></div>';
  const [{ data: step }, { data: questions }, { data: sections }, { data: enrolled }] = await Promise.all([
    sb.from("program_steps").select("*").eq("id", stepId).maybeSingle(),
    sb.from("assessment_questions").select("*, assessment_answer_keys(correct)").eq("step_id", stepId).order("position"),
    sb.from("form_sections").select("*").eq("step_id", stepId).order("position"),
    sb.from("enrollments").select("id, learner:profiles(full_name, email), enrollment_exclusions(step_id)").eq("program_id", program.id),
  ]);
  if (!step) { location.hash = `#/programs/${program.id}/journey`; return; }
  const reload = () => renderFormResults(main, program, stepId, me);
  const header = (title, sub, actions = "") => `
    <header class="topbar">
      <div>
        <a class="back-link" href="#/programs/${program.id}/journey">${icons.back} ${esc(program.title)}</a>
        <h1>${title}</h1><p>${sub}</p>
      </div>
      <div class="top-actions">${actions}
        <a class="text-btn" href="#/programs/${program.id}/form/${step.id}">${icons.edit} Edit ${step.step_type === "assessment" ? "Assessment" : "Survey"}</a>
      </div>
    </header>`;
  const sectionTitle = Object.fromEntries((sections ?? []).map((s) => [s.id, s.title]));
  const ctx = { main, program, step, questions: questions ?? [], enrolled: (enrolled ?? [])
    .filter((e) => !(e.enrollment_exclusions ?? []).some((x) => x.step_id === stepId)) // only learners who have this step
    .sort((a, b) => a.learner.full_name.localeCompare(b.learner.full_name)), me, reload, header, sectionTitle };
  ctx.sections = sections ?? [];
  return step.step_type === "assessment" ? assessmentResults(ctx) : surveyResults(ctx);
}

const minutes = (a) => (a.started_at && a.submitted_at ? Math.max(0, Math.round((new Date(a.submitted_at) - new Date(a.started_at)) / 60000)) : null);
const STATUS = { submitted: "Submitted", manual: "Entered By Admin", expired: "Time Ran Out", in_progress: "In Progress" };
// Secure Test Mode events (assessment_events)
const EVENT = {
  started: "Started The Test", resumed: "Reopened The Test", left_page: "Switched Away From The Test",
  fullscreen_exit: "Left Full Screen", returned: "Came Back", print_screen: "Pressed Print Screen",
  copy_attempt: "Tried To Copy", paste_attempt: "Tried To Paste", auto_submitted: "Submitted Automatically (Too Many Exits)",
};
const eventText = (ev) => `${EVENT[ev.kind] ?? ev.kind}${ev.kind === "returned" && ev.seconds_away != null ? ` (away ${ev.seconds_away < 60 ? `${ev.seconds_away} sec` : `${Math.round(ev.seconds_away / 60)} min`})` : ""}`;
const exitsPill = (n) => (n ? `<span class="pill crit">${n} Exit${n === 1 ? "" : "s"}</span>` : "");

// =====================================================================
// Assessment
// =====================================================================
async function assessmentResults({ main, program, step, questions, sections, enrolled, me, reload, header }) {
  const ids = enrolled.map((e) => e.id);
  const { data: attempts } = ids.length
    ? await sb.from("assessment_attempts").select("*, changer:profiles!assessment_attempts_changed_by_fkey(full_name)").eq("step_id", step.id).in("enrollment_id", ids).order("started_at")
    : { data: [] };
  const { data: progress } = ids.length && step.max_attempts
    ? await sb.from("step_progress").select("enrollment_id, extra_attempts").eq("step_id", step.id).in("enrollment_id", ids)
    : { data: [] };
  const extraOf = Object.fromEntries((progress ?? []).map((p) => [p.enrollment_id, p.extra_attempts ?? 0]));
  const isAdmin = me.role === "admin";
  const done = (attempts ?? []).filter((a) => a.status !== "in_progress" && a.percent != null);

  // Secure Test Mode log for this assessment
  const { data: events } = (attempts ?? []).length
    ? await sb.from("assessment_events").select("attempt_id, kind, seconds_away, created_at, attempt:assessment_attempts!inner(step_id)")
      .eq("attempt.step_id", step.id).order("created_at")
    : { data: [] };
  const eventsOf = (attemptId) => (events ?? []).filter((ev) => ev.attempt_id === attemptId);

  const rows = enrolled.map((e) => {
    const mine = (attempts ?? []).filter((a) => a.enrollment_id === e.id);
    const finished = mine.filter((a) => a.status !== "in_progress" && a.percent != null);
    const best = finished.length ? Math.max(...finished.map((a) => Number(a.percent))) : null;
    const passed = finished.some((a) => a.passed);
    const result = passed ? "Passed" : finished.length ? "Not Passed" : mine.length ? "In Progress" : "Not Started";
    const used = mine.filter((a) => a.status !== "manual").length;
    const extra = extraOf[e.id] ?? 0;
    const allowed = step.max_attempts ? step.max_attempts + extra : null;
    return { e, mine, finished, best, result, used, extra, allowed, usedUp: !!allowed && used >= allowed && !passed, last: finished.at(-1)?.submitted_at };
  });
  const tried = rows.filter((r) => r.finished.length);
  const avgBest = tried.length ? Math.round(tried.reduce((a, r) => a + r.best, 0) / tried.length) : null;
  const passRate = tried.length ? Math.round((tried.filter((r) => r.result === "Passed").length / tried.length) * 100) : null;
  const times = done.map(minutes).filter((m) => m != null);
  const avgTime = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null;

  // Per question: average share of the points earned by the attempts that had it
  const graded = done.filter((a) => a.results);
  const qStats = questions.map((q) => {
    const seen = graded.filter((a) => a.results[q.id] !== undefined);
    const pts = Number(q.points) || 0;
    const share = seen.reduce((t, a) => t + (pts ? Math.min(1, Number(a.results[q.id]) / pts) : Number(a.results[q.id]) > 0 ? 1 : 0), 0);
    return { q, seen: seen.length, rate: seen.length ? Math.round((share / seen.length) * 100) : null };
  });
  const keys = Object.fromEntries(questions.map((q) => [q.id, (Array.isArray(q.assessment_answer_keys) ? q.assessment_answer_keys[0] : q.assessment_answer_keys)?.correct ?? []]));
  const pool = (sections ?? []).some((s) => s.ask_count != null);
  const perLearner = step.total_items ?? questions.length;
  // Each learner's answer sheet: their best attempt that has answers
  const bestWithAnswers = (r) => r.mine.filter((a) => a.answers && a.status !== "manual")
    .sort((x, y) => Number(y.percent ?? 0) - Number(x.percent ?? 0) || new Date(y.submitted_at) - new Date(x.submitted_at))[0];
  const byQ = Object.fromEntries(questions.map((q) => [q.id, q]));
  const sheet = (r) => {
    const a = bestWithAnswers(r);
    if (!a) return null;
    const ids = a.question_order?.questions ?? questions.map((q) => q.id);
    const qs = ids.map((id) => byQ[id]).filter(Boolean);
    return { attempt: a, items: reviewItems({ questions: qs, sections, answers: a.answers, results: a.results, keys }) };
  };
  const released = step.answers_release === "after_submit" ? "auto" : step.answers_released_at ? "yes" : "no";

  const PILL = { Passed: "good", "Not Passed": "crit", "In Progress": "prog", "Not Started": "" };
  main.innerHTML = `
    ${header(`Results: ${esc(step.title)}`, `${pool ? `${perLearner} of ${questions.length} questions per learner` : `${questions.length} questions`}${step.passing_score != null ? ` · Pass mark ${Number(step.passing_score)}%` : ""}${step.max_attempts ? ` · ${step.max_attempts} attempt${step.max_attempts === 1 ? "" : "s"} allowed` : ""}`,
      `${released === "auto" ? '<span class="pill teal">Answers Shown After Submitting</span>'
        : released === "yes" ? `<span class="pill good">Answers Released</span><button class="text-btn" data-release="0">${icons.lock} Unrelease</button>`
        : `<span class="pill warn">Answers Not Released</span><button class="text-btn" data-release="1">${icons.check} Release Answers</button>`}
       <button class="text-btn" data-pdfall>${icons.download} Download All</button>
       <button class="text-btn" data-export>${icons.download} Export Excel</button>`)}
    <div class="kpi-grid">
      <div class="card kpi"><span class="label">Learners Who Took It</span><b>${tried.length}<small> / ${enrolled.length}</small></b><span class="muted small">enrolled learners</span></div>
      <div class="card kpi"><span class="label">Average Best Score</span><b>${avgBest == null ? "–" : `${avgBest}%`}</b><span class="muted small">each learner's best attempt</span></div>
      <div class="card kpi"><span class="label">Pass Rate</span><b>${passRate == null ? "–" : `${passRate}%`}</b><span class="muted small">of learners who took it</span></div>
      <div class="card kpi"><span class="label">Average Time</span><b>${avgTime == null ? "–" : `${avgTime} min`}</b><span class="muted small">per attempt</span></div>
    </div>
    <section class="card live-box" data-live><div class="muted">Checking who is taking this test…</div></section>
    ${isAdmin ? "" : '<div class="notice info" style="margin-bottom:12px">Only Admin can change scores or enter scores manually.</div>'}
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>Learner</th><th>Best Score</th><th>Result</th><th>Attempts</th><th>Last Submitted</th><th></th></tr></thead>
        <tbody data-learners>${rows.map((r) => `
          <tr>
            <td class="name"><strong>${esc(r.e.learner.full_name)}</strong><span>${esc(r.e.learner.email)}</span></td>
            <td>${r.best == null ? '<span class="muted">–</span>' : `<div class="meter"><i style="width:${r.best}%"></i></div> ${r.best}%`}</td>
            <td><span class="pill ${PILL[r.result]}">${r.result}</span></td>
            <td>${r.used}${r.allowed ? ` / ${r.allowed}` : ""}${r.extra ? ` <span class="pill" title="Given by Admin or a trainer">+${r.extra} Extra</span>` : ""}${r.usedUp ? ' <span class="pill crit">All Used</span>' : ""}${r.mine.some((a) => a.status === "manual") ? ' <span class="pill">Manual</span>' : ""}
              ${exitsPill(r.mine.reduce((n, a) => n + (a.exit_count ?? 0), 0))}</td>
            <td>${esc(fmtDateTime(r.last))}</td>
            <td class="actions">
              ${r.mine.length ? `<button class="btn sm" data-attempts="${r.e.id}">Attempts</button>` : ""}
              ${bestWithAnswers(r) ? `<button class="btn sm ghost icon" data-pdf="${r.e.id}" title="Download answers (PDF)" aria-label="Download answers">${icons.download}</button>` : ""}
              ${r.usedUp ? `<button class="btn sm" data-retake="${r.e.id}">Give Another Attempt</button>` : ""}
              ${isAdmin ? `<button class="btn sm" data-enter="${r.e.id}">Enter Score</button>` : ""}
            </td>
          </tr>`).join("") || '<tr><td colspan="6" class="muted">No learners enrolled yet.</td></tr>'}</tbody>
      </table>
    </div>
    <h2 class="section-title" style="margin-top:22px">Question Analysis</h2>
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>#</th><th>Question</th><th>Type</th><th>Points</th><th>Times Given</th><th>Answered Correctly</th></tr></thead>
        <tbody>${qStats.map((s, i) => `
          <tr><td>${i + 1}</td><td>${esc(s.q.question)}</td><td>${esc(QTYPE[s.q.qtype]?.label ?? "")}</td><td>${Number(s.q.points)}</td><td>${s.seen}</td>
            <td>${s.rate == null ? '<span class="muted">No answers yet</span>' : `<div class="meter ${s.rate < 50 ? "low" : ""}"><i style="width:${s.rate}%"></i></div> ${s.rate}% <span class="muted small">of ${s.seen}</span>`}</td></tr>`).join("")}</tbody>
      </table>
    </div>`;

  watchLive(main.querySelector("[data-live]"), step, enrolled, reload);

  const byEnrollment = Object.fromEntries(rows.map((r) => [r.e.id, r]));
  main.querySelector("[data-learners]").addEventListener("click", (ev) => {
    const a = ev.target.closest("[data-attempts]");
    const m = ev.target.closest("[data-enter]");
    const g = ev.target.closest("[data-retake]");
    if (g) giveAttempt(byEnrollment[g.dataset.retake]);
    if (a) showAttempts(byEnrollment[a.dataset.attempts]);
    if (m) changeScore(byEnrollment[m.dataset.enter], null);
    const d = ev.target.closest("[data-pdf]");
    if (d) downloadOne(byEnrollment[d.dataset.pdf]).catch((err) => toast(err.message, "err"));
  });

  // Release / Unrelease the correct answers
  main.querySelector("[data-release]")?.addEventListener("click", (ev) => {
    const release = ev.currentTarget.dataset.release === "1";
    openModal({
      title: release ? "Release Answers?" : "Unrelease Answers?",
      intro: release
        ? "Learners who have passed or used all their attempts can now open Review Answers. They only see the questions they were given."
        : "Learners won't be able to open Review Answers until you release them again.",
      body: "",
      submitLabel: release ? "Release Answers" : "Unrelease",
      onSubmit: async () => {
        const { error } = await sb.rpc("release_assessment_answers", { p_step: step.id, p_release: release });
        if (error) throw new Error(/function|schema cache/i.test(error.message) ? "Run database update 22 first." : error.message);
        toast(release ? "Answers released." : "Answers unreleased.");
        reload();
      },
    });
  });

  // Answer sheets as PDF: one learner, or everyone in a ZIP
  let pictures = null;   // question images, loaded once
  const loadPictures = async () => { pictures ??= await imageData(questions.map((q) => q.image_path)); };
  const pdfFor = (Pdf, r) => {
    const s2 = sheet(r);
    return s2 && reviewPdf(Pdf, { programTitle: program.title, stepTitle: step.title, learner: r.e.learner.full_name, email: r.e.learner.email,
      attempt: s2.attempt, items: s2.items, platform: brand.platform, images: pictures });
  };
  async function downloadOne(r) {
    const [Pdf] = await Promise.all([loadPdfLib(), loadPictures()]);
    pdfFor(Pdf, r)?.save(reviewFileName(r.e.learner.full_name, step.title));
  }
  main.querySelector("[data-pdfall]").addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const list = rows.filter((r) => bestWithAnswers(r));
    if (!list.length) { toast("No submitted answers to download yet.", "err"); return; }
    btn.disabled = true;
    try {
      const [Pdf] = await Promise.all([loadPdfLib(), loadScript(LIBS.jszip), loadPictures()]);
      const zip = new window.JSZip();
      for (const r of list) zip.file(reviewFileName(r.e.learner.full_name, step.title), pdfFor(Pdf, r).output("blob"));
      downloadBlob(await zip.generateAsync({ type: "blob" }), `${safeName(step.title)} - All Answers.zip`);
      toast(`${list.length} answer sheet${list.length === 1 ? "" : "s"} downloaded.`);
    } catch (err) { toast(err.message, "err"); } finally { btn.disabled = false; }
  });

  function showAttempts(r) {
    const { form } = openModal({
      title: `Attempts: ${r.e.learner.full_name}`,
      wide: true,
      body: `<div class="table-wrap"><table class="data">
        <thead><tr><th>#</th><th>Started</th><th>Time</th><th>Score</th><th>Status</th><th>Test Activity</th><th></th></tr></thead>
        <tbody>${r.mine.map((a, i) => `
          <tr>
            <td>${i + 1}</td><td>${esc(fmtDateTime(a.started_at ?? a.submitted_at))}</td>
            <td>${minutes(a) == null ? "–" : `${minutes(a)} min`}</td>
            <td>${a.percent == null ? "–" : `<b>${Number(a.percent)}%</b>`}${a.max_score ? ` <span class="muted small">(${Number(a.score)} / ${Number(a.max_score)})</span>` : ""}
              ${a.original_percent != null ? `<div class="muted small">Was ${Number(a.original_percent)}%</div>` : ""}
              ${a.change_reason ? `<div class="muted small">${esc(a.changer?.full_name ?? "Admin")}: “${esc(a.change_reason)}”</div>` : ""}</td>
            <td><span class="pill ${a.passed ? "good" : a.status === "in_progress" ? "prog" : ""}">${STATUS[a.status]}${a.passed ? " · Passed" : ""}</span></td>
            <td>${exitsPill(a.exit_count) || (eventsOf(a.id).length ? '<span class="muted small">No Exits</span>' : '<span class="muted">–</span>')}
              ${eventsOf(a.id).length ? `<button type="button" class="btn sm" data-activity="${a.id}">View</button>` : ""}</td>
            <td class="actions">${isAdmin ? `<button type="button" class="btn sm" data-change="${a.id}">Change Score</button>` : ""}</td>
          </tr>`).join("")}</tbody></table></div>`,
      submitLabel: "Close",
      cancelLabel: "",
    });
    form.querySelector("tbody").addEventListener("click", (ev) => {
      const act = ev.target.closest("[data-activity]");
      if (act) return showActivity(r, r.mine.findIndex((a) => a.id === act.dataset.activity));
      const b = ev.target.closest("[data-change]");
      if (!b) return;
      form.closest(".modal-backdrop").remove();
      changeScore(r, r.mine.find((a) => a.id === b.dataset.change));
    });
  }

  function showActivity(r, i) {
    const a = r.mine[i];
    openModal({
      title: `Test Activity: ${r.e.learner.full_name}`,
      intro: `Attempt ${i + 1}${a.exit_count ? ` · left the test ${a.exit_count} time${a.exit_count === 1 ? "" : "s"}` : " · never left the test"}`,
      body: `<div class="table-wrap"><table class="data">
        <thead><tr><th>Time</th><th>What Happened</th></tr></thead>
        <tbody>${eventsOf(a.id).map((ev) => `<tr>
          <td>${esc(fmtDateTime(ev.created_at))}</td>
          <td>${["left_page", "fullscreen_exit", "print_screen", "auto_submitted"].includes(ev.kind) ? `<b>${esc(eventText(ev))}</b>` : esc(eventText(ev))}</td>
        </tr>`).join("")}</tbody></table></div>`,
      submitLabel: "Close",
      cancelLabel: "",
    });
  }

  function giveAttempt(r) {
    openModal({
      title: `Give Another Attempt: ${r.e.learner.full_name}`,
      intro: `They have used ${r.used} of ${r.allowed} attempt${r.allowed === 1 ? "" : "s"}. This gives them one more. Their earlier attempts and scores stay in the record, and this is saved in the Activity Log.`,
      body: `<label class="field">Reason <input class="input" name="reason" value="Test was submitted automatically"></label>`,
      submitLabel: "Give Another Attempt",
      onSubmit: async (f) => {
        if (!f.reason.value.trim()) throw new Error("Please give a reason.");
        const { error } = await sb.rpc("grant_extra_attempt", { p_step: step.id, p_enrollment: r.e.id, p_reason: f.reason.value.trim() });
        if (error) throw error;
        toast(`${r.e.learner.full_name} can take the test again.`);
        reload();
      },
    });
  }

  function changeScore(r, attempt) {
    openModal({
      title: attempt ? `Change Score: ${r.e.learner.full_name}` : `Enter Score: ${r.e.learner.full_name}`,
      intro: attempt
        ? `Current score ${attempt.percent == null ? "–" : `${Number(attempt.percent)}%`}. The original score is kept in the record.`
        : `Use this for an assessment taken outside ${brand.platform}, for example on paper. It counts as a separate attempt.`,
      body: `
        <label class="field">Score (%) <input class="input" type="number" name="pct" min="0" max="100" step="0.1" value="${attempt?.percent ?? ""}" style="max-width:160px"></label>
        <label class="field">Reason <input class="input" name="reason" placeholder="${attempt ? "e.g. Re-marked question 4" : "e.g. Paper assessment on 12 Nov"}"></label>`,
      submitLabel: "Save Score",
      onSubmit: async (f) => {
        const pct = f.pct.value === "" ? NaN : Number(f.pct.value);
        if (!(pct >= 0 && pct <= 100)) throw new Error("Enter a score from 0 to 100.");
        if (!f.reason.value.trim()) throw new Error("Please give a reason.");
        const { error } = await sb.rpc("admin_set_score", {
          p_step: step.id, p_enrollment: r.e.id, p_attempt: attempt?.id ?? null, p_percent: pct, p_reason: f.reason.value.trim(),
        });
        if (error) throw error;
        toast("Score saved. Dashboards now show the new score.");
        reload();
      },
    });
  }

  main.querySelector("[data-export]").addEventListener("click", async () => {
    try {
      await loadScript(LIBS.xlsx);
      const X = window.XLSX;
      const wb = X.utils.book_new();
      const add = (name, data, widths) => {
        const ws = Array.isArray(data[0]) ? X.utils.aoa_to_sheet(data, { cellDates: true }) : X.utils.json_to_sheet(data, { cellDates: true });
        ws["!cols"] = widths.map((w) => ({ wch: w }));
        X.utils.book_append_sheet(wb, ws, name);
      };
      add("Learners", rows.map((r) => ({
        Learner: r.e.learner.full_name, Email: r.e.learner.email, "Best Score %": r.best ?? "", Result: r.result,
        "Attempts Used": r.used, "Last Submitted": r.last ? new Date(r.last) : "",
      })), [26, 32, 13, 12, 13, 20]);
      const who = Object.fromEntries(enrolled.map((e) => [e.id, e.learner]));
      add("Attempts", (attempts ?? []).length ? attempts.map((a) => ({
        Learner: who[a.enrollment_id]?.full_name, Email: who[a.enrollment_id]?.email, Status: STATUS[a.status],
        Started: a.started_at ? new Date(a.started_at) : "", Submitted: a.submitted_at ? new Date(a.submitted_at) : "",
        "Minutes Taken": minutes(a) ?? "", Score: a.score ?? "", "Out Of": a.max_score ?? "", "Score %": a.percent ?? "",
        Passed: a.passed == null ? "" : a.passed ? "Yes" : "No", "Times Left Test": a.exit_count ?? 0, "Original Score %": a.original_percent ?? "",
        "Changed By": a.changer?.full_name ?? "", Reason: a.change_reason ?? "",
      })) : [["No attempts yet."]], [26, 32, 16, 18, 18, 13, 8, 8, 9, 8, 15, 16, 20, 30]);
      const attemptNo = Object.fromEntries(rows.flatMap((r) => r.mine.map((a, i) => [a.id, i + 1])));
      const enrollmentOf = Object.fromEntries((attempts ?? []).map((a) => [a.id, a.enrollment_id]));
      add("Test Activity", (events ?? []).length ? events.map((ev) => ({
        Learner: who[enrollmentOf[ev.attempt_id]]?.full_name ?? "", Email: who[enrollmentOf[ev.attempt_id]]?.email ?? "",
        Attempt: attemptNo[ev.attempt_id] ?? "", Time: new Date(ev.created_at), Event: EVENT[ev.kind] ?? ev.kind,
        "Seconds Away": ev.seconds_away ?? "",
      })) : [["No test activity recorded."]], [26, 32, 9, 20, 40, 13]);
      add("Questions", qStats.map((s, i) => ({
        "#": i + 1, Question: s.q.question, Type: QTYPE[s.q.qtype]?.label, Points: Number(s.q.points),
        "Answered Correctly %": s.rate ?? "", "Times Given": s.seen,
      })), [4, 60, 24, 8, 20, 15]);
      X.writeFile(wb, `${safeName(step.title)} - Assessment Results.xlsx`);
    } catch (err) { toast(err.message, "err"); }
  });
}

// ---------------------------------------------------------------------
// Taking It Now: learners in this test right now, refreshed every 10 seconds
// ---------------------------------------------------------------------
const EXIT_KINDS = ["left_page", "fullscreen_exit", "print_screen"];
const ago = (t) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(t)) / 1000));
  return s < 60 ? `${s} sec ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} hr ago`;
};
const clock = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

function watchLive(box, step, enrolled, reload) {
  const who = Object.fromEntries(enrolled.map((e) => [e.id, e.learner]));
  let seen = null;           // attempt ids on screen last time
  let finishedSome = false;

  const draw = async () => {
    const { data: open, error } = await sb.from("assessment_attempts")
      .select("id, enrollment_id, started_at, deadline_at, exit_count")
      .eq("step_id", step.id).eq("status", "in_progress").order("started_at");
    if (error) { box.innerHTML = `<div class="muted">Couldn't check who is taking this test: ${esc(error.message)}</div>`; return; }
    const now = Date.now();
    // Still running: within the time limit (plus the 2-minute grace), or started in the last 3 hours if there's no limit
    const live = (open ?? []).filter((a) => who[a.enrollment_id] && (a.deadline_at
      ? new Date(a.deadline_at).getTime() + 120000 > now
      : now - new Date(a.started_at).getTime() < 3 * 3600000));
    const ids = live.map((a) => a.id);
    const { data: events } = ids.length && step.secure_mode
      ? await sb.from("assessment_events").select("attempt_id, kind, seconds_away, created_at").in("attempt_id", ids).order("created_at")
      : { data: [] };

    if (seen && [...seen].some((id) => !ids.includes(id))) finishedSome = true;
    seen = new Set(ids);

    const rowsHtml = live.map((a) => {
      const mine = (events ?? []).filter((ev) => ev.attempt_id === a.id);
      const last = mine.at(-1);
      const lastExit = mine.findLastIndex((ev) => EXIT_KINDS.includes(ev.kind));
      const lastBack = mine.findLastIndex((ev) => ["returned", "resumed"].includes(ev.kind));
      const away = step.secure_mode && lastExit > lastBack;
      const l = who[a.enrollment_id];
      return `<tr>
        <td class="name"><strong>${esc(l.full_name)}</strong><span>${esc(l.email)}</span></td>
        <td>${esc(fmtDateTime(a.started_at))}</td>
        <td>${a.deadline_at ? `<b data-deadline="${esc(a.deadline_at)}">${clock(new Date(a.deadline_at) - now)}</b>` : '<span class="muted">No Limit</span>'}</td>
        <td>${away ? '<span class="pill crit">Away Now</span>' : '<span class="pill good">On The Test</span>'}</td>
        <td>${step.secure_mode ? (a.exit_count ? exitsPill(a.exit_count) : "0") : '<span class="muted">–</span>'}</td>
        <td>${last ? `${esc(eventText(last))}<div class="muted small">${ago(last.created_at)}</div>` : `<span class="muted">Started ${ago(a.started_at)}</span>`}</td>
      </tr>`;
    }).join("");

    box.innerHTML = `
      <div class="live-head">
        <h2 class="section-title" style="margin:0"><span class="live-dot"></span> Taking It Now${live.length ? ` (${live.length})` : ""}</h2>
        <span class="muted small">Updates every 10 seconds · ${esc(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" }))}</span>
      </div>
      ${finishedSome ? '<div class="notice info" style="margin-top:10px">Someone just finished. <button type="button" class="link-btn dark" data-refresh>Refresh Results</button> to see their score.</div>' : ""}
      ${live.length ? `<div class="table-wrap" style="margin-top:10px"><table class="data">
          <thead><tr><th>Learner</th><th>Started</th><th>Time Left</th><th>Status</th><th>Exits</th><th>Last Activity</th></tr></thead>
          <tbody>${rowsHtml}</tbody></table></div>`
        : '<p class="muted" style="margin:8px 0 0">No One Is Taking This Test Right Now.</p>'}
      ${!step.secure_mode && live.length ? '<p class="muted small" style="margin:8px 0 0">Secure Test Mode is off for this test, so leaving the test isn\'t tracked.</p>' : ""}`;
    box.querySelector("[data-refresh]")?.addEventListener("click", reload);
  };

  draw();
  const poll = setInterval(() => {
    if (!document.body.contains(box)) return stopAll();
    if (document.visibilityState === "visible") draw();
  }, 10000);
  const tick = setInterval(() => {
    if (!document.body.contains(box)) return stopAll();
    box.querySelectorAll("[data-deadline]").forEach((el) => { el.textContent = clock(new Date(el.dataset.deadline) - Date.now()); });
  }, 1000);
  function stopAll() { clearInterval(poll); clearInterval(tick); }
}

// =====================================================================
// Survey
// =====================================================================
async function surveyResults({ main, step, questions, enrolled, header, sectionTitle }) {
  const [{ data: responses }, { data: people }] = await Promise.all([
    sb.from("survey_responses").select("*").eq("step_id", step.id).order("submitted_at"),
    sb.from("profiles").select("id, full_name, email"),
  ]);
  const name = Object.fromEntries((people ?? []).map((p) => [p.id, p]));
  const list = responses ?? [];
  const named = list.filter((r) => r.respondent_id).length;
  const answersFor = (q) => list.map((r) => ({ r, v: r.answers?.[q.id] })).filter((x) => x.v != null && x.v !== "" && !(Array.isArray(x.v) && !x.v.length));
  const who = (r) => (r.respondent_id ? esc(name[r.respondent_id]?.full_name ?? "Former Learner") : "Anonymous");

  const bars = (labels, counts, total) => `<div class="bars-h">${labels.map((l, i) => {
    const pct = total ? Math.round((counts[i] / total) * 100) : 0;
    return `<div class="bar-row"><span class="bar-name">${esc(l)}</span><div class="hbar-track"><i style="width:${pct}%"></i></div><b>${counts[i]}</b><span class="muted small">${pct}%</span></div>`;
  }).join("")}</div>`;

  const summary = (q) => {
    const ans = answersFor(q);
    if (!ans.length) return '<p class="muted">No answers yet.</p>';
    if (q.qtype === "rating") {
      const counts = [1, 2, 3, 4, 5].map((n) => ans.filter((a) => Number(a.v) === n).length);
      const avg = ans.reduce((s, a) => s + Number(a.v), 0) / ans.length;
      return `<div class="big-stat"><b>${avg.toFixed(1)}</b><span class="stars">${Array.from({ length: 5 }, (_, i) => `<span class="star ${i < Math.round(avg) ? "on" : ""}">${icons.star}</span>`).join("")}</span><span class="muted small">average of ${ans.length}</span></div>
        ${bars(["5 Stars", "4 Stars", "3 Stars", "2 Stars", "1 Star"], counts.slice().reverse(), ans.length)}`;
    }
    if (q.qtype === "likert") return bars(LIKERT, LIKERT.map((_, i) => ans.filter((a) => Number(a.v) === i).length), ans.length);
    if (q.qtype === "nps") {
      const promoters = ans.filter((a) => Number(a.v) >= 9).length;
      const detractors = ans.filter((a) => Number(a.v) <= 6).length;
      const score = Math.round(((promoters - detractors) / ans.length) * 100);
      return `<div class="big-stat"><b>${score > 0 ? "+" : ""}${score}</b><span class="muted small">Net Promoter Score (from −100 to +100)</span></div>
        ${bars(["Promoters (9–10)", "Passives (7–8)", "Detractors (0–6)"], [promoters, ans.length - promoters - detractors, detractors], ans.length)}`;
    }
    if (q.qtype === "single" || q.qtype === "multi") {
      const counts = q.options.map((_, i) => ans.filter((a) => (Array.isArray(a.v) ? a.v.includes(i) : Number(a.v) === i)).length);
      return bars(q.options, counts, ans.length);
    }
    return `<ul class="text-answers">${ans.map((a) => `<li><div class="prose-text">${esc(a.v)}</div><span class="muted small">${who(a.r)} · ${esc(fmtDate(a.r.submitted_at))}</span></li>`).join("")}</ul>`;
  };

  let lastSection = undefined;
  main.innerHTML = `
    ${header(`Responses: ${esc(step.title)}`, `${questions.length} questions`, `<button class="text-btn" data-export>${icons.download} Export Excel</button>`)}
    <div class="kpi-grid">
      <div class="card kpi"><span class="label">Responses</span><b>${list.length}<small> / ${enrolled.length}</small></b><span class="muted small">enrolled learners</span></div>
      <div class="card kpi"><span class="label">Shared Their Name</span><b>${named}</b><span class="muted small">${list.length - named} anonymous</span></div>
      <div class="card kpi"><span class="label">Response Rate</span><b>${enrolled.length ? Math.round((list.length / enrolled.length) * 100) : 0}%</b><span class="muted small">of enrolled learners</span></div>
      <div class="card kpi"><span class="label">Last Response</span><b class="small-b">${list.length ? esc(fmtDate(list.at(-1).submitted_at)) : "–"}</b><span class="muted small">&nbsp;</span></div>
    </div>
    <div class="stack">${questions.map((q, i) => {
      const sec = q.section_id && q.section_id !== lastSection ? `<h2 class="section-title">${esc(sectionTitle[q.section_id] ?? "")}</h2>` : "";
      lastSection = q.section_id;
      return `${sec}<section class="card q-result">
        <div class="card-head"><h2>${i + 1}. ${esc(q.question)}</h2><span class="muted small">${esc(QTYPE[q.qtype]?.label ?? "")} · ${answersFor(q).length} answer${answersFor(q).length === 1 ? "" : "s"}</span></div>
        ${summary(q)}
      </section>`;
    }).join("") || '<div class="empty"><div><strong>No Questions Yet</strong>Build the survey first.</div></div>'}</div>`;

  main.querySelector("[data-export]").addEventListener("click", async () => {
    try {
      await loadScript(LIBS.xlsx);
      const X = window.XLSX;
      const wb = X.utils.book_new();
      const text = (q, v) => {
        if (v == null || v === "") return "";
        if (q.qtype === "likert") return LIKERT[v] ?? v;
        if (q.qtype === "single") return q.options[v] ?? v;
        if (q.qtype === "multi") return (Array.isArray(v) ? v : [v]).map((i) => q.options[i] ?? i).join("; ");
        return v;
      };
      const rowsOut = list.map((r) => {
        const row = { Submitted: new Date(r.submitted_at), Name: r.respondent_id ? name[r.respondent_id]?.full_name ?? "" : "Anonymous", Email: r.respondent_id ? name[r.respondent_id]?.email ?? "" : "" };
        questions.forEach((q, i) => { row[`${i + 1}. ${q.question}`.slice(0, 250)] = text(q, r.answers?.[q.id]); });
        return row;
      });
      const ws = rowsOut.length ? X.utils.json_to_sheet(rowsOut, { cellDates: true }) : X.utils.aoa_to_sheet([["No responses yet."]]);
      ws["!cols"] = [{ wch: 18 }, { wch: 24 }, { wch: 30 }, ...questions.map(() => ({ wch: 30 }))];
      X.utils.book_append_sheet(wb, ws, "Responses");
      X.writeFile(wb, `${safeName(step.title)} - Survey Responses.xlsx`);
    } catch (err) { toast(err.message, "err"); }
  });
}
