// Learner side: My learning dashboard, a program page, the module player and assessments.
//   #/home                          dashboard
//   #/home/<program>                program page
//   #/home/<program>/module/<step>  module inside RCM Academy Hub
//   #/home/<program>/assessment/<step>
//
// Admin and Trainer open the same pages read-only from a program ("Preview As Learner"):
//   #/preview/new/<program>/...          as a new learner (welcome steps treated as done)
//   #/preview/<learner id>/<program>/... as an enrolled learner, with their real progress
import { sb } from "../supabase.js";
import { recordingLinks, brand, team, esc, toast, openModal, icons, stepIcon, fmtDate, fmtDateTime, PROGRAM_TYPE, STEP_TYPE, LIKERT } from "../ui.js";
import { imageHtml, showImages } from "../question-image.js";
import { isoDay, parseDay, today, daysOverdue } from "../task-dates.js";
import { newMessage } from "./messages.js";
import { startSecureTest, enterFullScreen, secureRulesHtml, MAX_EXITS } from "../secure-test.js";
import { matchingBody, wireMatching, readMatching, fillMatching, crosswordBody, wireCrossword, readCrossword, fillCrossword } from "../question-kinds.js";
import { openReview, reviewItems } from "../answer-review.js";
import { loadWindowHosts, viaWindow } from "../module-window.js";

const UPLOAD_BUCKET = "learner-uploads";
const VIDEO_BUCKET = "welcome-videos";
const MAX_FILE_MB = 5;
// Certificates and workbooks: PDFs, or screenshots / photos (PNG, JPG)
const FILE_TYPES = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" };
const FILE_ACCEPT = "application/pdf,.pdf,image/png,.png,image/jpeg,.jpg,.jpeg";
const fileTypeOf = (file) =>
  FILE_TYPES[file.type] ? file.type
  : /\.pdf$/i.test(file.name) ? "application/pdf"
  : /\.png$/i.test(file.name) ? "image/png"
  : /\.jpe?g$/i.test(file.name) ? "image/jpeg" : null;
const DAY = 86400000;

// Who the pages are showing, and where their links point
let mode = { preview: false, base: "#/home", learnerId: null, name: "", email: "" };

export async function renderLearning(main, ctx) {
  mode = { preview: false, base: "#/home", learnerId: ctx.me.id, name: ctx.me.full_name, email: ctx.me.email ?? "" };
  return route(main, ctx, ctx.params);
}

export async function renderPreview(main, ctx) {
  const [as = "new", programId, ...rest] = ctx.params;
  // The learner view always belongs to one program, opened from Programs
  if (!programId) {
    main.innerHTML = `
      <header class="topbar"><div><h1>Learner View</h1><p>See a program exactly as a learner does.</p></div></header>
      <div class="empty"><div><strong>Open A Program First</strong>Go to <b>Programs</b>, open a program and click <b>Preview As Learner</b>.
        <div style="margin-top:12px"><a class="btn primary" href="#/programs">${icons.programs} Go To Programs</a></div></div></div>`;
    return;
  }
  const [{ data: program }, { data: enrolled }] = await Promise.all([
    sb.from("programs").select("id, title").eq("id", programId).maybeSingle(),
    sb.from("enrollments").select("learner:profiles(id, full_name)").eq("program_id", programId),
  ]);
  const learners = [...new Map((enrolled ?? []).filter((e) => e.learner).map((e) => [e.learner.id, e.learner])).values()]
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
  const viewed = learners.find((l) => l.id === as);
  const learnerId = viewed ? as : null;
  mode = { preview: true, base: `#/preview/${learnerId ?? "new"}`, learnerId, name: viewed?.full_name ?? "Learner", email: "Preview" };

  main.innerHTML = `
    <div class="preview-bar">
      <a class="btn sm" href="#/programs/${programId}">${icons.back} Back To Program</a>
      <span class="pill prog">Learner View</span>
      <span>${program ? `<b>${esc(program.title)}</b>: ` : ""}what a learner sees. <b>Nothing you do here is saved.</b></span>
      <label>View As
        <select class="select" data-as>
          <option value="new">A New Learner</option>
          ${learners.map((l) => `<option value="${l.id}" ${l.id === learnerId ? "selected" : ""}>${esc(l.full_name)}</option>`).join("")}
        </select>
      </label>
    </div>
    <div id="preview-body"></div>`;
  main.querySelector("[data-as]").addEventListener("change", (e) => { location.hash = `#/preview/${e.target.value}/${programId}`; });
  return route(main.querySelector("#preview-body"), ctx, [programId, ...rest]);
}

function route(main, ctx, params) {
  const [programId, view, stepId] = params;
  if (!programId) return dashboard(main);
  if (view === "module") return modulePlayer(main, ctx, programId, stepId);
  if (view === "assessment") return assessmentPage(main, ctx, programId, stepId);
  if (view === "survey") return surveyPage(main, ctx, programId, stepId);
  return programPage(main, ctx, programId);
}

const previewOnly = () => toast("This is the learner view. Nothing is saved here.");

// ---------------------------------------------------------------------
// Live Now: while the portal is open, tell trainers where this learner is
// (every 30 seconds, and straight away when they move). Not in the learner view.
// ---------------------------------------------------------------------
let here = { page: "home", program: null, step: null };
let beating = false;
function setHere(page, program = null, step = null) {
  if (mode.preview) return;
  here = { page, program, step };
  beat();
  if (beating) return;
  beating = true;
  setInterval(beat, 30000);
  document.addEventListener("visibilitychange", beat);
  window.addEventListener("hashchange", () => setTimeout(beat, 100));
}
function beat() {
  if (mode.preview) return;
  const onLearning = !location.hash || location.hash.startsWith("#/home");
  const h = onLearning ? here : { page: "portal", program: null, step: null };
  sb.rpc("learner_heartbeat", { p_page: h.page, p_program: h.program, p_step: h.step, p_visible: document.visibilityState === "visible" })
    .then(() => {}, () => {});
}

// Learners go back to My Learning; in the learner view the program page is the start
const backLink = (cls) => mode.preview ? "" : `<a class="${cls}" href="${mode.base}">${icons.back} My Learning</a>`;

// =====================================================================
// Shared: load everything about one or more enrolments
// =====================================================================
async function loadEnrollments(programId = null) {
  let enrollments;
  if (mode.preview && !mode.learnerId) {
    // A made-up enrolment in every program that isn't archived
    let q = sb.from("programs").select("*").neq("status", "archived").order("created_at", { ascending: false });
    if (programId) q = q.eq("id", programId);
    const { data, error } = await q;
    if (error) throw error;
    const now = new Date().toISOString();
    enrollments = data.map((p) => ({
      id: null, program_id: p.id, program: p, due_date_override: null,
      welcome_watched_seconds: 0, welcome_completed_at: now, reading_ack_at: now,
    }));
  } else {
    let q = sb.from("enrollments").select("*, program:programs(*)").eq("learner_id", mode.learnerId);
    if (programId) q = q.eq("program_id", programId);
    const { data: rows, error } = await q;
    if (error) throw error;
    // Learners never see drafts, or programs they've dropped out of.
    // The Learner View still shows a draft (with a notice) so it can be checked before going live.
    enrollments = rows.filter((e) => e.program && (mode.preview || e.program.status !== "draft") && !e.dropped_at);
  }

  const programIds = enrollments.map((e) => e.program_id);
  const enrollmentIds = enrollments.map((e) => e.id).filter(Boolean);
  if (!programIds.length) return [];

  const none = Promise.resolve({ data: [] });
  const [{ data: steps }, { data: progress }, { data: uploads }, { data: exclusions }, { data: ownDates }, { data: extensions }] = await Promise.all([
    sb.from("program_steps").select("*").in("program_id", programIds).order("position"),
    enrollmentIds.length ? sb.from("step_progress").select("*").in("enrollment_id", enrollmentIds) : none,
    enrollmentIds.length
      ? sb.from("uploads").select("*").in("enrollment_id", enrollmentIds).order("uploaded_at", { ascending: false })
      : none,
    // Steps Trainer removed for this learner
    enrollmentIds.length ? sb.from("enrollment_exclusions").select("enrollment_id, step_id").in("enrollment_id", enrollmentIds) : none,
    // The learner's own due dates (given by Trainer), before update 27 there are none
    enrollmentIds.length ? sb.from("enrollment_step_dates").select("enrollment_id, step_id, due_at").in("enrollment_id", enrollmentIds).then((r) => (r.error ? { data: [] } : r)) : none,
    // Steps reopened for the learner after the program ended (update 35)
    enrollmentIds.length ? sb.from("step_extensions").select("enrollment_id, step_id, until_date").in("enrollment_id", enrollmentIds).then((r) => (r.error ? { data: [] } : r), () => ({ data: [] })) : none,
  ]);
  const stepIds = (steps ?? []).map((s) => s.id);
  // Only links for steps that are open come back (the database hides the rest)
  const { data: links } = stepIds.length
    ? await sb.from("step_links").select("step_id, url").in("step_id", stepIds)
    : { data: [] };
  const linkByStep = Object.fromEntries((links ?? []).map((l) => [l.step_id, l.url]));
  const { data: formQs } = stepIds.length
    ? await sb.from("assessment_questions").select("step_id").in("step_id", stepIds)
    : { data: [] };
  const formSteps = new Set((formQs ?? []).map((q) => q.step_id));

  return enrollments.map((e) => {
    const removed = new Set((exclusions ?? []).filter((x) => x.enrollment_id === e.id).map((x) => x.step_id));
    const myDue = Object.fromEntries((ownDates ?? []).filter((d) => d.enrollment_id === e.id).map((d) => [d.step_id, d.due_at]));
    // A reopened step (program Completed, date not passed) is due on its Finish By date
    const todayIso = isoToday();
    const extra = Object.fromEntries((extensions ?? []).filter((x) => x.enrollment_id === e.id && e.program.status === "completed" && x.until_date >= todayIso)
      .map((x) => [x.step_id, x.until_date]));
    const mySteps = (steps ?? []).filter((s) => s.program_id === e.program_id && !removed.has(s.id))
      .map((s) => (extra[s.id] ? { ...s, due_at: extra[s.id], close_at: null, extendedUntil: extra[s.id] } : myDue[s.id] ? { ...s, due_at: myDue[s.id] } : s));
    const progressByStep = Object.fromEntries((progress ?? []).filter((p) => p.enrollment_id === e.id).map((p) => [p.step_id, p]));
    const uploadsByStep = {};
    for (const u of (uploads ?? []).filter((u) => u.enrollment_id === e.id)) (uploadsByStep[u.step_id] ??= []).push(u);
    const view = { ...e, steps: mySteps, progressByStep, uploadsByStep, linkByStep, formSteps };
    view.steps = mySteps.map((s) => ({ ...s, state: stepState(s, view) }));
    const required = view.steps.filter((s) => s.is_required);
    view.done = required.filter((s) => s.state.key === "done").length;
    view.total = required.length;
    view.pct = view.total ? Math.round((view.done / view.total) * 100) : 0;
    view.dueDate = e.due_date_override ?? e.program.due_date;
    // Still finishing reopened steps: shown with the programs in progress, due on the last Finish By date
    const late = view.steps.filter((s) => s.extendedUntil && s.state.key !== "done");
    if (late.length) { view.reopened = late; view.dueDate = late.map((s) => s.extendedUntil).sort().at(-1); }
    // Recordings still to watch after the program ended (update 38): the program stays with those in progress
    const recs = e.program.status === "completed" ? view.steps.filter((s) => catchUp(s) && s.state.key === "open") : [];
    if (recs.length) view.recordings = recs;
    return view;
  });
}

const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const gatesPassed = (e) =>
  (!e.program.welcome_video_path || e.welcome_completed_at) &&
  (!e.program.required_reading || e.reading_ack_at);

// What a step looks like to the learner right now
// A live session with a recording, once it's over: learners who missed it (or part of it)
// can watch the recording and confirm it (update 37)
const sessionOver = (s) => !s.session_start || new Date(s.session_end ?? s.session_start) < new Date();
const catchUp = (s) => s.step_type === "ilt_session" && !!s.recording_url && sessionOver(s);
const partsWord = (n) => (n === 2 ? "both parts" : `all ${n} parts`);
const recKey = (id, i) => `rec-opened:${id}${i ? `:${i}` : ""}`;
const recOpened = (id, i = 0) => { try { return !!localStorage.getItem(recKey(id, i)); } catch { return false; } };
// Watch buttons: one per recording ("Part 1", "Part 2" when Teams made several)
const recButtons = (s, label, cls = "") => {
  const links = recordingLinks(s);
  return links.map((u, i) => `<a class="btn ${cls}${links.length > 1 && recOpened(s.id, i) ? " rec-seen" : ""}" href="${esc(u)}" target="_blank" rel="noopener" data-act="watch-rec" data-step="${s.id}" data-part="${i}">${icons.play} ${links.length > 1 ? `Watch Part ${i + 1}` : label}</a>`).join("");
};

function stepState(step, e) {
  const p = e.progressByStep[step.id];
  const latestUpload = e.uploadsByStep[step.id]?.[0];
  if (p?.status === "completed") return { key: "done", label: step.step_type === "resource" ? "Reviewed" : "Completed" };

  const status = e.program.status;
  if (status === "scheduled") return { key: "locked", label: "Opens When The Program Starts" };
  if (status === "on_hold") return { key: "locked", label: "Paused: The Program Is On Hold" };
  if (status === "completed" && catchUp(step)) return { key: "open", label: "Recording Available" };
  if ((status === "completed" && !step.extendedUntil) || status === "archived") return { key: "locked", label: "Closed: The Program Has Ended" };
  if (!gatesPassed(e)) {
    return { key: "locked", label: e.program.welcome_video_path && !e.welcome_completed_at
      ? "Watch The Welcome Video First" : "Read The Required Reading First" };
  }
  if (step.unlock_at && new Date(step.unlock_at) > new Date()) return { key: "locked", label: `Opens ${fmtDateTime(step.unlock_at)}` };
  if (step.close_at && new Date(step.close_at) < new Date()) return { key: "locked", label: "Closed" };
  if (step.step_type === "upload" && latestUpload?.status === "pending") return { key: "review", label: "Waiting For Trainer Review" };
  if (step.step_type === "upload" && latestUpload?.status === "rejected") return { key: "redo", label: "Returned: Please Upload Again" };
  if (catchUp(step)) return { key: "open", label: "Recording Available" };
  if (p?.status === "in_progress") return { key: "open", label: "In Progress" };
  return { key: "open", label: step.step_type === "resource" ? "Extra · Not Counted" : "Ready To Start" };
}

// "Due In 3 Days" / "Overdue By 2 Days" (work days, so due Friday is 1 day overdue on Monday) / "Due 30 Nov 2026"
function dueInfo(value, done = false) {
  if (!value || done) return null;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : isoDay(new Date(value));
  const late = daysOverdue(day), days = Math.round((parseDay(day) - parseDay(today())) / DAY);
  if (late) return { cls: "crit", text: `Overdue By ${late} Day${late === 1 ? "" : "s"}` };
  if (days < 0) return { cls: "warn", text: `Due ${fmtDate(value)}` };   // the weekend after the due date
  if (days === 0) return { cls: "crit", text: "Due Today" };
  if (days <= 7) return { cls: "warn", text: `Due In ${days} Day${days === 1 ? "" : "s"}` };
  return { cls: "", text: `Due ${fmtDate(value)}` };
}
const duePill = (info) => (info ? `<span class="pill ${info.cls}">${esc(info.text)}</span>` : "");

// =====================================================================
// Dashboard
// =====================================================================
async function dashboard(main) {
  setHere("home");
  main.innerHTML = `
    <header class="topbar"><div><h1>My Learning</h1><p>Welcome, ${esc(mode.name.split(" ")[0])}. Here's where you are with each program.</p></div></header>
    <div id="dash"><div class="empty"><div>Loading…</div></div></div>`;
  const box = main.querySelector("#dash");

  let list;
  try {
    list = await loadEnrollments();
  } catch (err) {
    box.innerHTML = `<div class="empty"><div><strong>Couldn't Load Your Programs</strong>${esc(err.message)}</div></div>`;
    return;
  }
  if (!list.length) {
    box.innerHTML = `<div class="empty"><div><strong>No Programs Yet</strong>Programs will appear here once the ${team()} enrolls you.</div></div>`;
    return;
  }

  const ended = (e) => ["completed", "archived"].includes(e.program.status) && !e.reopened && !e.recordings;
  const active = list.filter((e) => !ended(e));
  const finished = list.filter(ended);

  // Things needing attention across all programs
  const now = Date.now();
  const attention = [];
  for (const e of active) {
    for (const s of e.steps) {
      if (s.state.key === "done") continue;
      // After the program ends, a recording to watch has no deadline to chase
      const info = e.program.status === "completed" && !s.extendedUntil ? null : dueInfo(s.due_at);
      if (info && info.cls) attention.push({ e, s, info, when: new Date(s.due_at).getTime() });
      if (s.state.key === "redo") attention.push({ e, s, info: { cls: "crit", text: "Upload Returned" }, when: 0 });
    }
    const pInfo = !e.reopened && !e.recordings && dueInfo(e.dueDate, e.pct === 100);   // reopened steps already show their own date
    if (pInfo && pInfo.cls) attention.push({ e, s: null, info: pInfo, when: new Date(e.dueDate).getTime() });
  }
  attention.sort((a, b) => a.when - b.when);

  // Ended programs (shown only for a recording to watch) have no sessions coming up
  const sessions = active.filter((e) => !["completed", "archived"].includes(e.program.status)).flatMap((e) => e.steps
    .filter((s) => s.step_type === "ilt_session" && s.session_start && new Date(s.session_end ?? s.session_start).getTime() > now)
    .map((s) => ({ e, s })))
    .sort((a, b) => new Date(a.s.session_start) - new Date(b.s.session_start))
    .slice(0, 5);

  const totalDone = list.reduce((n, e) => n + e.done, 0);
  const totalSteps = list.reduce((n, e) => n + e.total, 0);

  box.innerHTML = `
    <div class="kpi-row">
      <div class="card kpi"><span class="label">Programs</span><b>${active.length}</b><span class="muted">in progress</span></div>
      <div class="card kpi"><span class="label">Steps Completed</span><b>${totalDone}<small> / ${totalSteps}</small></b><span class="muted">across all programs</span></div>
      <div class="card kpi ${attention.length ? "warn" : ""}"><span class="label">Need Attention</span><b>${attention.length}</b><span class="muted">due soon, overdue or returned</span></div>
    </div>

    <div class="learn-grid">
      <div class="stack">
        ${active.length ? active.map(programCard).join("") : '<div class="empty"><div><strong>Nothing In Progress</strong>You have finished all your current programs.</div></div>'}
        ${finished.length ? `<h2 class="section-title">Finished</h2>${finished.map(programCard).join("")}` : ""}
      </div>
      <div class="stack">
        <div class="card">
          <div class="card-head"><h2>Needs Attention</h2></div>
          ${attention.length ? `<ul class="mini-list">${attention.slice(0, 8).map(({ e, s, info }) => `
            <li><a href="${mode.base}/${e.program_id}">${esc(s ? s.title : e.program.title)}</a>
              <span class="muted">${esc(s ? e.program.title : "Program deadline")}</span>${duePill(info)}</li>`).join("")}</ul>`
            : '<p class="muted">You\'re on track. Nothing is due in the next 7 days.</p>'}
        </div>
        <div class="card">
          <div class="card-head"><h2>Upcoming Live Sessions</h2></div>
          ${sessions.length ? `<ul class="mini-list">${sessions.map(({ e, s }) => `
            <li><a href="${mode.base}/${e.program_id}">${esc(s.title)}</a>
              <span class="muted">${esc(fmtDateTime(s.session_start))}</span>
              ${e.linkByStep[s.id] ? `<a class="pill good" href="${esc(e.linkByStep[s.id])}" target="_blank" rel="noopener">Join On Teams</a>` : '<span class="pill">Link Opens On The Day</span>'}</li>`).join("")}</ul>`
            : '<p class="muted">No live sessions coming up.</p>'}
        </div>
      </div>
    </div>`;
}

function programCard(e) {
  const next = e.reopened?.[0] ?? e.recordings?.[0] ?? e.steps.find((s) => s.is_required && s.state.key !== "done");
  // An ended program has no deadline left to chase (unless steps were reopened)
  const ended = ["completed", "archived"].includes(e.program.status) && !e.reopened && !e.recordings;
  const info = dueInfo(e.dueDate, e.pct === 100 || ended);
  return `
    <a class="card program-card" href="${mode.base}/${e.program_id}">
      <div class="program-card-top">
        <div>
          <div class="step-type">${esc(PROGRAM_TYPE[e.program.program_type])}</div>
          <h2>${esc(e.program.title)}</h2>
        </div>
        <div class="ring" style="--p:${e.pct}"><span>${e.pct}%</span></div>
      </div>
      <div class="program-card-meta">
        <span>${e.done} of ${e.total} steps done</span>
        ${duePill(info)}
        ${e.program.status === "on_hold" ? '<span class="pill warn">On Hold</span>' : ""}
        ${e.program.status === "scheduled" ? '<span class="pill prog">Starting Soon</span>' : ""}
        ${e.reopened ? '<span class="pill teal">Extra Time Given</span>' : ""}
        ${e.recordings && !e.reopened ? `<span class="pill teal">${icons.play} Recording To Watch</span>` : ""}
      </div>
      ${next ? `<div class="next-up">Next: <strong>${esc(next.title)}</strong> <span class="muted">· ${esc(next.state.label)}</span></div>`
        : e.total ? '<div class="next-up good">All Steps Complete 🎉</div>' : ""}
    </a>`;
}

// =====================================================================
// Program page
// =====================================================================
async function programPage(main, ctx, programId) {
  setHere("program", programId);
  main.innerHTML = '<div class="empty" style="margin-top:24px"><div>Loading…</div></div>';
  let e;
  try {
    [e] = await loadEnrollments(programId);
  } catch (err) {
    main.innerHTML = `<div class="empty" style="margin-top:24px"><div><strong>Couldn't Load This Program</strong>${esc(err.message)}</div></div>`;
    return;
  }
  if (!e) {
    main.innerHTML = `
      <header class="topbar"><div>${backLink("back-link")}<h1>Program Not Available</h1></div></header>
      <div class="empty"><div>You're not enrolled in this program, or it hasn't started yet.</div></div>`;
    return;
  }

  const reload = () => programPage(main, ctx, programId);
  const p = e.program;
  const info = dueInfo(e.dueDate, e.pct === 100);
  const needVideo = p.welcome_video_path && !e.welcome_completed_at;
  const needReading = p.required_reading && !e.reading_ack_at;
  const objectives = (p.objectives ?? "").split(/\r?\n/).map((l) => l.replace(/^[-•*\d.)\s]+/, "").trim()).filter(Boolean);
  const firstName = mode.name.split(" ")[0];
  const greeting = e.pct === 100 ? `Well Done, ${esc(firstName)} <span class="wave">🎉</span>`
    : e.pct > 0 ? `Welcome Back, ${esc(firstName)}` : `Welcome, ${esc(firstName)} <span class="wave">👋</span>`;
  const eyebrow = e.pct === 100 ? "Program Complete" : e.pct > 0 ? "Keep Going" : "Your Program Starts Here";
  const shortDate = (v) => new Date(`${v}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const nextStep = e.steps.find((s) => ["open", "redo"].includes(s.state.key)) ?? e.steps.find((s) => s.state.key !== "done");
  const nowIndex = e.steps.indexOf(nextStep);
  const doneCount = e.steps.filter((s) => s.state.key === "done").length;
  const letter = (p.welcome_message ?? "").split(/\n\s*\n|\r?\n/).map((l) => l.trim()).filter(Boolean);
  const points = (p.required_reading ?? "").split(/\r?\n/).map((l) => l.replace(/^[-•*\d.)\s]+/, "").trim()).filter(Boolean);
  const cta = needVideo ? "Watch The Welcome Video" : needReading ? "Read Before You Begin"
    : e.pct === 100 ? "Review Your Journey" : e.pct > 0 ? "Continue Your Journey" : "Start Your Journey";

  main.innerHTML = `<div data-root>
    ${backLink("back-link page-back reveal")}

    ${p.status === "draft" ? `<div class="notice warn" style="margin-top:10px"><span><b>This program is still a Draft</b>, so ${mode.learnerId ? esc(firstName) + " can't" : "learners can't"} see it yet. This preview shows what they'll see once you click <b>Schedule</b> or <b>Go Live</b>.</span></div>` : ""}
    ${p.status === "on_hold" ? `<div class="notice" style="margin-top:10px">This program is on hold. Steps are paused until the ${team()} resumes it.</div>` : ""}
    ${p.status === "scheduled" ? `<div class="notice info" style="margin-top:10px">This program starts ${p.start_date ? esc(fmtDate(p.start_date)) : "soon"}. Steps open once it begins.</div>` : ""}
    ${e.reopened ? `<div class="notice info" style="margin-top:10px">This program has ended, but you've been given extra time to finish ${e.reopened.length === 1 ? `<b>${esc(e.reopened[0].title)}</b>` : `${e.reopened.length} steps`} until <b>${esc(fmtDate(e.dueDate))}</b>. You've got this!</div>` : ""}
    ${e.recordings && !e.reopened ? `<div class="notice info" style="margin-top:10px">This program has ended, but you can still watch the recording of ${e.recordings.length === 1 ? `<b>${esc(e.recordings[0].title)}</b>` : `${e.recordings.length} live sessions`} and confirm it below. It will count toward your completion.</div>` : ""}

    <section class="hero reveal" style="--i:1">
      <div class="aurora"><span></span><span></span><span></span></div>
      <div class="hero-grid ${p.welcome_video_path ? "" : "single"}">
        <div>
          <div class="hero-top">
            <span class="eyebrow"><i></i> ${eyebrow}</span>
            <div class="ring anim big" style="--p:${e.pct}"><span>${e.pct}%</span></div>
          </div>
          <h1>${greeting}</h1>
          <div class="program-name">You're enrolled in <b>${esc(p.title)}</b></div>
          <div class="chips">
            ${p.start_date ? `<span class="chip">${icons.calendar} Starts ${esc(shortDate(p.start_date))}</span>` : ""}
            ${e.dueDate ? `<span class="chip ${info?.cls ?? ""}">${icons.flag} ${info?.cls ? esc(info.text) : `Due ${esc(shortDate(e.dueDate))}`}</span>` : ""}
            <span class="chip">${icons.route} ${e.steps.length} Step${e.steps.length === 1 ? "" : "s"} · ${esc(PROGRAM_TYPE[p.program_type])}</span>
          </div>
          <div class="hero-actions">
            <button class="btn light" data-cta>${esc(cta)} →</button>
            <button class="btn glass" data-message>${icons.messages} Message ${brand.team}</button>
          </div>
        </div>
        ${p.welcome_video_path ? `
          <div data-video-area>
            <div class="video-card">
              <video data-welcome playsinline controls controlslist="nodownload noplaybackrate" disablepictureinpicture preload="metadata"></video>
            </div>
            ${needVideo ? `
              <div class="video-meter"><i data-watch-bar></i></div>
              <div class="video-hint" data-watch-text>Watch the full video to unlock your learning journey.</div>`
              : '<div class="video-hint done">✓ Welcome video watched. Replay it any time.</div>'}
          </div>` : ""}
      </div>
      ${letter.length ? `
        <div class="letter">
          ${letter.map((l) => `<p>${esc(l)}</p>`).join("")}
          <div class="sign"><span class="mark">${icons.brand}</span> The ${team()}</div>
        </div>` : ""}
    </section>

    ${e.steps.length ? `
      <section class="card glance reveal" style="--i:2">
        <div class="card-head"><h2>Your Journey At A Glance</h2><span class="muted small">${doneCount} of ${e.steps.length} step${e.steps.length === 1 ? "" : "s"} done</span></div>
        <div class="track" style="--n:${e.steps.length}; --fill:${e.steps.length > 1 ? (Math.max(0, nowIndex === -1 ? e.steps.length - 1 : nowIndex) / (e.steps.length - 1)) * (100 - 100 / e.steps.length) : 0}%">
          <div class="fill"></div>
          ${e.steps.map((s, i) => `
            <button type="button" class="milestone ${s.state.key === "done" ? "done" : i === nowIndex ? "now" : ""}" data-goto="${s.id}">
              <span class="dot">${s.state.key === "done" ? icons.check : stepIcon(s.step_type)}</span>
              <span>${esc(s.title)}</span>
              <small>${s.state.key === "done" ? "Done" : i === nowIndex ? "You Are Here" : s.state.key === "locked" ? "Locked" : "Ready"}</small>
            </button>`).join("")}
        </div>
      </section>` : ""}

    ${p.overview || objectives.length ? `
      <section class="card reveal" style="--i:3; margin-top:16px">
        <div class="card-head"><h2>About This Program</h2></div>
        ${p.overview ? `<div class="prose-text">${esc(p.overview)}</div>` : ""}
        ${objectives.length ? `<h3 class="sub-title">What You'll Be Able To Do</h3><ul class="objectives">${objectives.map((o) => `<li>${esc(o)}</li>`).join("")}</ul>` : ""}
      </section>` : ""}

    ${p.required_reading ? `
      <section class="card begin reveal ${needReading && !needVideo ? "gate" : ""}" style="--i:4; margin-top:16px" data-begin>
        <div class="confetti" data-confetti></div>
        <div class="head">
          <div class="badge">${icons.review}</div>
          <div><h2>Before You Begin</h2><div class="muted small">A few things to know so your progress counts.</div></div>
        </div>
        ${points.length > 1 ? `<ol class="points">${points.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>` : `<div class="prose-text">${esc(p.required_reading)}</div>`}
        <div class="ack-row">
          ${e.reading_ack_at
            ? `<button class="btn ack done" disabled>${icons.check.replace("<svg", '<svg class="tick"')}<span>Read And Understood</span></button>`
            : `<button class="btn primary ack" data-ack ${needVideo ? "disabled" : ""}>${icons.check.replace("<svg", '<svg class="tick"')}<span>I Have Read And Understood This</span></button>`}
          <button class="link-remark" data-remark="reading">${icons.messages} Questions About This? Leave A Remark</button>
        </div>
        ${needVideo ? '<p class="muted small" style="margin:10px 0 0">Watch the welcome video first.</p>' : ""}
        <div class="remark flat" data-panel="reading"><div><div class="remark-box"></div></div></div>
      </section>` : ""}

    <section class="reveal" style="--i:5" data-journey>
      <h2 class="section-title" style="margin-top:22px">Learning Journey</h2>
      ${e.steps.length ? `<ol class="steps learner">${e.steps.map((s, i) => learnerStep(s, i, e)).join("")}</ol>`
        : `<div class="empty"><div>The ${team()} hasn't added any steps yet.</div></div>`}
    </section>
  </div>`;
  const root = main.querySelector("[data-root]");

  // Welcome video (no skipping ahead; progress is saved)
  const video = main.querySelector("[data-welcome]");
  if (video) setUpVideo(video, e, needVideo && !mode.preview, reload);

  const scrollTo = (el) => el?.scrollIntoView({ behavior: "smooth", block: "center" });
  main.querySelector("[data-cta]").addEventListener("click", () => {
    if (needVideo && video) { scrollTo(video); video.play().catch(() => {}); return; }
    if (needReading) return scrollTo(main.querySelector("[data-begin]"));
    scrollTo(nextStep ? main.querySelector(`[data-step-card="${nextStep.id}"]`) : main.querySelector("[data-journey]"));
  });
  main.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => scrollTo(main.querySelector(`[data-step-card="${b.dataset.goto}"]`))));
  main.querySelector("[data-message]").addEventListener("click", () => (mode.preview ? previewOnly() : newMessage(ctx.me, p.id)));

  main.querySelector("[data-ack]")?.addEventListener("click", async (ev) => {
    if (mode.preview) return previewOnly();
    const btn = ev.currentTarget;
    btn.disabled = true;
    const { error } = await sb.rpc("acknowledge_reading", { p_program: p.id });
    if (error) { toast(error.message, "err"); btn.disabled = false; return; }
    btn.classList.add("done");
    btn.classList.remove("primary");
    btn.querySelector("span").textContent = "Read And Understood";
    celebrate(main.querySelector("[data-confetti]"));
    toast("Thanks! Your learning journey is open.");
    setTimeout(reload, 1300);
  });

  // "Leave A Remark" on the reading and on every step → the Trainer Messages inbox
  root.addEventListener("click", async (ev) => {
    const open = ev.target.closest("[data-remark]");
    const cancel = ev.target.closest("[data-remark-cancel]");
    const send = ev.target.closest("[data-remark-send]");
    if (open) {
      const key = open.dataset.remark;
      const panel = main.querySelector(`[data-panel="${key}"]`);
      const about = key === "reading" ? "Before You Begin" : e.steps.find((s) => s.id === key)?.title ?? "";
      const box = panel.querySelector(".remark-box");
      if (!panel.classList.contains("open")) {
        box.innerHTML = `
          <p>Your remark about <b>${esc(about)}</b> goes straight to the ${team()}'s inbox. You'll see their reply in Messages.</p>
          <textarea class="input prose short" placeholder="Share a question, feedback or a problem…"></textarea>
          <div class="row"><button type="button" class="btn" data-remark-cancel>Cancel</button><button type="button" class="btn primary" data-remark-send="${esc(key)}">Send To ${brand.team}</button></div>`;
        setTimeout(() => box.querySelector("textarea")?.focus(), 300);
      }
      panel.classList.toggle("open");
    }
    if (cancel) cancel.closest(".remark").classList.remove("open");
    if (send) {
      if (mode.preview) return previewOnly();
      const box = send.closest(".remark-box");
      const text = box.querySelector("textarea").value.trim();
      if (!text) return toast("Write your remark first.", "err");
      const key = send.dataset.remarkSend;
      const about = key === "reading" ? "Before You Begin" : e.steps.find((s) => s.id === key)?.title ?? "";
      send.disabled = true;
      try {
        await sendRemark(ctx.me, p.id, about, text);
        box.innerHTML = `<div class="remark-sent">${icons.check} Sent to the ${team()}. You'll see their reply in Messages.</div>`;
        toast(`Remark sent to the ${team()}.`);
        setTimeout(() => box.closest(".remark")?.classList.remove("open"), 2600);
      } catch (err) {
        toast(err.message, "err");
        send.disabled = false;
      }
    }
  });

  main.querySelector(".steps")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-act]");
    if (!btn) return;
    const step = e.steps.find((s) => s.id === btn.dataset.step);
    if (mode.preview && !["view-file", "join", "open-doc", "watch-rec"].includes(btn.dataset.act)) return previewOnly();
    if (["join", "open-doc", "watch-rec"].includes(btn.dataset.act) && mode.preview) return;
    // Opening the recording unlocks "I've Watched It"
    if (btn.dataset.act === "watch-rec") {
      try { localStorage.setItem(recKey(step.id, Number(btn.dataset.part) || 0), new Date().toISOString()); } catch {}
      if (recordingLinks(step).length > 1) btn.classList.add("rec-seen");
      const done = btn.closest(".step").querySelector('[data-act="watched-rec"]');
      if (done && recordingLinks(step).every((_, i) => recOpened(step.id, i))) { done.disabled = false; done.removeAttribute("title"); }
    }
    if (btn.dataset.act === "watched-rec") confirmRecording(step, reload);
    if (btn.dataset.act === "survey-done") surveyDone(step, reload);
    if (btn.dataset.act === "upload") uploadFile(step, e, reload);
    if (btn.dataset.act === "delete-upload") deleteUpload(step, e, reload);
    if (btn.dataset.act === "view-file") viewFile(btn.dataset.path);
    if (btn.dataset.act === "join") sb.rpc("start_step", { p_step: step.id }).then(() => {});
    // Documents are extras: the learner confirms they've read them (not counted toward completion)
    if (btn.dataset.act === "doc-done") {
      btn.disabled = true;
      sb.rpc("complete_step", { p_step: step.id }).then(({ error }) => {
        if (error) { btn.disabled = false; return toast(error.message, "err"); }
        toast("Marked as reviewed. Thank you!");
        reload();
      });
    }
  });
}

// A remark becomes a conversation in the Trainer Messages inbox
async function sendRemark(me, programId, about, text) {
  const { data: thread, error } = await sb.from("message_threads")
    .insert({ learner_id: me.id, program_id: programId, subject: `Remark: ${about}`.slice(0, 120) })
    .select("id").single();
  if (error) throw error;
  const { error: msgErr } = await sb.from("thread_messages").insert({ thread_id: thread.id, body: text });
  if (msgErr) throw msgErr;
}

// "I've watched the recording": the live session then counts toward completion
function confirmRecording(step, reload) {
  openModal({
    title: "Confirm You've Watched It",
    intro: esc(step.title),
    body: `<label class="check"><input type="checkbox" name="ok"> ${recordingLinks(step).length > 1 ? `I watched ${partsWord(recordingLinks(step).length)} of the recording of this session from start to finish.` : "I watched the recording of this session from start to finish."}</label>`,
    submitLabel: "Confirm",
    onSubmit: async (f) => {
      if (!f.ok.checked) throw new Error("Tick the box to confirm.");
      const { error } = await sb.rpc("confirm_recording_watched", { p_step: step.id });
      if (error) throw new Error(/schema cache|does not exist|Could not find/i.test(error.message) ? "This isn't available just yet. Please try again later." : error.message);
      toast(`Thank you! “${step.title}” now counts toward your completion.`);
      reload();
    },
  });
}

// A small burst of colour when the learner confirms the reading
function celebrate(box) {
  if (!box || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const colors = ["#4fb3b8", "#2a7fc0", "#6db59e", "#e6a532"];
  box.innerHTML = Array.from({ length: 22 }, (_, i) => `<i style="left:${14 + Math.random() * 22}%;background:${colors[i % 4]};--x:${Math.round(Math.random() * 260 - 60)}px;--y:${Math.round(-60 - Math.random() * 120)}px;--r:${Math.round(Math.random() * 540)}deg;animation-delay:${(Math.random() * 0.15).toFixed(2)}s"></i>`).join("");
}

function learnerStep(s, i, e) {
  const st = s.state;
  const url = e.linkByStep[s.id];
  const p = e.progressByStep[s.id];
  const ups = e.uploadsByStep[s.id] ?? [];
  const info = e.program.status === "completed" && !s.extendedUntil ? null : dueInfo(s.due_at, st.key === "done");
  const open = st.key === "open" || st.key === "redo";
  const base = `${mode.base}/${e.program_id}`;

  let action = "";
  if (st.key === "done" && s.step_type === "assessment") action = `<a class="btn" href="${base}/assessment/${s.id}">View Results</a>`;
  if (st.key === "done" && s.step_type === "ilt_session" && s.recording_url) action = recButtons(s, p?.recording_confirmed_at ? "Watch Again" : "Watch Recording");
  if (open || (st.key === "done" && ["module", "resource"].includes(s.step_type))) {
    if (s.step_type === "module") {
      action = url ? `<a class="btn ${st.key === "done" ? "" : "primary"}" href="${base}/module/${s.id}">${st.key === "done" ? "Review Module" : p?.status === "in_progress" ? "Continue Module" : "Start Module"}</a>`
        : '<span class="muted">The module link isn\'t ready yet.</span>';
    }
  }
  if (open) {
    if (s.step_type === "ilt_session" && catchUp(s)) {
      const parts = recordingLinks(s).length;
      const opened = recordingLinks(s).every((_, i) => recOpened(s.id, i));
      action = `${recButtons(s, "Watch Recording", "primary")}
        <button class="btn" data-act="watched-rec" data-step="${s.id}" ${opened ? "" : `disabled title="${parts > 1 ? "Open every part first" : "Open the recording first"}"`}>${icons.check} I've Watched It</button>`;
    } else if (s.step_type === "ilt_session") {
      action = url ? `<a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener" data-act="join" data-step="${s.id}">Join On Teams</a>` : "";
    }
    if (s.step_type === "assessment") action = `<a class="btn primary" href="${base}/assessment/${s.id}">${p ? "Continue Assessment" : "Start Assessment"}</a>`;
    if (s.step_type === "survey" && e.formSteps.has(s.id)) action = `<a class="btn primary" href="${base}/survey/${s.id}">Start Survey</a>`;
    else if (s.step_type === "survey") {
      action = `${url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Open Survey</a>` : ""}
        <button class="btn primary" data-act="survey-done" data-step="${s.id}">I've Completed It</button>`;
    }
    if (s.step_type === "resource") action = url ? `<a class="btn ${st.key === "done" ? "" : "primary"}" href="${esc(url)}" target="_blank" rel="noopener" data-act="open-doc" data-step="${s.id}">${icons.resource} ${st.key === "done" ? "Open Again" : "Open Document"}</a>${st.key === "done" ? "" : `<button class="btn" data-act="doc-done" data-step="${s.id}">${icons.check} Mark As Reviewed</button>`}` : '<span class="muted">The link isn\'t ready yet.</span>';
    if (s.step_type === "upload") action = `<button class="btn primary" data-act="upload" data-step="${s.id}">${icons.upload} ${(s.max_files ?? 1) > 1 ? "Upload Files" : "Upload File"}</button>`;
  }

  const stateClass = { done: "good", review: "prog", redo: "crit", locked: "", open: "teal" }[st.key];
  const sessionLine = s.step_type === "ilt_session" && s.session_start
    ? `<div class="step-meta">Session: ${esc(fmtDateTime(s.session_start))}${s.session_end ? ` – ${esc(new Date(s.session_end).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }))}` : ""}</div>` : "";
  const score = p?.score != null && ["module", "assessment"].includes(s.step_type) ? `<span class="pill">Score ${Number(p.score)}%</span>` : "";
  const latest = ups[0];
  // Files sent together in one go share the same upload time
  const latestSet = latest ? ups.filter((u) => u.uploaded_at === latest.uploaded_at) : [];

  return `
    <li class="step-wrap" data-step-card="${s.id}">
    <div class="step ${st.key}">
      <div class="step-num"><span>${st.key === "done" ? "✓" : i + 1}</span></div>
      <div class="step-icon">${st.key === "locked" ? icons.lock : stepIcon(s.step_type)}</div>
      <div class="step-body">
        <div class="step-type">${esc(STEP_TYPE[s.step_type].short)}${s.is_required ? "" : " · Optional"}</div>
        <strong>${esc(s.title)}</strong>
        ${sessionLine}
        ${s.description && st.key !== "locked" ? `<div class="step-desc">${esc(s.description)}</div>` : ""}
        ${open && catchUp(s) ? `<div class="rec-note">${icons.play}<div><b>Catch Up On The Recording</b><span>Missed the session, or part of it? Watch the recording${recordingLinks(s).length > 1 ? ` (${partsWord(recordingLinks(s).length)})` : ""}, then click <em>I've Watched It</em>. The session will count toward your completion.</span></div></div>` : ""}
        <div class="step-flags">
          <span class="pill ${stateClass}">${esc(st.label)}</span>${score}${duePill(info)}${s.standard_minutes && st.key !== "done" ? `<span class="pill">About ${s.standard_minutes >= 60 ? `${Math.floor(s.standard_minutes / 60)}h${s.standard_minutes % 60 ? ` ${s.standard_minutes % 60}m` : ""}` : `${s.standard_minutes}m`}</span>` : ""}
          ${s.step_type === "ilt_session" && open && !catchUp(s) ? `<span class="muted small">Attendance is recorded by the ${team()}.</span>` : ""}
          ${st.key === "done" && p?.recording_confirmed_at ? `<span class="muted small">Completed by watching the recording.</span>` : ""}
          ${st.key === "done" && p?.override_by ? `<span class="muted small">Marked completed by the ${team()}.</span>` : ""}
        </div>
        ${latest ? `<div class="upload-line">
            ${latestSet.map((u) => `<button class="link-btn dark" data-act="view-file" data-path="${esc(u.file_path)}">${esc(u.file_name)}</button>`).join(" ")}
            <span class="muted">uploaded ${esc(fmtDate(latest.uploaded_at))}</span>
            ${latest.status === "pending" && st.key === "review" ? `<button class="link-btn del-upload" data-act="delete-upload" data-step="${s.id}">${icons.trash} Delete And Upload Again</button>` : ""}
            ${latest.status === "rejected" && latest.review_comment ? `<div class="notice">Trainer: ${esc(latest.review_comment)}</div>` : ""}
          </div>` : ""}
      </div>
      <div class="step-actions stacked">
        ${action}
        <button type="button" class="remark-btn" data-remark="${s.id}">${icons.messages} Leave A Remark</button>
      </div>
    </div>
    <div class="remark" data-panel="${s.id}"><div><div class="remark-box"></div></div></div>
    </li>`;
}

function setUpVideo(video, e, gated, reload) {
  let maxWatched = Number(e.welcome_watched_seconds) || 0;
  let lastSaved = maxWatched;
  let finished = !gated;
  const area = video.closest("[data-video-area]") ?? video.parentElement;
  const bar = area.querySelector("[data-watch-bar]");
  const text = area.querySelector("[data-watch-text]");

  sb.storage.from(VIDEO_BUCKET).createSignedUrl(e.program.welcome_video_path, 4 * 3600).then(({ data }) => {
    if (data?.signedUrl) video.src = data.signedUrl;
    else toast("The welcome video couldn't be loaded. Please refresh the page.", "err");
  });

  const showProgress = () => {
    if (!bar || !video.duration) return;
    const pct = Math.min(100, (maxWatched / video.duration) * 100);
    bar.style.width = `${pct}%`;
    text.textContent = `${Math.round(pct)}% watched`;
  };
  const save = async (force = false) => {
    if (mode.preview || finished || !video.duration) return;
    if (!force && maxWatched - lastSaved < 5) return;
    lastSaved = maxWatched;
    const { data: done } = await sb.rpc("record_video_progress", {
      p_program: e.program_id, p_seconds: maxWatched, p_duration: video.duration,
    });
    if (done) {
      finished = true;
      toast("Thanks for watching! The next part is open.");
      reload();
    }
  };

  video.addEventListener("loadedmetadata", () => {
    if (gated && maxWatched > 1 && maxWatched < video.duration - 1) video.currentTime = maxWatched;
    showProgress();
  });
  video.addEventListener("timeupdate", () => {
    if (!video.seeking && video.currentTime > maxWatched && video.currentTime - maxWatched < 3) maxWatched = video.currentTime;
    showProgress();
    save();
  });
  video.addEventListener("seeking", () => {
    if (gated && !finished && video.currentTime > maxWatched + 1) video.currentTime = maxWatched;
  });
  video.addEventListener("pause", () => save(true));
  video.addEventListener("ended", () => { maxWatched = video.duration; save(true); });
}

function surveyDone(step, reload) {
  openModal({
    title: "Completed The Survey?",
    intro: "Only confirm once you've submitted your answers in the survey.",
    body: "",
    submitLabel: "Yes, I've Submitted It",
    onSubmit: async () => {
      const { error } = await sb.rpc("complete_step", { p_step: step.id });
      if (error) throw error;
      toast("Survey marked as completed.");
      reload();
    },
  });
}

// Files still waiting for review can be deleted, then uploaded again
function deleteUpload(step, e, reload) {
  const set = (e.uploadsByStep[step.id] ?? []).filter((u) => u.status === "pending");
  openModal({
    title: `Delete ${set.length > 1 ? `${set.length} Files` : "Your File"}?`,
    intro: `${set.map((u) => `<b>${esc(u.file_name)}</b>`).join(", ")} will be deleted and won't be reviewed. You can then upload again.`,
    body: "",
    submitLabel: "Delete",
    danger: true,
    onSubmit: async () => {
      const { data: paths, error } = await sb.rpc("withdraw_upload", { p_step: step.id });
      if (error) throw error;
      if (paths?.length) await sb.storage.from(UPLOAD_BUCKET).remove(paths);
      toast("Deleted. You can upload again now.");
      reload();
    },
  });
}

function uploadFile(step, e, reload) {
  const max = step.max_files ?? 1;
  const many = max > 1;
  const pick = many ? `Choose Up To ${max} Files` : "Choose A File";
  const { form } = openModal({
    title: `Upload: ${step.title}`,
    intro: step.description ? esc(step.description)
      : `Upload ${many ? `up to ${max} files` : "your file"}: a PDF, or a screenshot or photo (PNG or JPG). The ${team()} will check ${many ? "them" : "it"} before ${many ? "they count" : "it counts"} toward your completion.`,
    body: `
      <label class="dropzone">
        ${icons.upload}
        <strong data-file-name>${pick}</strong>
        <span class="muted">PDF, PNG or JPG · up to ${MAX_FILE_MB} MB each${many ? ` · select several at once` : ""}</span>
        <input type="file" name="file" accept="${FILE_ACCEPT}" ${many ? "multiple" : ""} hidden>
      </label>`,
    submitLabel: "Upload",
    onSubmit: async (f) => {
      const files = [...f.file.files];
      if (!files.length) throw new Error("Choose a file first.");
      if (files.length > max) throw new Error(`You chose ${files.length} files. This step takes up to ${max}.`);
      for (const file of files) {
        if (!fileTypeOf(file)) throw new Error(`"${file.name}" isn't a PDF, PNG or JPG.`);
        if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`"${file.name}" is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${MAX_FILE_MB} MB.`);
      }

      // Returned (rejected) files are replaced, which frees their storage
      const rejected = (e.uploadsByStep[step.id] ?? []).filter((u) => u.status === "rejected").map((u) => u.file_path);
      if (rejected.length) await sb.storage.from(UPLOAD_BUCKET).remove(rejected);

      // Store every file first, then record them all in one go
      const stamp = Date.now();
      const rows = [];
      try {
        for (const [i, file] of files.entries()) {
          const type = fileTypeOf(file);
          const base = file.name.replace(/\.[^.]*$/, "").replace(/[^\w.-]+/g, "_") || "file";
          const path = `${e.id}/${step.id}/${stamp}-${i + 1}-${base}.${FILE_TYPES[type]}`;
          const { error: upErr } = await sb.storage.from(UPLOAD_BUCKET).upload(path, file, { contentType: type });
          if (upErr) throw new Error(`Upload failed for "${file.name}": ${upErr.message}`);
          rows.push({ enrollment_id: e.id, step_id: step.id, file_path: path, file_name: file.name, size_bytes: file.size });
        }
        const { error } = await sb.from("uploads").insert(rows);
        if (error) throw error;
      } catch (err) {
        if (rows.length) await sb.storage.from(UPLOAD_BUCKET).remove(rows.map((r) => r.file_path));
        throw err;
      }
      toast(`Uploaded${files.length > 1 ? ` ${files.length} files` : ""}. The ${team()} will review ${files.length > 1 ? "them" : "it"}.`);
      reload();
    },
  });
  form.file.addEventListener("change", () => {
    const files = [...form.file.files];
    form.querySelector("[data-file-name]").textContent =
      files.length > 1 ? `${files.length} Files: ${files.map((x) => x.name).join(", ")}` : files[0]?.name ?? pick;
  });
}

async function viewFile(path) {
  const { data, error } = await sb.storage.from(UPLOAD_BUCKET).createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return toast("That file is no longer available.", "err");
  window.open(data.signedUrl, "_blank", "noopener");
}

// =====================================================================
// Module player: the module runs inside RCM Academy Hub and reports completion
// =====================================================================
async function modulePlayer(main, ctx, programId, stepId) {
  setHere("module", programId, stepId);
  const back = `${mode.base}/${programId}`;
  const [{ data: step }, { data: link }, { data: enrollment }] = await Promise.all([
    sb.from("program_steps").select("*").eq("id", stepId).maybeSingle(),
    sb.from("step_links").select("url").eq("step_id", stepId).maybeSingle(),
    mode.learnerId
      ? sb.from("enrollments").select("id").eq("program_id", programId).eq("learner_id", mode.learnerId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (!step || step.step_type !== "module" || (!enrollment && !mode.preview)) { location.hash = back; return; }
  if (!link?.url) {
    main.innerHTML = `
      <header class="topbar"><div><a class="back-link" href="${back}">${icons.back} Back To Program</a><h1>${esc(step.title)}</h1></div></header>
      <div class="empty"><div><strong>This Module Isn't Open Yet</strong>Check its “opens” date on the program page.</div></div>`;
    return;
  }

  const { data: progress } = enrollment
    ? await sb.from("step_progress").select("status, score").eq("enrollment_id", enrollment.id).eq("step_id", stepId).maybeSingle()
    : { data: null };
  let done = progress?.status === "completed";

  main.innerHTML = `
    <header class="topbar compact">
      <div>
        <a class="back-link" href="${back}">${icons.back} Back To Program</a>
        <h1>${esc(step.title)}</h1>
      </div>
      <div class="top-actions">
        <span class="pill ${done ? "good" : "teal"}" data-module-status>${done ? "Completed" : "In progress"}</span>
        <button class="btn primary" data-fullscreen>${icons.expand} Full Screen</button>
      </div>
    </header>
    <p class="muted module-note">Your completion is recorded automatically when you finish the module. Keep this page open while you work through it.</p>
    <div class="module-frame" data-frame>
      <button class="btn sm module-exit" data-exit hidden>${icons.collapse} Exit Full Screen</button>
      <iframe title="${esc(step.title)}" allow="fullscreen; autoplay" referrerpolicy="strict-origin-when-cross-origin"></iframe>
    </div>`;

  if (!done && !mode.preview) sb.rpc("start_step", { p_step: stepId }).then(() => {});

  const frame = main.querySelector("iframe");
  // Modules from approved websites open through the platform's address, so their final screen can be seen
  const moduleUrl = viaWindow(link.url, await loadWindowHosts());
  const moduleOrigin = new URL(moduleUrl, location.href).origin;
  const statusPill = main.querySelector("[data-module-status]");

  const recordCompletion = async (rawScore) => {
    const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, rawScore)) : null;
    if (mode.preview) {
      toast(`The module was completed${score === null ? "" : ` with a score of ${score}%`}. In the learner view nothing is recorded.`);
      return;
    }
    const { error } = await sb.rpc("complete_step", { p_step: stepId, p_score: score });
    if (error) return toast(`Couldn't record your completion: ${error.message}`, "err");
    if (!done) toast("Module completed. Well done!");
    done = true;
    statusPill.className = "pill good";
    statusPill.textContent = "Completed";
  };

  // 1) Modules on the same website: watch for the final-screen words
  const stopWatching = watchForFinalScreen(frame, step.completion_text, recordCompletion);

  // 2) Modules that include module-bridge.js report completion themselves
  const onMessage = (ev) => {
    if (ev.source !== frame.contentWindow || ev.origin !== moduleOrigin || !ev.data?.type) return;
    if (ev.data.type === "lc:hello") ev.source.postMessage({ type: "lc:welcome", learner: mode.name }, ev.origin);
    if (ev.data.type === "lc:complete") recordCompletion(ev.data.score);
  };
  window.addEventListener("message", onMessage);

  // Stop listening when the learner leaves this page
  const stopFullScreen = setUpFullScreen(main);
  window.addEventListener("hashchange", () => {
    window.removeEventListener("message", onMessage);
    stopWatching();
    stopFullScreen();
  }, { once: true });
  frame.src = moduleUrl;
}

// Looks at what the learner can see in the module. When the final-screen words
// appear, reports completion with any score shown on that screen.
// Works when the module and RCM Academy Hub are on the same website (same GitHub account).
function watchForFinalScreen(frame, words, onFinish) {
  const target = (words ?? "").trim().toLowerCase();
  if (!target) return () => {};
  let observer = null;
  let timer = null;
  let pending = null;
  let finished = false;

  const visibleText = (doc) => doc.body?.innerText ?? "";
  const check = (doc) => {
    if (finished || !visibleText(doc).toLowerCase().includes(target)) return;
    finished = true;
    // Give the final screen a moment to show its score
    setTimeout(() => onFinish(findScore(visibleText(doc))), 800);
  };
  const attach = () => {
    let doc;
    try { doc = frame.contentDocument; } catch { doc = null; } // a different website: can't look inside
    observer?.disconnect();
    clearInterval(timer);
    if (!doc?.body) return;
    observer = new MutationObserver(() => {
      clearTimeout(pending);
      pending = setTimeout(() => check(doc), 400);
    });
    observer.observe(doc.body, { subtree: true, childList: true, characterData: true, attributes: true });
    timer = setInterval(() => check(doc), 2000); // catches screens shown purely by styling
    check(doc);
  };
  frame.addEventListener("load", attach);
  return () => {
    observer?.disconnect();
    clearInterval(timer);
    clearTimeout(pending);
    frame.removeEventListener("load", attach);
  };
}

// "Score: 85%", "Your score is 17/20", "17 out of 20" → 85
function findScore(text) {
  const pct = text.match(/score[^\d%]{0,40}(\d{1,3}(?:\.\d+)?)\s*%/i);
  if (pct) return Number(pct[1]);
  const frac = text.match(/score[^\d]{0,40}(\d+)\s*(?:\/|out of)\s*(\d+)/i) ?? text.match(/(\d+)\s*out of\s*(\d+)/i);
  if (frac && Number(frac[2]) > 0) return Math.round((Number(frac[1]) / Number(frac[2])) * 1000) / 10;
  return null;
}

// Full screen for the module: the browser's own full screen where it's allowed,
// otherwise the module fills the window (e.g. on iPhone)
function setUpFullScreen(main) {
  const wrap = main.querySelector("[data-frame]");
  const exitBtn = wrap.querySelector("[data-exit]");
  const request = wrap.requestFullscreen ?? wrap.webkitRequestFullscreen;
  const nativeOn = () => (document.fullscreenElement ?? document.webkitFullscreenElement) === wrap;

  const expand = (on) => {
    wrap.classList.toggle("expanded", on);
    document.body.classList.toggle("no-scroll", on);
    sync();
  };
  const sync = () => { exitBtn.hidden = !(nativeOn() || wrap.classList.contains("expanded")); };
  const onKey = (e) => { if (e.key === "Escape" && wrap.classList.contains("expanded")) expand(false); };

  main.querySelector("[data-fullscreen]").addEventListener("click", () => {
    // Some browsers (and embedded views) refuse full screen quietly; fill the window instead
    try { request?.call(wrap)?.catch?.(() => {}); } catch { /* not allowed here */ }
    setTimeout(() => { if (!nativeOn()) expand(true); }, 400);
  });
  exitBtn.addEventListener("click", () => {
    if (nativeOn()) (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
    else expand(false);
  });
  document.addEventListener("fullscreenchange", sync);
  document.addEventListener("webkitfullscreenchange", sync);
  document.addEventListener("keydown", onKey);

  return () => {
    if (nativeOn()) (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
    document.body.classList.remove("no-scroll");
    document.removeEventListener("fullscreenchange", sync);
    document.removeEventListener("webkitfullscreenchange", sync);
    document.removeEventListener("keydown", onKey);
  };
}

// =====================================================================
// Assessments and surveys (built in RCM Academy Hub)
// =====================================================================
async function loadForm(stepId) {
  const [{ data: step }, { data: sections }, { data: questions }] = await Promise.all([
    sb.from("program_steps").select("*").eq("id", stepId).maybeSingle(),
    sb.from("form_sections").select("*").eq("step_id", stepId).order("position"),
    sb.from("assessment_questions").select("*").eq("step_id", stepId).order("position"),
  ]);
  const sectionOrder = Object.fromEntries((sections ?? []).map((s) => [s.id, s.position]));
  const sorted = (questions ?? []).slice().sort((a, b) =>
    (sectionOrder[a.section_id] ?? -1) - (sectionOrder[b.section_id] ?? -1) || a.position - b.position);
  return { step, sections: sections ?? [], questions: sorted };
}

// A step reopened for this learner after the program ended also opens past its close date (update 35)
async function applyExtension(step, enrollment) {
  if (!step?.close_at || !enrollment) return;
  const { data } = await sb.from("step_extensions").select("until_date").eq("enrollment_id", enrollment.id).eq("step_id", step.id)
    .maybeSingle().then((r) => r, () => ({ data: null }));
  if (data?.until_date && data.until_date >= isoToday()) step.close_at = null;
}

async function myEnrollment(programId) {
  if (!mode.learnerId) return null;
  const { data } = await sb.from("enrollments").select("id").eq("program_id", programId).eq("learner_id", mode.learnerId).maybeSingle();
  return data;
}

const isBlank = (v) => v == null || v === "" || (Array.isArray(v) && !v.length);
const formHeader = (back, title, sub = "") => `
  <header class="topbar"><div>
    <a class="back-link" href="${back}">${icons.back} Back To Program</a>
    <h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ""}
  </div></header>`;

// One question, ready to answer. `order` lists the choices in the order to show (original numbers).
function questionField(q, n, { order = null, readonly = false } = {}) {
  const name = `q-${q.id}`;
  const dis = readonly ? "disabled" : "";
  const choices = (Array.isArray(order) ? order : q.options.map((_, i) => i));
  let body = "";
  if (q.qtype === "single" || q.qtype === "truefalse") {
    body = choices.map((i) => `<label class="choice"><input type="radio" name="${name}" value="${i}" ${dis}> <span>${esc(q.options[i])}</span></label>`).join("");
  } else if (q.qtype === "multi") {
    body = `<p class="muted small" style="margin:0">Select all that apply.</p>${choices.map((i) => `<label class="choice"><input type="checkbox" name="${name}" value="${i}" ${dis}> <span>${esc(q.options[i])}</span></label>`).join("")}`;
  } else if (q.qtype === "matching") {
    body = matchingBody(q, order && !Array.isArray(order) ? order : null);
  } else if (q.qtype === "crossword") {
    body = crosswordBody(q);
  } else if (q.qtype === "short" || q.qtype === "text") {
    body = `<input class="input" name="${name}" autocomplete="off" placeholder="Your answer" ${dis}>`;
  } else if (q.qtype === "paragraph") {
    body = `<textarea class="input prose" name="${name}" placeholder="Your answer" ${dis}></textarea>`;
  } else if (q.qtype === "rating") {
    body = `<div class="rate">${[5, 4, 3, 2, 1].map((v) => `<input type="radio" id="${name}-${v}" name="${name}" value="${v}" ${dis}><label for="${name}-${v}" title="${v} star${v === 1 ? "" : "s"}">${icons.star}</label>`).join("")}</div>`;
  } else if (q.qtype === "likert") {
    body = `<div class="scale">${LIKERT.map((l, i) => `<label class="scale-opt"><input type="radio" name="${name}" value="${i}" ${dis}><span>${l}</span></label>`).join("")}</div>`;
  } else if (q.qtype === "nps") {
    body = `<div class="scale nps-scale">${Array.from({ length: 11 }, (_, v) => `<label class="scale-opt"><input type="radio" name="${name}" value="${v}" ${dis}><span>${v}</span></label>`).join("")}</div>
      <div class="scale-ends muted small"><span>Not at all likely</span><span>Extremely likely</span></div>`;
  }
  return `
    <div class="card question" role="group" aria-labelledby="qt-${q.id}" data-qid="${q.id}">
      <div class="q-title" id="qt-${q.id}"><span class="q-no">${n}</span> <span>${esc(q.question)}${q.required ? ' <span class="req" title="Required">*</span>' : ""}</span>
        ${q.points != null && q.points !== 0 && ["single", "multi", "truefalse", "short", "matching", "crossword"].includes(q.qtype) ? `<span class="q-pts">${Number(q.points)} pt${Number(q.points) === 1 ? "" : "s"}</span>` : ""}</div>
      ${q.description ? `<p class="muted small q-hint">${esc(q.description)}</p>` : ""}
      ${imageHtml(q.image_path, `Image for question ${n}`)}
      ${body}
      <div class="q-error" hidden>This question is required.</div>
    </div>`;
}

function readAnswers(form, questions) {
  const out = {};
  for (const q of questions) {
    const name = `q-${q.id}`;
    if (q.qtype === "matching" || q.qtype === "crossword") {
      const v = q.qtype === "matching" ? readMatching(form, q) : readCrossword(form, q);
      if (v) out[q.id] = v;
    } else if (q.qtype === "multi") {
      const vals = [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((x) => Number(x.value)).sort((a, b) => a - b);
      if (vals.length) out[q.id] = vals;
    } else if (["short", "text", "paragraph"].includes(q.qtype)) {
      const v = form.querySelector(`[name="${name}"]`)?.value.trim();
      if (v) out[q.id] = v;
    } else {
      const v = form.querySelector(`input[name="${name}"]:checked`);
      if (v) out[q.id] = Number(v.value);
    }
  }
  return out;
}

function fillAnswers(form, questions, saved) {
  for (const q of questions) {
    const v = saved?.[q.id];
    if (isBlank(v)) continue;
    const name = `q-${q.id}`;
    if (q.qtype === "matching") fillMatching(form, q, v);
    else if (q.qtype === "crossword") fillCrossword(form, q, v);
    else if (q.qtype === "multi") v.forEach((x) => { const el = form.querySelector(`input[name="${name}"][value="${x}"]`); if (el) el.checked = true; });
    else if (["short", "text", "paragraph"].includes(q.qtype)) { const el = form.querySelector(`[name="${name}"]`); if (el) el.value = v; }
    else { const el = form.querySelector(`input[name="${name}"][value="${v}"]`); if (el) el.checked = true; }
  }
}

// Marks unanswered required questions; returns how many
function flagMissing(form, questions, answers) {
  let missing = 0;
  for (const q of questions) {
    const box = form.querySelector(`[data-qid="${q.id}"]`);
    const bad = q.required && isBlank(answers[q.id]);
    box?.classList.toggle("missing", bad);
    box?.querySelector(".q-error")?.toggleAttribute("hidden", !bad);
    if (bad) missing += 1;
  }
  if (missing) form.querySelector(".question.missing")?.scrollIntoView({ behavior: "smooth", block: "center" });
  return missing;
}

function sectionsHtml(questions, sections, render) {
  const byId = Object.fromEntries(sections.map((s) => [s.id, s]));
  let current;
  return questions.map((q, i) => {
    let head = "";
    if (q.section_id !== current) {
      current = q.section_id;
      const sec = byId[q.section_id];
      if (sec && (sec.title || sec.description)) {
        head = `<div class="form-section"><h2>${esc(sec.title ?? "")}</h2>${sec.description ? `<p class="muted">${esc(sec.description)}</p>` : ""}</div>`;
      }
    }
    return head + render(q, i + 1);
  }).join("");
}

// Preview: draw questions the way the database does for a learner (a random set per section when asked)
function previewDraw(questions, sections) {
  const ask = Object.fromEntries(sections.map((s) => [s.id, s.ask_count]));
  const groups = new Map();
  for (const q of questions) { if (!groups.has(q.section_id)) groups.set(q.section_id, []); groups.get(q.section_id).push(q); }
  const keep = new Set();
  for (const [sid, list] of groups) {
    const n = ask[sid] ?? list.length;
    list.slice().sort(() => Math.random() - 0.5).slice(0, n).forEach((q) => keep.add(q.id));
  }
  return questions.filter((q) => keep.has(q.id));
}

// Learners see the answers once they're released (or straight after submitting, if set that way)
// and they've passed or used all their attempts
const answersOpen = (step) => step.answers_release === "after_submit" || !!step.answers_released_at;

async function showReview(step) {
  const { data, error } = await sb.rpc("assessment_review", { p_step: step.id });
  if (error) { toast(error.message, "err"); return; }
  const items = reviewItems({ questions: data.questions, sections: data.sections, answers: data.attempt.answers, results: data.attempt.results, keys: data.keys });
  openReview({ title: step.title, attempt: data.attempt, items, name: mode.name, email: mode.email });
}

// ---------------------------------------------------------------------
// Assessment
// ---------------------------------------------------------------------
async function assessmentPage(main, ctx, programId, stepId) {
  setHere("assessment", programId, stepId);
  const back = `${mode.base}/${programId}`;
  main.innerHTML = '<div class="empty" style="margin-top:24px"><div>Loading…</div></div>';
  const [{ step, sections, questions }, enrollment] = await Promise.all([loadForm(stepId), myEnrollment(programId)]);
  await applyExtension(step, enrollment);
  if (!step || step.step_type !== "assessment" || (!enrollment && !mode.preview)) { location.hash = back; return; }

  const [{ data: attempts }, { data: prog }] = enrollment
    ? await Promise.all([
      sb.from("assessment_attempts").select("*").eq("enrollment_id", enrollment.id).eq("step_id", stepId).order("started_at"),
      sb.from("step_progress").select("extra_attempts").eq("enrollment_id", enrollment.id).eq("step_id", stepId).maybeSingle(),
    ])
    : [{ data: [] }, { data: null }];
  const allowed = step.max_attempts ? step.max_attempts + (prog?.extra_attempts ?? 0) : null;
  const finished = (attempts ?? []).filter((a) => a.status !== "in_progress" && a.percent != null);
  const open = (attempts ?? []).find((a) => a.status === "in_progress" && (!a.deadline_at || new Date(a.deadline_at).getTime() + 120000 > Date.now()));
  const used = (attempts ?? []).filter((a) => a.status !== "manual").length;
  const best = finished.length ? Math.max(...finished.map((a) => Number(a.percent))) : null;
  const passed = finished.some((a) => a.passed);
  const left = allowed ? Math.max(0, allowed - used) : null;
  const now = Date.now();
  const notOpen = step.unlock_at && new Date(step.unlock_at).getTime() > now;
  const closed = step.close_at && new Date(step.close_at).getTime() < now;
  // How many questions each learner gets (Total Items / question pools)
  let count, points;
  if (mode.preview) {
    const drawn = previewDraw(questions, sections);
    count = drawn.length;
    const pooled = sections.some((s) => s.ask_count != null);
    points = pooled ? null : questions.reduce((a, q) => a + Number(q.points || 0), 0);
  } else {
    const { data: outline } = await sb.rpc("assessment_outline", { p_step: stepId });
    count = outline?.questions ?? questions.length;
    points = outline?.points ?? null;
  }
  const canReview = !mode.preview && answersOpen(step) && finished.some((a) => a.status !== "manual") && (passed || left === 0);

  let status;
  if (passed) status = `<div class="result good"><h2>You Passed 🎉</h2><p>Your best score: <b>${best}%</b></p></div>`;
  else if (notOpen) status = `<div class="notice info">This assessment opens ${esc(fmtDateTime(step.unlock_at))}.</div>`;
  else if (closed) status = `<div class="notice">This assessment closed on ${esc(fmtDateTime(step.close_at))}.${best != null ? ` Your best score: <b>${best}%</b>.` : ""}</div>`;
  else if (left === 0 && !open) status = `<div class="notice">You've used all your attempts.${best != null ? ` Your best score: <b>${best}%</b>.` : ""} Contact the ${team()} if you need help.</div>`;
  else if (!count) status = '<div class="notice info">This assessment isn\'t ready yet. Please check back later.</div>';

  main.innerHTML = `
    ${formHeader(back, step.title)}
    <section class="card quiz-intro">
      ${step.description ? `<div class="prose-text">${esc(step.description)}</div>` : ""}
      <div class="chips light">
        <span class="chip">${icons.assessment} ${count} Question${count === 1 ? "" : "s"}${points != null ? ` · ${Number(points)} Point${Number(points) === 1 ? "" : "s"}` : ""}</span>
        <span class="chip">${icons.clock} ${step.time_limit_minutes ? `${step.time_limit_minutes} Minute Time Limit` : "No Time Limit"}</span>
        ${step.passing_score != null ? `<span class="chip">${icons.flag} Pass Mark ${Number(step.passing_score)}%</span>` : ""}
        <span class="chip">${icons.route} ${allowed ? `${left} Of ${allowed} Attempt${allowed === 1 ? "" : "s"} Left` : "Unlimited Attempts"}</span>
        ${step.close_at ? `<span class="chip">${icons.calendar} Closes ${esc(fmtDateTime(step.close_at))}</span>` : ""}
        ${step.secure_mode ? `<span class="chip">${icons.flag} Secure Test</span>` : ""}
      </div>
      ${step.secure_mode && !status ? `<div class="notice info" style="margin:12px 0"><b>Secure Test:</b> stay on the test until you submit. Leaving it ${MAX_EXITS} times submits your answers automatically.</div>` : ""}
      ${status ?? `
        ${step.time_limit_minutes ? `<p class="muted">The timer starts when you click ${open ? "Continue" : "Start"}. Your answers are submitted automatically when time runs out.</p>` : ""}
        <button class="btn primary" data-start>${mode.preview ? "Try It (Preview)" : open ? "Continue Assessment →" : "Start Assessment →"}</button>`}
    </section>
    ${canReview ? '<div style="margin-top:12px"><button class="btn" data-review>Review Answers</button></div>' : ""}
    ${finished.length ? `
      <h2 class="section-title" style="margin-top:20px">Your Attempts</h2>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>#</th><th>Submitted</th><th>Score</th><th>Result</th></tr></thead>
        <tbody>${finished.map((a, i) => `<tr><td>${i + 1}</td><td>${esc(fmtDateTime(a.submitted_at))}</td><td><b>${Number(a.percent)}%</b></td>
          <td><span class="pill ${a.passed ? "good" : ""}">${a.status === "expired" ? "Time Ran Out" : a.passed ? "Passed" : "Not Passed"}</span></td></tr>`).join("")}</tbody>
      </table></div>` : ""}`;

  const begin = async (btn) => {
    if (mode.preview) {
      return takeQuiz(main, step, sections, previewDraw(questions, sections), { attempt_id: null, deadline_at: null, order: null }, back);
    }
    btn.disabled = true;
    const { data, error } = await sb.rpc("start_assessment", { p_step: stepId });
    if (error) { btn.disabled = false; throw new Error(error.message); }
    takeQuiz(main, step, sections, data.questions ?? questions, data, back);
  };
  main.querySelector("[data-review]")?.addEventListener("click", () => showReview(step));
  main.querySelector("[data-start]")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    if (!step.secure_mode) return begin(btn).catch((err) => toast(err.message, "err"));
    openModal({
      title: "Secure Test",
      intro: "Please read before you start.",
      body: secureRulesHtml(),
      submitLabel: open ? "Continue Test" : "Start Test",
      onSubmit: async () => {
        enterFullScreen();          // straight from the click, as browsers require
        await begin(btn);
      },
    });
  });
}

function takeQuiz(main, step, sections, questions, attempt, back) {
  setHere("test", step.program_id, step.id);
  const byId = Object.fromEntries(questions.map((q) => [q.id, q]));
  const ordered = (attempt.order?.questions ?? questions.map((q) => q.id)).map((id) => byId[id]).filter(Boolean);
  const optionOrder = attempt.order?.options ?? {};
  const storeKey = attempt.attempt_id ? `lc-answers-${attempt.attempt_id}` : null;
  const deadline = attempt.deadline_at ? new Date(attempt.deadline_at).getTime() : null;

  main.innerHTML = `
    ${formHeader(back, step.title, mode.preview ? "Learner view: you can try the questions, but nothing is submitted." : "")}
    <div class="quiz-bar">
      <span data-answered>0 of ${ordered.length} answered</span>
      ${deadline ? `<span class="timer" data-timer>${icons.clock} <b>--:--</b> left</span>` : step.time_limit_minutes && mode.preview ? `<span class="timer">${icons.clock} <b>${step.time_limit_minutes}:00</b> (starts for learners)</span>` : ""}
    </div>
    <form class="stack assessment" novalidate>
      ${sectionsHtml(ordered, sections, (q, n) => questionField(q, n, { order: optionOrder[q.id] ?? null }))}
      <div class="form-error" hidden></div>
      <div class="form-actions">
        ${mode.preview ? '<span class="muted" style="margin-right:auto">Learner view: answers can\'t be submitted here.</span><button class="btn primary" type="submit" disabled>Submit Answers</button>'
          : '<button class="btn primary" type="submit">Submit Answers</button>'}
      </div>
    </form>`;

  const form = main.querySelector("form");
  const answeredEl = main.querySelector("[data-answered]");
  const count = () => {
    const a = readAnswers(form, ordered);
    answeredEl.textContent = `${Object.keys(a).length} of ${ordered.length} answered`;
    if (storeKey) try { localStorage.setItem(storeKey, JSON.stringify(a)); } catch { /* private window */ }
  };
  showImages(form);
  wireMatching(form);
  wireCrossword(form, ordered);
  if (storeKey) try { fillAnswers(form, ordered, JSON.parse(localStorage.getItem(storeKey) ?? "{}")); } catch { /* nothing saved */ }
  form.addEventListener("input", count);
  form.addEventListener("change", count);
  count();

  let timer = null;
  let sending = false;
  let stopSecure = () => {};
  const stop = () => { clearInterval(timer); stopSecure(); };
  window.addEventListener("hashchange", stop, { once: true });

  const submit = async (auto) => {
    if (sending || mode.preview) return;
    const answers = readAnswers(form, ordered);
    if (!auto && flagMissing(form, ordered, answers)) {
      form.querySelector(".form-error").textContent = "Please answer the questions marked in red.";
      form.querySelector(".form-error").hidden = false;
      return;
    }
    sending = true;
    stop();
    const { data, error } = await sb.rpc("submit_assessment", { p_attempt: attempt.attempt_id, p_answers: answers, p_auto: !!auto });
    sending = false;
    if (error) { toast(error.message, "err"); return; }
    if (storeKey) try { localStorage.removeItem(storeKey); } catch { /* ignore */ }
    stopSecure();
    showQuizResult(main, step, ordered, answers, data, back);
  };

  if (step.secure_mode) {
    stopSecure = startSecureTest({
      attemptId: attempt.attempt_id, name: mode.name, email: mode.email, resumed: !!attempt.resumed,
      onAutoSubmit: () => { toast(`You left the test ${MAX_EXITS} times, so your answers were submitted.`, "err"); submit(true); },
    });
  }

  if (deadline) {
    const el = main.querySelector("[data-timer]");
    let warned5 = false;
    let warned1 = false;
    const tick = () => {
      const left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
      el.querySelector("b").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
      el.classList.toggle("warn", left <= 300);
      el.classList.toggle("crit", left <= 60);
      if (left <= 300 && left > 60 && !warned5) { warned5 = true; toast("5 minutes left."); }
      if (left <= 60 && !warned1) { warned1 = true; toast("1 minute left. Your answers will be submitted automatically."); }
      if (left === 0) { toast("Time's up. Submitting your answers…"); submit(true); }
    };
    tick();
    timer = setInterval(tick, 1000);
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const answers = readAnswers(form, ordered);
    if (flagMissing(form, ordered, answers)) {
      form.querySelector(".form-error").textContent = "Please answer the questions marked in red.";
      form.querySelector(".form-error").hidden = false;
      return;
    }
    const blank = ordered.length - Object.keys(answers).length;
    openModal({
      title: "Submit Your Answers?",
      intro: blank ? `You left ${blank} optional question${blank === 1 ? "" : "s"} blank. You can't change your answers after submitting.` : "You can't change your answers after submitting.",
      body: "",
      submitLabel: "Submit",
      onSubmit: () => submit(false),
    });
  });
}

function showQuizResult(main, step, ordered, answers, data, back) {
  setHere("assessment", step.program_id, step.id);
  const again = `${back}/assessment/${step.id}`;
  if (data.expired) {
    main.innerHTML = `${formHeader(back, step.title)}
      <div class="card result warn"><h2>Time Ran Out</h2><p>Your answers weren't submitted in time, so this attempt scored 0%.</p>
        <div class="row-actions"><a class="btn" href="${back}">Back To Program</a><a class="btn primary" href="${again}">See Your Attempts</a></div></div>`;
    assessmentPageAgain(main, again);
    return;
  }
  // Score only. The answers open in Review Answers once they're available.
  main.innerHTML = `${formHeader(back, step.title)}
    <div class="card result ${data.passed ? "good" : "warn"}">
      <h2>${data.passed ? "You Passed! 🎉" : "Not Quite There Yet"}</h2>
      <div class="score-big"><b>${Number(data.percent)}%</b><span class="muted">${Number(data.score)} of ${Number(data.max_score)} points</span></div>
      ${data.passed ? "" : step.passing_score != null ? `<p class="muted">You need ${Number(step.passing_score)}% to pass. Review the material and try again if you have attempts left.</p>` : ""}
      <div class="row-actions">
        <a class="btn ${data.passed ? "primary" : ""}" href="${back}">Back To Program</a>
        ${data.review ? '<button type="button" class="btn" data-review>Review Answers</button>' : ""}
        ${data.passed ? "" : `<a class="btn primary" href="${again}">Try Again</a>`}
      </div>
    </div>`;
  main.querySelector("[data-review]")?.addEventListener("click", () => showReview(step));
  assessmentPageAgain(main, again);
}

// After a result, the "Try Again" link points at the page already open; reload it on click
function assessmentPageAgain(main, href) {
  main.querySelectorAll(`a[href="${href}"]`).forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); window.dispatchEvent(new HashChangeEvent("hashchange")); }));
}

// ---------------------------------------------------------------------
// Survey
// ---------------------------------------------------------------------
async function surveyPage(main, ctx, programId, stepId) {
  setHere("survey", programId, stepId);
  const back = `${mode.base}/${programId}`;
  main.innerHTML = '<div class="empty" style="margin-top:24px"><div>Loading…</div></div>';
  const [{ step, sections, questions }, enrollment] = await Promise.all([loadForm(stepId), myEnrollment(programId)]);
  await applyExtension(step, enrollment);
  if (!step || step.step_type !== "survey" || (!enrollment && !mode.preview)) { location.hash = back; return; }
  const { data: progress } = enrollment
    ? await sb.from("step_progress").select("status").eq("enrollment_id", enrollment.id).eq("step_id", stepId).maybeSingle()
    : { data: null };
  const now = Date.now();
  const thanks = (msg) => `${formHeader(back, step.title)}
    <div class="card thanks"><div class="thanks-icon">${icons.check}</div><h2>${esc(msg)}</h2>
      <p class="muted">Your answers have been sent to the ${team()}.</p><a class="btn primary" href="${back}">Back To Program</a></div>`;

  if (progress?.status === "completed") { main.innerHTML = thanks("You've Answered This Survey. Thank You!"); return; }
  let blocked = "";
  if (step.unlock_at && new Date(step.unlock_at).getTime() > now) blocked = `This survey opens ${esc(fmtDateTime(step.unlock_at))}.`;
  else if (step.close_at && new Date(step.close_at).getTime() < now) blocked = `This survey closed on ${esc(fmtDateTime(step.close_at))}.`;
  else if (!questions.length) blocked = "This survey isn't ready yet. Please check back later.";
  if (blocked) { main.innerHTML = `${formHeader(back, step.title)}<div class="notice info">${blocked}</div>`; return; }

  const identity = {
    choose: `<div class="card identity" role="group" aria-labelledby="share-title">
        <div class="identity-title" id="share-title">Share Your Name? <span class="req">*</span></div>
        <label class="id-opt"><input type="radio" name="share" value="yes"><span><b>Share My Name</b><span class="muted small">The ${team()} sees your name with your answers.</span></span></label>
        <label class="id-opt"><input type="radio" name="share" value="no"><span><b>Stay Anonymous</b><span class="muted small">The ${team()} sees your answers without your name.</span></span></label>
        <div class="q-error" hidden>Please choose one.</div>
      </div>`,
    anonymous: '<div class="notice info">This survey is anonymous. Your name isn\'t shared with your answers.</div>',
    named: `<div class="notice info">Your name is shared with the ${team()} along with your answers.</div>`,
  }[step.identity_mode ?? "choose"];

  main.innerHTML = `
    ${formHeader(back, step.title, mode.preview ? "Learner view: you can try the questions, but nothing is submitted." : "")}
    <form class="stack assessment survey" novalidate>
      ${step.description ? `<div class="card prose-text">${esc(step.description)}</div>` : ""}
      ${sectionsHtml(questions, sections, (q, n) => questionField(q, n))}
      ${identity}
      <div class="form-error" hidden></div>
      <div class="form-actions">
        ${mode.preview ? '<span class="muted" style="margin-right:auto">Learner view: answers can\'t be submitted here.</span><button class="btn primary" type="submit" disabled>Submit</button>'
          : '<button class="btn primary" type="submit">Submit</button>'}
      </div>
    </form>`;

  const form = main.querySelector("form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (mode.preview) return;
    const answers = readAnswers(form, questions);
    let missing = flagMissing(form, questions, answers);
    const share = form.querySelector('input[name="share"]:checked')?.value;
    const idBox = form.querySelector(".identity");
    if (idBox) {
      idBox.classList.toggle("missing", !share);
      idBox.querySelector(".q-error").hidden = !!share;
      if (!share) { missing += 1; if (missing === 1) idBox.scrollIntoView({ behavior: "smooth", block: "center" }); }
    }
    const errorBox = form.querySelector(".form-error");
    if (missing) { errorBox.textContent = "Please answer the questions marked in red."; errorBox.hidden = false; return; }
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    const { error } = await sb.rpc("submit_survey", { p_step: stepId, p_answers: answers, p_share_name: share === "yes" });
    if (error) { btn.disabled = false; errorBox.textContent = error.message; errorBox.hidden = false; return; }
    main.innerHTML = thanks(step.thank_you || "Thank You For Your Feedback!");
    toast("Survey submitted.");
  });
}
