// Program Export: everything about one program in one styled Excel workbook.
// Summary, learners, step progress, live session attendance (with the raw Teams report),
// assessment attempts and every answer, survey responses, uploads, messages and the setup.
import { sb } from "./supabase.js";
import { brand, LIBS, loadScript, downloadBlob, safeName, PROGRAM_TYPE, PROGRAM_STATUS, STEP_TYPE, QTYPE, LIKERT } from "./ui.js";
import { plainText } from "./rich-text.js";

// ---------------------------------------------------------------------
// Look: navy headings, a teal accent, soft banding, no gridlines
// ---------------------------------------------------------------------
const FONT = "Calibri";
const C = {
  navy: "FF12304D", teal: "FF2B8A80", ink: "FF16324A", ink2: "FF48607A", muted: "FF5B6F82",
  line: "FFDFE7EE", band: "FFF7FAFC", tile: "FFF3F7FA", head2: "FFE8EFF5", white: "FFFFFFFF",
};
const TONE = {
  good: ["FFE7F3E8", "FF2F6E31"], teal: ["FFE3F2F1", "FF1F6B64"], warn: ["FFFBF0DD", "FF8A5A12"],
  crit: ["FFFBE9E9", "FF9B2C2C"], none: ["FFF1F4F7", "FF5B6F82"], prog: ["FFE6F0F9", "FF1D6299"],
};
const fill = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const font = (o = {}) => ({ name: FONT, size: 10, color: { argb: C.ink }, ...o });
const thin = (argb = C.line) => ({ style: "thin", color: { argb } });
const FMT = { date: "d mmm yyyy", datetime: "d mmm yyyy h:mm AM/PM", pct: "0%", int: "0", num: "0.0", min: "0" };

// Excel shows dates as written; shift so it shows local time, not UTC
const xd = (v) => {
  if (!v) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`) : new Date(v);
  return Number.isNaN(d.getTime()) ? null : new Date(d.getTime() - d.getTimezoneOffset() * 60000);
};
const ratio = (a, b) => (b ? a / b : null);
const sheetName = (s, used) => {
  let n = String(s).replace(/[\\/?*[\]:]/g, "-").slice(0, 31).trim();
  for (let i = 2; used.has(n.toLowerCase()); i++) n = `${String(s).slice(0, 27).trim()} (${i})`;
  used.add(n.toLowerCase());
  return n;
};

// A data sheet: title, a short note, then a filterable table with a frozen header
function dataSheet(wb, used, name, { title, note, cols, rows, tab = C.navy, tone = {}, empty = "Nothing recorded yet." }) {
  const ws = wb.addWorksheet(sheetName(name, used), {
    properties: { tabColor: { argb: tab } },
    views: [{ state: "frozen", ySplit: 4, xSplit: cols[0]?.freeze ? 1 : 0, showGridLines: false }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 } },
  });
  ws.columns = cols.map((c) => ({ key: c.key, width: c.w ?? 16 }));
  ws.getCell(1, 1).value = title;
  ws.getCell(1, 1).font = font({ size: 15, bold: true, color: { argb: C.navy } });
  ws.getRow(1).height = 24;
  ws.getCell(2, 1).value = note ?? "";
  ws.getCell(2, 1).font = font({ size: 9.5, color: { argb: C.muted } });
  ws.getRow(3).height = 6;
  const head = ws.getRow(4);
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.h;
    cell.font = font({ bold: true, color: { argb: C.white } });
    cell.fill = fill(C.navy);
    cell.alignment = { vertical: "middle", horizontal: c.align ?? (["pct", "int", "num", "min"].includes(c.f) ? "center" : "left"), wrapText: true, indent: c.align === "center" ? 0 : 1 };
    cell.border = { bottom: thin(C.navy) };
  });
  head.height = 30;
  if (!rows.length) {
    ws.getCell(5, 1).value = empty;
    ws.getCell(5, 1).font = font({ color: { argb: C.muted }, italic: true });
    return ws;
  }
  rows.forEach((r, ri) => {
    const row = ws.getRow(5 + ri);
    cols.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      let v = typeof c.v === "function" ? c.v(r) : r[c.key];
      if (c.f === "date" || c.f === "datetime") v = xd(v);
      cell.value = v ?? null;
      cell.font = font(c.bold ? { bold: true } : {});
      if (FMT[c.f]) cell.numFmt = FMT[c.f];
      cell.alignment = { vertical: "top", horizontal: c.align ?? (["pct", "int", "num", "min"].includes(c.f) ? "center" : "left"), wrapText: !!c.wrap, indent: ["pct", "int", "num", "min"].includes(c.f) || c.align === "center" ? 0 : 1 };
      cell.border = { bottom: thin() };
      if (ri % 2) cell.fill = fill(C.band);
      const t = (tone[c.key] ?? (c.tone ? c.tone : null));
      const which = typeof t === "function" ? t(v, r) : null;
      if (which && TONE[which]) {
        cell.fill = fill(TONE[which][0]);
        cell.font = font({ bold: true, color: { argb: TONE[which][1] } });
        cell.alignment = { ...cell.alignment, horizontal: "center", indent: 0 };
      }
    });
  });
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: cols.length } };
  return ws;
}

// ---------------------------------------------------------------------
// Labels and answers
// ---------------------------------------------------------------------
const STEP_STATUS_TONE = {
  Completed: "good", Reviewed: "good", "Watched Recording": "teal", Present: "good", "Marked Present": "good",
  "In Progress": "prog", Submitted: "prog", "Waiting For Review": "prog", Upcoming: "none",
  Partial: "warn", Returned: "crit", Absent: "crit", "Not Started": "none", Removed: "none", "Did Not Complete": "crit",
  "Dropped Out": "none", Passed: "good", "Not Passed": "crit", Correct: "good", "Partly Correct": "warn",
  Incorrect: "crit", "No Answer": "none", Yes: "good", No: "none", Approved: "good",
};
const toneOf = (v) => STEP_STATUS_TONE[v] ?? null;
const opts = (q) => (q.qtype === "truefalse" && !(q.options ?? []).length ? ["True", "False"] : q.options ?? []);
const blank = (v) => v == null || v === "" || (Array.isArray(v) && !v.length);
function answerText(q, v) {
  if (blank(v)) return "";
  switch (q.qtype) {
    case "single": case "truefalse": return String(opts(q)[v] ?? v);
    case "multi": return [].concat(v).map((i) => opts(q)[i] ?? i).join("; ");
    case "matching": return (q.options ?? []).map((t, i) => `${t} → ${v[i] == null ? "–" : q.match_choices?.[v[i]] ?? v[i]}`).join("\n");
    case "crossword": return [].concat(v).map((w, i) => `${i + 1}. ${w || "–"}`).join("\n");
    case "likert": return LIKERT[v] ?? String(v);
    case "rating": case "nps": return Number(v);
    default: return typeof v === "object" ? JSON.stringify(v) : String(v);
  }
}
function correctText(q, key) {
  if (blank(key)) return "";
  switch (q.qtype) {
    case "single": case "truefalse": case "multi": return [].concat(key).map((i) => opts(q)[i] ?? i).join("; ");
    case "short": return [].concat(key).join(" / ");
    case "matching": return (q.options ?? []).map((t, i) => `${t} → ${q.match_choices?.[key[i]] ?? ""}`).join("\n");
    case "crossword": return [].concat(key).map((w, i) => `${i + 1}. ${w}`).join("\n");
    default: return "";
  }
}

// ---------------------------------------------------------------------
// Load everything for the program
// ---------------------------------------------------------------------
async function loadAll(program) {
  const pid = program.id;
  const quiet = (p) => Promise.resolve(p).then((r) => (r.error ? { data: [] } : r), () => ({ data: [] }));
  const [{ data: enrolled, error }, { data: steps, error: sErr }, { data: owner }] = await Promise.all([
    sb.from("enrollments").select("*, learner:profiles(full_name, email, department, designation, market, manager)").eq("program_id", pid),
    sb.from("program_steps").select("*, step_links(url)").eq("program_id", pid).order("position"),
    program.owner_id ? sb.from("profiles").select("full_name").eq("id", program.owner_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (error || sErr) throw error || sErr;
  const ids = enrolled.map((e) => e.id);
  const liveIds = steps.filter((s) => s.step_type === "ilt_session").map((s) => s.id);
  const formIds = steps.filter((s) => ["assessment", "survey"].includes(s.step_type)).map((s) => s.id);
  const none = Promise.resolve({ data: [] });
  const [progress, exclusions, attempts, uploads, teams, delivery, reasons, questions, responses, threads] = await Promise.all([
    ids.length ? quiet(sb.from("step_progress").select("*").in("enrollment_id", ids)) : none,
    ids.length ? quiet(sb.from("enrollment_exclusions").select("enrollment_id, step_id").in("enrollment_id", ids)) : none,
    ids.length ? quiet(sb.from("assessment_attempts").select("*").in("enrollment_id", ids).order("started_at")) : none,
    ids.length ? quiet(sb.from("uploads").select("*, reviewer:profiles!uploads_reviewed_by_fkey(full_name)").in("enrollment_id", ids).order("uploaded_at")) : none,
    liveIds.length ? quiet(sb.from("session_attendance").select("*").in("step_id", liveIds)) : none,
    liveIds.length ? quiet(sb.from("session_delivery").select("*").in("step_id", liveIds)) : none,
    liveIds.length ? quiet(sb.from("session_partial_reasons").select("*").in("step_id", liveIds)) : none,
    formIds.length ? quiet(sb.from("assessment_questions").select("*, assessment_answer_keys(correct)").in("step_id", formIds).order("position")) : none,
    formIds.length ? quiet(sb.from("survey_responses").select("*").in("step_id", formIds).order("submitted_at")) : none,
    quiet(sb.from("message_threads").select("subject, status, created_at, learner:profiles(full_name), thread_messages(body, created_at, author:profiles(full_name))").eq("program_id", pid)),
  ]);
  return {
    program, owner: owner?.full_name ?? "", enrolled, steps,
    progress: progress.data ?? [], exclusions: exclusions.data ?? [], attempts: attempts.data ?? [], uploads: uploads.data ?? [],
    teams: teams.data ?? [], delivery: delivery.data ?? [], reasons: reasons.data ?? [], questions: questions.data ?? [],
    responses: responses.data ?? [], threads: threads.data ?? [],
  };
}

// ---------------------------------------------------------------------
// Work out statuses once, used by every sheet
// ---------------------------------------------------------------------
function analyse(d) {
  const { program, enrolled, steps } = d;
  const ended = ["completed", "archived"].includes(program.status);
  const now = Date.now();
  const removed = new Set(d.exclusions.map((x) => `${x.enrollment_id}|${x.step_id}`));
  const prog = Object.fromEntries(d.progress.map((p) => [`${p.enrollment_id}|${p.step_id}`, p]));
  const deliveryBy = Object.fromEntries(d.delivery.map((x) => [x.step_id, x]));
  const teamsBy = {};
  for (const t of d.teams) if (t.email) { const k = `${t.step_id}|${t.email.toLowerCase()}`; if (!teamsBy[k] || Number(t.minutes) > Number(teamsBy[k].minutes)) teamsBy[k] = t; }
  const reasonBy = Object.fromEntries(d.reasons.map((r) => [`${r.step_id}|${r.email}`, r]));
  const lastUpload = {};
  for (const u of d.uploads) lastUpload[`${u.enrollment_id}|${u.step_id}`] = u;

  const sessionLen = (s) => {
    const dl = deliveryBy[s.id];
    if (dl) return Number(dl.basis_minutes ?? dl.scheduled_minutes) || null;
    return s.session_start && s.session_end ? Math.round((new Date(s.session_end) - new Date(s.session_start)) / 60000) : null;
  };
  const sessionOver = (s) => !!s.session_start && new Date(s.session_end ?? s.session_start).getTime() < now;
  const liveRecord = (e, s) => teamsBy[`${s.id}|${String(e.learner?.email ?? "").toLowerCase()}`] ?? null;
  // One learner at one live session
  const attendance = (e, s) => {
    const p = prog[`${e.id}|${s.id}`];
    const t = liveRecord(e, s);
    const len = sessionLen(s);
    const share = t && len ? Number(t.minutes) / len : null;
    let status;
    if (p?.status === "completed" && p.recording_confirmed_at) status = "Watched Recording";
    else if (p?.status === "completed") status = t ? "Present" : "Marked Present";
    else if (!sessionOver(s) && !deliveryBy[s.id]) status = "Upcoming";
    else if (share != null && share >= 0.25) status = "Partial";
    else status = "Absent";
    const reason = status === "Partial" ? reasonBy[`${s.id}|${String(e.learner?.email ?? "").toLowerCase()}`] : null;
    return { status, t, len, share, reason, p };
  };
  const stepStatus = (e, s) => {
    if (removed.has(`${e.id}|${s.id}`)) return "Removed";
    const p = prog[`${e.id}|${s.id}`];
    if (s.step_type === "ilt_session") return attendance(e, s).status;
    if (p?.status === "completed") return s.step_type === "resource" ? "Reviewed" : "Completed";
    const u = lastUpload[`${e.id}|${s.id}`];
    if (s.step_type === "upload" && u?.status === "pending") return "Waiting For Review";
    if (s.step_type === "upload" && u?.status === "rejected") return "Returned";
    if (p?.status === "submitted") return "Submitted";
    if (p?.status === "in_progress") return "In Progress";
    return "Not Started";
  };
  const learners = enrolled.map((e) => {
    const mine = steps.filter((s) => !removed.has(`${e.id}|${s.id}`));
    const req = mine.filter((s) => s.is_required && s.step_type !== "resource");
    const done = req.filter((s) => prog[`${e.id}|${s.id}`]?.status === "completed");
    const any = mine.some((s) => prog[`${e.id}|${s.id}`]);
    const status = e.dropped_at ? "Dropped Out"
      : req.length && done.length === req.length ? "Completed"
      : ended ? "Did Not Complete" : any ? "In Progress" : "Not Started";
    const finishedOn = status === "Completed" ? done.map((s) => prog[`${e.id}|${s.id}`]?.completed_at).filter(Boolean).sort().at(-1) : null;
    return { e, name: e.learner?.full_name ?? "", email: e.learner?.email ?? "", mine, req: req.length, done: done.length, pct: ratio(done.length, req.length) ?? 0, status, finishedOn };
  }).sort((a, b) => (a.status === "Dropped Out") - (b.status === "Dropped Out") || a.name.localeCompare(b.name));
  const active = learners.filter((l) => l.status !== "Dropped Out");
  return { ended, removed, prog, deliveryBy, sessionLen, sessionOver, attendance, stepStatus, learners, active };
}

// ---------------------------------------------------------------------
// Summary sheet: the program at a glance
// ---------------------------------------------------------------------
function summarySheet(wb, used, d, a, sheetsIndex) {
  const { program, steps } = d;
  const ws = wb.addWorksheet(sheetName("Summary", used), {
    properties: { tabColor: { argb: C.teal } },
    views: [{ showGridLines: false }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  ws.columns = [{ width: 2.5 }, { width: 36 }, ...Array.from({ length: 7 }, () => ({ width: 16 })), { width: 2.5 }];
  let r = 2;
  const put = (row, col, v, f = {}, extra = {}) => { const c = ws.getCell(row, col); c.value = v; c.font = font(f); Object.assign(c, extra); return c; };
  put(r, 2, `${brand.platform.toUpperCase()}  ·  PROGRAM REPORT`, { size: 9, bold: true, color: { argb: C.teal } });
  r += 1;
  put(r, 2, program.title, { size: 22, bold: true, color: { argb: C.navy } });
  ws.getRow(r).height = 32;
  r += 1;
  const dates = [program.start_date, program.due_date].map((x) => (x ? new Date(`${x}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "–")).join(" – ");
  put(r, 2, [PROGRAM_TYPE[program.program_type], program.client, PROGRAM_STATUS[program.status]?.label, dates].filter(Boolean).join("   ·   "), { size: 10.5, color: { argb: C.ink2 } });
  r += 1;
  put(r, 2, `${d.owner ? `Program owner: ${d.owner}   ·   ` : ""}Exported ${new Date().toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}`, { size: 9, color: { argb: C.muted } });
  r += 1;
  for (let c = 2; c <= 9; c++) ws.getCell(r, c).border = { bottom: { style: "medium", color: { argb: C.navy } } };
  ws.getRow(r).height = 8;
  r += 2;

  // Headline figures
  const live = steps.filter((s) => s.step_type === "ilt_session");
  let seats = 0, present = 0, rec = 0;
  for (const s of live) for (const l of a.active) {
    if (a.removed.has(`${l.e.id}|${s.id}`)) continue;
    const st = a.attendance(l.e, s).status;
    if (st === "Upcoming") continue;
    seats += 1;
    if (st === "Present" || st === "Marked Present") present += 1;
    if (st === "Watched Recording") rec += 1;
  }
  const quizzes = steps.filter((s) => s.step_type === "assessment");
  const best = [];
  for (const s of quizzes) for (const l of a.active) {
    const mine = d.attempts.filter((x) => x.step_id === s.id && x.enrollment_id === l.e.id && x.percent != null && x.status !== "in_progress");
    if (mine.length) best.push(mine.reduce((m, x) => (Number(x.percent) > Number(m.percent) ? x : m)));
  }
  const surveys = steps.filter((s) => s.step_type === "survey");
  const surveyResp = d.responses.filter((x) => surveys.some((s) => s.id === x.step_id)).length;
  const completed = a.active.filter((l) => l.status === "Completed").length;
  const dropped = a.learners.length - a.active.length;
  const tiles = [
    ["LEARNERS", a.active.length, dropped ? `${dropped} dropped out` : "enrolled", FMT.int],
    ["COMPLETED", completed, `${Math.round((ratio(completed, a.active.length) ?? 0) * 100)}% of learners`, FMT.int],
    ["AVERAGE PROGRESS", ratio(a.active.reduce((x, l) => x + l.pct, 0), a.active.length) ?? 0, "of required steps", FMT.pct],
    ["ATTENDANCE RATE", seats ? present / seats : null, seats ? `${present} of ${seats} seats${rec ? ` · ${rec} by recording` : ""}` : "no sessions yet", FMT.pct],
    ["AVERAGE SCORE", best.length ? best.reduce((x, b) => x + Number(b.percent), 0) / best.length / 100 : null, best.length ? "best attempt" : "no attempts yet", FMT.pct],
    ["PASS RATE", best.length ? best.filter((b) => b.passed).length / best.length : null, best.length ? `${best.filter((b) => b.passed).length} of ${best.length} passed` : "–", FMT.pct],
    ["SURVEY RESPONSES", surveyResp, surveys.length ? `${surveys.length} survey${surveys.length === 1 ? "" : "s"}` : "no surveys", FMT.int],
  ];
  const k1 = put(r, 2, "AT A GLANCE", { size: 9, bold: true, color: { argb: C.teal } });
  k1.alignment = { vertical: "middle" };
  const k2 = put(r + 1, 2, "Key figures for the learners still enrolled.", { size: 9, color: { argb: C.muted } });
  k2.alignment = { wrapText: true, vertical: "top" };
  tiles.forEach(([label, value, sub, fmt], i) => {
    const col = 3 + i;
    const c1 = put(r, col, label, { size: 8, bold: true, color: { argb: C.muted } });
    const c2 = put(r + 1, col, value ?? "–", { size: 20, bold: true, color: { argb: C.navy } });
    if (value != null) c2.numFmt = fmt;
    const c3 = put(r + 2, col, sub, { size: 8.5, color: { argb: C.muted } });
    for (const c of [c1, c2, c3]) { c.fill = fill(C.tile); c.alignment = { horizontal: "left", vertical: "middle", indent: 1, wrapText: true }; }
    c1.border = { top: { style: "medium", color: { argb: i === 0 ? C.navy : C.teal } } };
  });
  ws.getRow(r).height = 20; ws.getRow(r + 1).height = 30; ws.getRow(r + 2).height = 26;
  r += 5;

  // Small tables
  const section = (title, cols, rows, emptyText) => {
    put(r, 2, title, { size: 12, bold: true, color: { argb: C.navy } });
    for (let c = 2; c <= 1 + Math.max(cols.length, 2); c++) ws.getCell(r, c).border = { bottom: { style: "thin", color: { argb: C.teal } } };
    ws.getRow(r).height = 20;
    r += 1;
    cols.forEach((c, i) => {
      const cell = put(r, 2 + i, c.h, { size: 9, bold: true, color: { argb: C.navy } });
      cell.fill = fill(C.head2);
      cell.alignment = { horizontal: i === 0 ? "left" : "center", vertical: "middle", wrapText: true, indent: i === 0 ? 1 : 0 };
    });
    ws.getRow(r).height = 22;
    r += 1;
    if (!rows.length) { put(r, 2, emptyText, { italic: true, color: { argb: C.muted } }); r += 2; return; }
    rows.forEach((row, ri) => {
      cols.forEach((c, i) => {
        const v = row[i];
        const cell = put(r, 2 + i, v ?? "–", i === 0 ? { bold: false } : {});
        if (c.f && v != null) cell.numFmt = c.f;
        cell.alignment = { horizontal: i === 0 ? "left" : "center", vertical: "middle", wrapText: i === 0, indent: i === 0 ? 1 : 0 };
        cell.border = { bottom: thin() };
        if (ri % 2) cell.fill = fill(C.band);
      });
      r += 1;
    });
    r += 1;
  };

  section("Learning Journey", [{ h: "Step" }, { h: "Type" }, { h: "Required" }, { h: "Assigned", f: FMT.int }, { h: "Completed", f: FMT.int }, { h: "Completion", f: FMT.pct }],
    steps.map((s) => {
      const who = a.active.filter((l) => !a.removed.has(`${l.e.id}|${s.id}`));
      const doneN = who.filter((l) => a.prog[`${l.e.id}|${s.id}`]?.status === "completed").length;
      return [`${s.position}. ${s.title}`, STEP_TYPE[s.step_type]?.short ?? s.step_type, s.step_type === "resource" ? "Extra" : s.is_required ? "Yes" : "Optional", who.length, doneN, ratio(doneN, who.length)];
    }), "No steps yet.");

  section("Live Sessions", [{ h: "Session" }, { h: "Length (Min)", f: FMT.int }, { h: "Present", f: FMT.int }, { h: "Watched Recording", f: FMT.int }, { h: "Partial", f: FMT.int }, { h: "Absent", f: FMT.int }, { h: "Attendance", f: FMT.pct }],
    live.filter((s) => a.sessionOver(s) || a.deliveryBy[s.id]).map((s) => {
      const st = a.active.filter((l) => !a.removed.has(`${l.e.id}|${s.id}`)).map((l) => a.attendance(l.e, s).status);
      const n = (k) => st.filter((x) => k.includes(x)).length;
      return [`${s.title}${s.session_start ? `\n${new Date(s.session_start).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}` : ""}`,
        a.sessionLen(s), n(["Present", "Marked Present"]), n(["Watched Recording"]), n(["Partial"]), n(["Absent"]), ratio(n(["Present", "Marked Present"]), st.length)];
    }), "No live sessions have taken place yet.");

  section("Assessments", [{ h: "Assessment" }, { h: "Pass Mark", f: FMT.pct }, { h: "Took It", f: FMT.int }, { h: "Average Best Score", f: FMT.pct }, { h: "Passed", f: FMT.int }, { h: "Pass Rate", f: FMT.pct }, { h: "Attempts", f: FMT.int }],
    quizzes.map((s) => {
      const b = best.filter((x) => x.step_id === s.id);
      return [s.title, s.passing_score != null ? Number(s.passing_score) / 100 : null, b.length, b.length ? b.reduce((x, y) => x + Number(y.percent), 0) / b.length / 100 : null,
        b.filter((x) => x.passed).length, ratio(b.filter((x) => x.passed).length, b.length), d.attempts.filter((x) => x.step_id === s.id && x.status !== "in_progress").length];
    }), "No assessments in this program.");

  section("Surveys", [{ h: "Survey" }, { h: "Responses", f: FMT.int }, { h: "Response Rate", f: FMT.pct }, { h: "Shared Their Name", f: FMT.int }, { h: "Anonymous", f: FMT.int }],
    surveys.map((s) => {
      const list = d.responses.filter((x) => x.step_id === s.id);
      const who = a.active.filter((l) => !a.removed.has(`${l.e.id}|${s.id}`)).length;
      return [s.title, list.length, ratio(list.length, who), list.filter((x) => x.respondent_id).length, list.filter((x) => !x.respondent_id).length];
    }), "No surveys in this program.");

  // What's in the file
  put(r, 2, "In This File", { size: 12, bold: true, color: { argb: C.navy } });
  for (let c = 2; c <= 7; c++) ws.getCell(r, c).border = { bottom: { style: "thin", color: { argb: C.teal } } };
  r += 1;
  for (const [n, what] of sheetsIndex) {
    const c1 = put(r, 2, n, { bold: true, color: { argb: C.navy } });
    c1.alignment = { indent: 1, vertical: "top" };
    const c2 = put(r, 3, what, { color: { argb: C.ink2 } });
    ws.mergeCells(r, 3, r, 9);
    c2.alignment = { wrapText: true, vertical: "top" };
    r += 1;
  }
  return ws;
}

// ---------------------------------------------------------------------
// Build and download the workbook
// ---------------------------------------------------------------------
export async function exportProgramWorkbook(program) {
  const [d] = await Promise.all([loadAll(program), loadScript(LIBS.exceljs)]);
  const a = analyse(d);
  const { steps } = d;
  const ExcelJS = window.ExcelJS;
  const wb = new ExcelJS.Workbook();
  wb.creator = brand.platform;
  wb.created = new Date();
  wb.title = `${program.title} – Program Report`;
  const used = new Set();
  const stepById = Object.fromEntries(steps.map((s) => [s.id, s]));
  const byEnrollment = Object.fromEntries(a.learners.map((l) => [l.e.id, l]));
  const nameOf = Object.fromEntries(d.enrolled.map((e) => [e.learner_id, e.learner]));
  const statusTone = (v) => toneOf(v);
  const surveys = steps.filter((s) => s.step_type === "survey" && d.questions.some((q) => q.step_id === s.id));
  const index = [
    ["Learners", "One row per learner: details, status, progress and key dates."],
    ["Step Progress", "Every learner against every step, at a glance."],
    ["Step Details", "One row per learner and step: status, score and dates."],
    ["Attendance", "Each learner at each live session: Teams minutes, share of the session, status and partial reasons."],
    ["Teams Report", "The raw Teams attendance reports, everyone who joined (including trainers and guests)."],
    ["Assessment Attempts", "Every attempt: times, minutes taken, score and result."],
    ["Assessment Answers", "Every answer in every submitted attempt, with the correct answer and points."],
    ...surveys.map((s) => [`Survey: ${s.title}`, "Every response, one row each. Anonymous responses show no name."]),
    ["Uploads", "Certificates and workbooks: file, status and review."],
    ["Messages", "Learner conversations with the team for this program."],
    ["Learning Journey", "How each step is set up: dates, links, pass marks and instructions."],
  ];
  summarySheet(wb, used, d, a, index);

  // Learners
  dataSheet(wb, used, "Learners", {
    title: "Learners", note: `${a.active.length} learner${a.active.length === 1 ? "" : "s"}${a.learners.length > a.active.length ? `, plus ${a.learners.length - a.active.length} who dropped out (listed last)` : ""}. Progress counts required steps assigned to each learner.`,
    cols: [
      { h: "Learner", key: "name", w: 26, bold: true, freeze: true }, { h: "Email", key: "email", w: 30 },
      { h: "Department", v: (l) => l.e.learner?.department, w: 18 }, { h: "Designation", v: (l) => l.e.learner?.designation, w: 18 },
      { h: "Market", v: (l) => l.e.learner?.market, w: 13 }, { h: "Reporting Manager", v: (l) => l.e.learner?.manager, w: 20 },
      { h: "Status", key: "status", w: 16, tone: statusTone }, { h: "Progress", key: "pct", w: 10, f: "pct" },
      { h: "Steps Done", key: "done", w: 9, f: "int" }, { h: "Steps Required", key: "req", w: 10, f: "int" },
      { h: "Due Date", v: (l) => l.e.due_date_override ?? program.due_date, w: 13, f: "date" },
      { h: "Enrolled On", v: (l) => l.e.enrolled_at, w: 13, f: "date" }, { h: "Completed On", key: "finishedOn", w: 13, f: "date" },
      { h: "Welcome Video Watched", v: (l) => l.e.welcome_completed_at, w: 14, f: "date" }, { h: "Reading Confirmed", v: (l) => l.e.reading_ack_at, w: 13, f: "date" },
      { h: "Dropped Out On", v: (l) => l.e.dropped_at, w: 13, f: "date" }, { h: "Drop-Out Reason", v: (l) => [l.e.drop_reason, l.e.drop_details].filter(Boolean).join(": "), w: 28, wrap: true },
    ],
    rows: a.learners,
  });

  // Step Progress matrix
  dataSheet(wb, used, "Step Progress", {
    title: "Step Progress", note: "Each learner's status on every step. Removed = the step was taken off that learner's journey.",
    cols: [
      { h: "Learner", key: "name", w: 26, bold: true, freeze: true }, { h: "Status", key: "status", w: 16, tone: statusTone }, { h: "Progress", key: "pct", w: 10, f: "pct" },
      ...steps.map((s) => ({ h: `${s.position}. ${s.title}`, w: 17, v: (l) => (l.status === "Dropped Out" && !a.prog[`${l.e.id}|${s.id}`] ? "–" : a.stepStatus(l.e, s)), tone: statusTone })),
    ],
    rows: a.learners,
  }).getRow(4).height = 46;

  // Step Details (long)
  const details = [];
  for (const l of a.learners) for (const s of steps) {
    const p = a.prog[`${l.e.id}|${s.id}`];
    const st = a.stepStatus(l.e, s);
    if (st === "Removed" && !p) continue;
    details.push({ l, s, p, st });
  }
  dataSheet(wb, used, "Step Details", {
    title: "Step Details", note: "One row per learner and step.",
    cols: [
      { h: "Learner", v: (x) => x.l.name, w: 24, bold: true, freeze: true }, { h: "Email", v: (x) => x.l.email, w: 28 },
      { h: "#", v: (x) => x.s.position, w: 5, f: "int" }, { h: "Step", v: (x) => x.s.title, w: 32, wrap: true },
      { h: "Type", v: (x) => STEP_TYPE[x.s.step_type]?.short, w: 13 }, { h: "Required", v: (x) => (x.s.step_type === "resource" ? "Extra" : x.s.is_required ? "Yes" : "Optional"), w: 10, align: "center" },
      { h: "Status", v: (x) => x.st, w: 17, tone: statusTone }, { h: "Score", v: (x) => (x.p?.score != null ? Number(x.p.score) / 100 : null), w: 9, f: "pct" },
      { h: "Started", v: (x) => x.p?.started_at, w: 18, f: "datetime" }, { h: "Completed", v: (x) => x.p?.completed_at, w: 18, f: "datetime" },
      { h: "Note", v: (x) => (x.p?.recording_confirmed_at ? "Completed by watching the recording" : x.p?.override_by ? `Marked by the team${x.p.override_reason ? `: ${x.p.override_reason}` : ""}` : ""), w: 34, wrap: true },
    ],
    rows: details,
  });

  // Attendance
  const live = steps.filter((s) => s.step_type === "ilt_session");
  const att = [];
  for (const s of live) for (const l of a.active) {
    if (a.removed.has(`${l.e.id}|${s.id}`)) continue;
    const x = a.attendance(l.e, s);
    if (x.status === "Upcoming") continue;
    att.push({ s, l, ...x });
  }
  dataSheet(wb, used, "Attendance", {
    title: "Live Session Attendance",
    note: "Present = stayed 75% or more, or marked by the team. Partial = 25–74%. Absent = didn't join or under 25%. Watched Recording = caught up and confirmed.",
    cols: [
      { h: "Session", v: (x) => x.s.title, w: 30, bold: true, wrap: true, freeze: true }, { h: "Session Date", v: (x) => x.s.session_start, w: 18, f: "datetime" },
      { h: "Learner", v: (x) => x.l.name, w: 24 }, { h: "Email", v: (x) => x.l.email, w: 28 },
      { h: "Status", v: (x) => x.status, w: 18, tone: statusTone }, { h: "Minutes In Session", v: (x) => (x.t ? Number(x.t.minutes) : null), w: 11, f: "min" },
      { h: "Session Length (Min)", v: (x) => x.len, w: 11, f: "min" }, { h: "Share Of Session", v: (x) => x.share, w: 10, f: "pct" },
      { h: "First Joined", v: (x) => x.t?.first_join, w: 18, f: "datetime" }, { h: "Last Left", v: (x) => x.t?.last_leave, w: 18, f: "datetime" },
      { h: "Partial Reason", v: (x) => x.reason?.reason ?? (x.status === "Partial" ? "No Reason Yet" : ""), w: 18 }, { h: "Reason Note", v: (x) => x.reason?.note, w: 26, wrap: true },
      { h: "Recording Confirmed", v: (x) => x.p?.recording_confirmed_at, w: 18, f: "datetime" },
    ],
    rows: att,
  });

  // Teams Report (raw)
  const enrolledEmails = new Set(d.enrolled.map((e) => String(e.learner?.email ?? "").toLowerCase()));
  dataSheet(wb, used, "Teams Report", {
    title: "Teams Attendance Reports (Raw)", note: "Exactly as imported from Microsoft Teams, for every live session.",
    cols: [
      { h: "Session", v: (t) => stepById[t.step_id]?.title, w: 30, bold: true, wrap: true, freeze: true }, { h: "Name", key: "full_name", w: 24 }, { h: "Email", key: "email", w: 28 },
      { h: "Role", key: "role", w: 12 }, { h: "First Joined", key: "first_join", w: 18, f: "datetime" }, { h: "Last Left", key: "last_leave", w: 18, f: "datetime" },
      { h: "Minutes", v: (t) => Number(t.minutes), w: 9, f: "min" }, { h: "Counted As Attended", v: (t) => (t.attended ? "Yes" : "No"), w: 11, tone: statusTone },
      { h: "Minutes Needed", v: (t) => (t.required_minutes != null ? Number(t.required_minutes) : null), w: 10, f: "min" },
      { h: "Enrolled Learner", v: (t) => (enrolledEmails.has(String(t.email ?? "").toLowerCase()) ? "Yes" : "No"), w: 10, align: "center" },
      { h: "Imported On", key: "imported_at", w: 18, f: "datetime" },
    ],
    rows: [...d.teams].sort((x, y) => (stepById[x.step_id]?.position ?? 0) - (stepById[y.step_id]?.position ?? 0) || String(x.full_name).localeCompare(String(y.full_name))),
  });

  // Assessment attempts and answers
  const qById = Object.fromEntries(d.questions.map((q) => [q.id, q]));
  const attemptNo = {};
  const counter = {};
  for (const x of d.attempts) { const k = `${x.enrollment_id}|${x.step_id}`; counter[k] = (counter[k] ?? 0) + 1; attemptNo[x.id] = counter[k]; }
  const ATTEMPT = { in_progress: "In Progress", submitted: "Submitted", expired: "Time Ran Out", manual: "Score Entered By The Team" };
  const tries = d.attempts.filter((x) => byEnrollment[x.enrollment_id]);
  dataSheet(wb, used, "Assessment Attempts", {
    title: "Assessment Attempts", note: "Every attempt by every learner.",
    cols: [
      { h: "Assessment", v: (x) => stepById[x.step_id]?.title, w: 28, bold: true, wrap: true, freeze: true },
      { h: "Learner", v: (x) => byEnrollment[x.enrollment_id]?.name, w: 24 }, { h: "Email", v: (x) => byEnrollment[x.enrollment_id]?.email, w: 28 },
      { h: "Attempt", v: (x) => attemptNo[x.id], w: 8, f: "int" }, { h: "Status", v: (x) => ATTEMPT[x.status] ?? x.status, w: 13 },
      { h: "Started", key: "started_at", w: 18, f: "datetime" }, { h: "Submitted", key: "submitted_at", w: 18, f: "datetime" },
      { h: "Minutes Taken", v: (x) => (x.started_at && x.submitted_at ? Math.round((new Date(x.submitted_at) - new Date(x.started_at)) / 6000) / 10 : null), w: 10, f: "num" },
      { h: "Score", v: (x) => (x.score != null ? Number(x.score) : null), w: 8, f: "num" }, { h: "Out Of", v: (x) => (x.max_score != null ? Number(x.max_score) : null), w: 8, f: "num" },
      { h: "Score %", v: (x) => (x.percent != null ? Number(x.percent) / 100 : null), w: 9, f: "pct" },
      { h: "Result", v: (x) => (x.passed == null ? "" : x.passed ? "Passed" : "Not Passed"), w: 12, tone: statusTone },
      { h: "Times Left The Test", v: (x) => x.exit_count ?? 0, w: 10, f: "int" },
      { h: "Score Changed", v: (x) => (x.original_percent != null ? `From ${Number(x.original_percent)}%${x.change_reason ? `: ${x.change_reason}` : ""}` : ""), w: 26, wrap: true },
    ],
    rows: tries,
  });
  const answers = [];
  for (const x of tries.filter((t) => t.status !== "in_progress" && t.answers)) {
    const order = x.question_order?.questions ?? d.questions.filter((q) => q.step_id === x.step_id).map((q) => q.id);
    order.forEach((qid, i) => {
      const q = qById[qid];
      if (!q) return;
      const key = (Array.isArray(q.assessment_answer_keys) ? q.assessment_answer_keys[0] : q.assessment_answer_keys)?.correct;
      const given = x.answers?.[qid];
      const earned = x.results?.[qid] != null ? Number(x.results[qid]) : null;
      const pts = Number(q.points ?? 0);
      const result = blank(given) ? "No Answer" : earned == null ? "" : earned >= pts && pts > 0 ? "Correct" : earned > 0 ? "Partly Correct" : "Incorrect";
      answers.push({ x, q, i: i + 1, given: answerText(q, given), correct: correctText(q, key), earned, pts, result });
    });
  }
  dataSheet(wb, used, "Assessment Answers", {
    title: "Assessment Answers", note: "Every answer in every submitted attempt, in the order the learner saw the questions.",
    cols: [
      { h: "Assessment", v: (r) => stepById[r.x.step_id]?.title, w: 24, bold: true, wrap: true, freeze: true },
      { h: "Learner", v: (r) => byEnrollment[r.x.enrollment_id]?.name, w: 22 }, { h: "Attempt", v: (r) => attemptNo[r.x.id], w: 8, f: "int" },
      { h: "#", v: (r) => r.i, w: 5, f: "int" }, { h: "Question", v: (r) => r.q.question, w: 44, wrap: true },
      { h: "Type", v: (r) => QTYPE[r.q.qtype]?.label, w: 16, wrap: true }, { h: "Learner's Answer", key: "given", w: 32, wrap: true },
      { h: "Correct Answer", key: "correct", w: 32, wrap: true }, { h: "Result", key: "result", w: 14, tone: statusTone },
      { h: "Points", key: "earned", w: 8, f: "num" }, { h: "Out Of", key: "pts", w: 8, f: "num" },
    ],
    rows: answers,
  });

  // One sheet per built-in survey
  for (const s of surveys) {
    const qs = d.questions.filter((q) => q.step_id === s.id);
    const list = d.responses.filter((x) => x.step_id === s.id);
    dataSheet(wb, used, `Survey - ${s.title}`, {
      title: `Survey: ${s.title}`, note: `${list.length} response${list.length === 1 ? "" : "s"}. Anonymous responses show no name.`, tab: C.teal,
      cols: [
        { h: "Submitted", key: "submitted_at", w: 18, f: "datetime", freeze: true },
        { h: "Respondent", v: (x) => (x.respondent_id ? nameOf[x.respondent_id]?.full_name ?? "Learner" : "Anonymous"), w: 22, bold: true },
        { h: "Email", v: (x) => (x.respondent_id ? nameOf[x.respondent_id]?.email ?? "" : ""), w: 26 },
        ...qs.map((q, i) => ({ h: `${i + 1}. ${q.question}`, w: ["rating", "nps", "likert", "single"].includes(q.qtype) ? 18 : 34, wrap: true,
          f: ["rating", "nps"].includes(q.qtype) ? "int" : undefined, v: (x) => answerText(q, x.answers?.[q.id]) })),
      ],
      rows: list,
    }).getRow(4).height = 58;
  }

  // Uploads
  const UP = { approved: "Approved", pending: "Waiting For Review", rejected: "Returned" };
  dataSheet(wb, used, "Uploads", {
    title: "Uploads", note: "Certificates and workbooks learners sent, and how they were reviewed.",
    cols: [
      { h: "Learner", v: (u) => byEnrollment[u.enrollment_id]?.name, w: 24, bold: true, freeze: true }, { h: "Email", v: (u) => byEnrollment[u.enrollment_id]?.email, w: 28 },
      { h: "Step", v: (u) => stepById[u.step_id]?.title, w: 28, wrap: true }, { h: "File", key: "file_name", w: 30, wrap: true },
      { h: "Status", v: (u) => UP[u.status] ?? u.status, w: 18, tone: statusTone }, { h: "Uploaded", key: "uploaded_at", w: 18, f: "datetime" },
      { h: "Reviewed By", v: (u) => u.reviewer?.full_name, w: 20 }, { h: "Reviewed", key: "reviewed_at", w: 18, f: "datetime" },
      { h: "Comment", key: "review_comment", w: 34, wrap: true },
    ],
    rows: d.uploads.filter((u) => byEnrollment[u.enrollment_id]),
  });

  // Messages
  const msgs = d.threads.flatMap((t) => [...(t.thread_messages ?? [])].sort((x, y) => new Date(x.created_at) - new Date(y.created_at)).map((m) => ({ t, m })));
  dataSheet(wb, used, "Messages", {
    title: "Messages", note: "Learner conversations with the team about this program.",
    cols: [
      { h: "Conversation", v: (x) => x.t.subject, w: 30, bold: true, wrap: true, freeze: true }, { h: "Learner", v: (x) => x.t.learner?.full_name, w: 22 },
      { h: "Status", v: (x) => (x.t.status === "open" ? "Open" : "Resolved"), w: 10 }, { h: "From", v: (x) => x.m.author?.full_name, w: 22 },
      { h: "Sent", v: (x) => x.m.created_at, w: 18, f: "datetime" }, { h: "Message", v: (x) => x.m.body, w: 70, wrap: true },
    ],
    rows: msgs,
  });

  // Learning Journey setup
  dataSheet(wb, used, "Learning Journey", {
    title: "Learning Journey", note: "How each step is set up.", tab: C.muted,
    cols: [
      { h: "#", key: "position", w: 5, f: "int" }, { h: "Step", key: "title", w: 32, bold: true, wrap: true },
      { h: "Type", v: (s) => STEP_TYPE[s.step_type]?.short, w: 13 }, { h: "Required", v: (s) => (s.step_type === "resource" ? "Extra" : s.is_required ? "Yes" : "Optional"), w: 10, align: "center" },
      { h: "Available From", key: "unlock_at", w: 18, f: "datetime" }, { h: "Due", key: "due_at", w: 18, f: "datetime" }, { h: "Closes", key: "close_at", w: 18, f: "datetime" },
      { h: "Session Starts", key: "session_start", w: 18, f: "datetime" }, { h: "Session Ends", key: "session_end", w: 18, f: "datetime" },
      { h: "Pass Mark", v: (s) => (s.passing_score != null ? Number(s.passing_score) / 100 : null), w: 9, f: "pct" },
      { h: "Time Limit (Min)", key: "time_limit_minutes", w: 9, f: "int" }, { h: "Attempts Allowed", key: "max_attempts", w: 9, f: "int" },
      { h: "Questions", v: (s) => d.questions.filter((q) => q.step_id === s.id).length || null, w: 9, f: "int" },
      { h: "Link", v: (s) => (Array.isArray(s.step_links) ? s.step_links[0]?.url : s.step_links?.url) ?? "", w: 34, wrap: true },
      { h: "Recording Links", key: "recording_url", w: 30, wrap: true }, { h: "Instructions", v: (s) => plainText(s.description), w: 44, wrap: true },
    ],
    rows: steps,
  });

  const buf = await wb.xlsx.writeBuffer();
  const day = new Date();
  const stamp = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  downloadBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${safeName(program.title)} - Program Report - ${stamp}.xlsx`);
}
