// Small shared helpers: safe HTML, toasts, modals, passwords

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

export function toast(message, kind = "ok") {
  const el = document.createElement("div");
  el.className = `toast ${kind === "err" ? "err" : ""}`;
  el.textContent = message;
  document.getElementById("toasts").append(el);
  setTimeout(() => el.remove(), kind === "err" ? 6000 : 3500);
}

// Opens a modal. `body` is trusted HTML (escape user values with esc()).
// `onSubmit(form)` returns false to keep the modal open; throw to show an error.
// It closes only with ✕, Cancel or Esc (a click outside doesn't close it, so nothing typed is lost by accident).
// `draft`: a key to keep what's typed on this device until it's saved, e.g. "step:<program>:new".
// saved: the pop-up shows details that are already saved, so its Save button starts as "Saved"
export function openModal({ title, intro = "", body, submitLabel = "Save", danger = false, wide = false, onSubmit, cancelLabel = "Cancel", draft = null, saved = false }) {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <form class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="modal-title" novalidate>
      <div class="modal-head">
        <button type="button" class="modal-x" data-close aria-label="Close" title="Close">${icons.x}</button>
        ${body ? `<button type="button" class="modal-x modal-expand" data-expand aria-label="Expand" title="Expand">${icons.expand}</button>` : ""}
        <h2 id="modal-title">${esc(title)}</h2>
        ${intro ? `<p>${intro}</p>` : ""}
      </div>
      <div class="modal-body">
        <div class="form-error" hidden></div>
        ${body}
      </div>
      <div class="modal-foot">
        ${cancelLabel ? `<button type="button" class="btn" data-close>${esc(cancelLabel)}</button>` : ""}
        ${submitLabel ? `<button type="submit" class="btn ${danger ? "danger solid" : "primary"}">${esc(submitLabel)}</button>` : ""}
      </div>
    </form>`;
  document.body.append(backdrop);

  const form = backdrop.querySelector("form");
  const errorBox = form.querySelector(".form-error");
  const submitBtn = form.querySelector('[type="submit"]');
  const close = () => { backdrop.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  form.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  // Expand: the pop-up fills the screen, for long forms and lists
  form.querySelector("[data-expand]")?.addEventListener("click", (e) => {
    const big = form.classList.toggle("expanded");
    const b = e.currentTarget;
    b.innerHTML = big ? icons.collapse : icons.expand;
    b.title = big ? "Restore Size" : "Expand";
    b.setAttribute("aria-label", b.title);
  });
  // Save buttons show "Saved" while nothing has changed since the last save
  const tracker = submitBtn && /^Save\b/.test(submitLabel) ? trackSaved(form, submitBtn, { saved, onIdle: close }) : null;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!onSubmit) return close();
    errorBox.hidden = true;
    if (submitBtn) submitBtn.disabled = true;
    try {
      const keepOpen = (await onSubmit(form)) === false;
      if (!keepOpen) { if (draft) drafts.clear(draft); close(); }
      else if (tracker && errorBox.hidden) tracker.markSaved();
    } catch (err) {
      errorBox.textContent = err.message || "Something went wrong.";
      errorBox.hidden = false;
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  if (draft) drafts.attach(form, draft);
  setTimeout(() => form.querySelector(".modal-body input, .modal-body select, .modal-body textarea, button[type=submit]")?.focus(), 0);
  return { form, close };
}

// ---------------------------------------------------------------------
// "Saved" look for a Save button: soft grey with a tick while nothing has changed
// since the last save; it turns back into the normal button as soon as something changes.
// ---------------------------------------------------------------------
export function setSavedLook(btn, on) {
  if (!btn) return;
  if (btn.dataset.label == null) btn.dataset.label = btn.innerHTML;
  if (btn.classList.contains("is-saved") === on) return;
  btn.classList.toggle("is-saved", on);
  btn.innerHTML = on ? `${icons.check}<span>Saved</span>` : btn.dataset.label;
  if (on) {
    btn.setAttribute("aria-disabled", "true");
    btn.title = "Everything here is saved. Change something to save again.";
  } else {
    btn.removeAttribute("aria-disabled");
    btn.removeAttribute("title");
  }
}
const fieldState = (form) => JSON.stringify([...form.elements]
  .filter((el) => el.name !== "password" && !["file", "submit", "button", "reset", "search"].includes(el.type))
  .map((el) => (el.type === "checkbox" || el.type === "radio" ? el.checked : el.value)));
// saved: the form shows saved details now. onIdle: what pressing the button does while
// nothing has changed (a pop-up just closes; a page form does nothing).
export function trackSaved(form, btn, { saved = false, onIdle = null } = {}) {
  let snap = saved ? fieldState(form) : null;
  const check = () => { if (snap != null) setSavedLook(btn, fieldState(form) === snap); };
  form.addEventListener("input", check);
  form.addEventListener("change", check);
  // Rows added or removed (e.g. a link or a date) count as a change too
  new MutationObserver(() => queueMicrotask(check)).observe(form, { childList: true, subtree: true });
  // Runs before the form's own save
  form.addEventListener("submit", (e) => {
    if (!btn.classList.contains("is-saved")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    onIdle?.();
  }, true);
  if (saved) setSavedLook(btn, true);
  return { markSaved() { snap = fieldState(form); setSavedLook(btn, true); } };
}

// ---------------------------------------------------------------------
// Drafts: what's typed in a pop-up is kept on this device until it's saved,
// so closing it by accident doesn't lose anything. Kept for 14 days.
// ---------------------------------------------------------------------
const DRAFT_DAYS = 14;
const draftFields = (form) => [...form.querySelectorAll(".modal-body [name]")]
  .filter((el) => el.name !== "password" && el.type !== "file" && el.type !== "hidden");
export const drafts = {
  key: (k) => `draft:${k}`,
  read(k) {
    try {
      const d = JSON.parse(localStorage.getItem(this.key(k)) ?? "null");
      if (d && Date.now() - d.at < DRAFT_DAYS * 864e5) return d;
      localStorage.removeItem(this.key(k));
    } catch { /* storage unavailable */ }
    return null;
  },
  clear(k) { try { localStorage.removeItem(this.key(k)); } catch { /* ignore */ } },
  attach(form, k) {
    const fields = draftFields(form);
    // Re-read the fields each time, so rows added after opening are kept too
    const snapshot = () => Object.fromEntries(draftFields(form).map((el) => [el.name, el.type === "checkbox" ? el.checked : el.value]));
    const start = JSON.stringify(snapshot());
    const saved = this.read(k);
    if (saved && JSON.stringify(saved.values) !== start) {
      for (const el of fields) {
        if (!(el.name in saved.values)) continue;
        if (el.type === "checkbox") el.checked = !!saved.values[el.name]; else el.value = saved.values[el.name];
      }
      fields.forEach((el) => el.dispatchEvent(new Event("change", { bubbles: true })));
      const note = document.createElement("div");
      note.className = "notice info draft-note";
      note.innerHTML = `<span>${icons.clock} Restored what you entered on ${esc(new Date(saved.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}.</span>
        <button type="button" class="link-btn" data-draft-reset>Start Over</button>`;
      form.querySelector(".form-error").after(note);
      note.querySelector("[data-draft-reset]").addEventListener("click", () => {
        this.clear(k);
        const blank = JSON.parse(start);
        for (const el of fields) { if (el.type === "checkbox") el.checked = !!blank[el.name]; else el.value = blank[el.name]; }
        fields.forEach((el) => el.dispatchEvent(new Event("change", { bubbles: true })));
        note.remove();
      });
    }
    let timer;
    const save = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const values = snapshot();
        try {
          if (JSON.stringify(values) === start) localStorage.removeItem(this.key(k));
          else localStorage.setItem(this.key(k), JSON.stringify({ at: Date.now(), values }));
        } catch { /* storage full or blocked: nothing to do */ }
      }, 300);
    };
    form.addEventListener("input", save);
    form.addEventListener("change", save);
  },
};

// ---------------------------------------------------------------------
// "⋯" action menus. Items keep their own data- attributes, so a page's
// existing click handlers work unchanged.
// items: [{ label, attrs: 'data-x="1"', href, danger, disabled, divider }]
// ---------------------------------------------------------------------
export function actionMenu(items, label = "More actions") {
  const list = items.filter(Boolean).map((it) => {
    if (it.divider) return "<hr>";
    const cls = it.danger ? "danger" : "";
    return it.href
      ? `<a class="${cls}" href="${esc(it.href)}" role="menuitem">${it.label}</a>`
      : `<button type="button" class="${cls}" role="menuitem" ${it.attrs ?? ""} ${it.disabled ? "disabled" : ""}>${it.label}</button>`;
  }).join("");
  return `<div class="menu"><button type="button" class="btn sm ghost icon menu-btn" data-menu aria-haspopup="true" aria-label="${esc(label)}" title="Options">${icons.dots}</button><div class="menu-list" role="menu">${list}</div></div>`;
}

const closeMenus = (except) => document.querySelectorAll(".menu.open").forEach((m) => { if (m !== except) m.classList.remove("open"); });
// The page may scroll inside a table, so the list is pinned to the window next to its button
function placeMenu(button, list) {
  const r = button.getBoundingClientRect();
  list.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
  const below = r.bottom + 6;
  const height = list.offsetHeight;
  list.style.top = `${below + height > window.innerHeight - 8 ? Math.max(8, r.top - 6 - height) : below}px`;
}
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-menu]");
  if (btn) {
    e.preventDefault();
    const menu = btn.closest(".menu");
    closeMenus(menu);
    menu.classList.toggle("open");
    if (menu.classList.contains("open")) placeMenu(btn, menu.querySelector(".menu-list"));
    return;
  }
  // Picking an item (or clicking anywhere else) closes the menu; the item's own handler still runs
  closeMenus(e.target.closest(".menu-list") ? null : e.target.closest(".menu"));
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenus(); });
window.addEventListener("scroll", () => closeMenus(), true);
window.addEventListener("resize", () => closeMenus());

// ---------------------------------------------------------------------
// Sortable tables: click a column heading to sort (again to reverse).
// Works on every table.data; the choice is remembered while you stay on the page.
// A cell can give its own sort value with data-sort="...".
// ---------------------------------------------------------------------
const sortMemory = new Map();
const MONTHS = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;
function sortValue(td) {
  if (!td) return { t: 2, v: "" };
  if (td.dataset.sort != null) {
    const n = Number(td.dataset.sort);
    return td.dataset.sort !== "" && !Number.isNaN(n) ? { t: 0, v: n } : { t: 1, v: td.dataset.sort.toLowerCase() };
  }
  const text = (td.querySelector("strong")?.textContent ?? td.textContent).replace(/\s+/g, " ").trim();
  if (!text || text === "–" || text === "—") return { t: 2, v: "" };          // blanks always last
  const num = /^[−-]?[\d,]*\.?\d+\s*(%|h|hrs?|min|pts?)?(\s|$|\(|\/)/i.exec(text);
  if (num) return { t: 0, v: Number(num[0].replace(/[^\d.−-]/g, "").replace("−", "-")) };
  if (MONTHS.test(text) || /^\d{4}-\d{2}-\d{2}/.test(text)) {
    const d = looseDate(text);
    if (!Number.isNaN(d)) return { t: 0, v: d };
  }
  return { t: 1, v: text.toLowerCase() };
}
// "Dec 31, 2026", "31 Dec 2026, 10:00 AM", "Dec 31 Extended"… → a time to compare
function looseDate(text) {
  const t = text.replace(/(\d)(st|nd|rd|th)\b/g, "$1");
  const whole = Date.parse(t);
  if (!Number.isNaN(whole)) return whole;
  const m = t.match(/(\d{1,2}\s+[a-z]{3,}\.?,?\s+\d{4}|[a-z]{3,}\.?\s+\d{1,2},?\s+\d{4})(,?\s+\d{1,2}:\d{2}\s*(am|pm)?)?/i)
    ?? t.match(/[a-z]{3,}\.?\s+\d{1,2}\b|\b\d{1,2}\s+[a-z]{3,}/i);
  return m ? Date.parse(m[0].replace(/,(?=\s+\d{1,2}:)/, "")) : NaN;
}
const sortKey = (table) => `${location.hash.split("?")[0]}|${[...table.tHead.rows[0].cells].map((c) => c.textContent.trim()).join("|")}`;
const sortable = (table) => table.tHead?.rows.length && table.tBodies.length === 1 && !table.hasAttribute("data-nosort") &&
  ![...table.tBodies[0].rows].some((r) => r.querySelector("td[colspan]")) && table.tBodies[0].rows.length > 1;
function sortTable(table, col, dir) {
  const body = table.tBodies[0];
  const rows = [...body.rows].map((tr, i) => ({ tr, i, s: sortValue(tr.cells[col]) }));
  rows.sort((a, b) => {
    if (a.s.t === 2 || b.s.t === 2) return a.s.t === b.s.t ? a.i - b.i : a.s.t === 2 ? 1 : -1;
    if (a.s.t !== b.s.t) return (a.s.t - b.s.t) * dir;
    const c = a.s.t === 0 ? a.s.v - b.s.v : a.s.v.localeCompare(b.s.v, undefined, { numeric: true });
    return (c || a.i - b.i) * dir;
  });
  rows.forEach((r) => { r.tr.dataset.sorted = "1"; body.append(r.tr); });
  [...table.tHead.rows[0].cells].forEach((th, i) => {
    th.classList.toggle("sort-asc", i === col && dir === 1);
    th.classList.toggle("sort-desc", i === col && dir === -1);
    if (th.classList.contains("sortable")) th.setAttribute("aria-sort", i === col ? (dir === 1 ? "ascending" : "descending") : "none");
  });
}
function prepareTables(root = document) {
  for (const table of root.querySelectorAll("table.data")) {
    if (!sortable(table)) continue;
    for (const th of table.tHead.rows[0].cells) {
      if (th.textContent.trim() && !th.classList.contains("no-sort")) { th.classList.add("sortable"); th.tabIndex = 0; }
    }
    const saved = sortMemory.get(sortKey(table));
    if (saved && [...table.tBodies[0].rows].some((r) => !r.dataset.sorted)) sortTable(table, saved.col, saved.dir);
  }
}
function onSortClick(e) {
  const th = e.target.closest("table.data th.sortable");
  if (!th || (e.type === "keydown" && e.key !== "Enter" && e.key !== " ")) return;
  if (e.type === "keydown") e.preventDefault();
  const table = th.closest("table");
  if (!sortable(table)) return;
  const col = th.cellIndex;
  const prev = sortMemory.get(sortKey(table));
  // Text columns start A→Z; numbers and dates start with the highest / most recent
  const first = sortValue([...table.tBodies[0].rows].map((r) => r.cells[col]).find((td) => sortValue(td).t !== 2)).t === 0 ? -1 : 1;
  const dir = prev?.col === col ? -prev.dir : first;
  sortMemory.set(sortKey(table), { col, dir });
  sortTable(table, col, dir);
}
document.addEventListener("click", onSortClick);
document.addEventListener("keydown", onSortClick);
let sortQueued = false;
new MutationObserver(() => {
  if (sortQueued) return;
  sortQueued = true;
  setTimeout(() => { sortQueued = false; prepareTables(); }, 0);
}).observe(document.documentElement, { childList: true, subtree: true });

// Readable temporary password, e.g. "Kp7m-Qx4t-Rw9z" (no 0/O or 1/l/I)
export function generatePassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint32Array(12));
  const raw = Array.from(bytes, (b) => chars[b % chars.length]).join("");
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied.");
  } catch {
    toast("Could not copy. Select the text and copy it manually.", "err");
  }
}

export function downloadCsv(filename, rows) {
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Third-party libraries, loaded only when an export needs them
export const LIBS = {
  xlsx: "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js",
  jspdf: "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
  autotable: "https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js",
  jszip: "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js",
  exceljs: "https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js",
};
const loaded = {};
export function loadScript(url) {
  loaded[url] ??= new Promise((resolve, reject) => {
    const el = Object.assign(document.createElement("script"), { src: url, onload: resolve });
    el.onerror = () => { delete loaded[url]; reject(new Error("A download library couldn't load. Check your connection and try again.")); };
    document.head.append(el);
  });
  return loaded[url];
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// "Learner Name" style file names: no characters that upset Windows or zip tools
// A live session's recording links (Teams can make several): stored one per line
export const recordingLinks = (s) => String(s?.recording_url ?? "").split(/\s*\n\s*/).map((u) => u.trim()).filter(Boolean);
export const safeName = (s) => String(s ?? "").replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 80) || "Untitled";

export const ROLE_LABEL = { admin: "Admin", ld: "Trainer", learner: "Learner", leader: "Leader" };

// Organization wording, set by Admin in Organization Settings (update 21).
// These defaults show until the saved names load.
export const brand = { platform: "RCM Academy Hub", org: "HRC", team: "Technical Training" };
// "Technical Training" → "Technical Training Team" (no doubled word when the name already ends in Team)
export const team = () => (/\bteam$/i.test(brand.team) ? brand.team : `${brand.team} Team`);
const BRAND_KEY = { platform_name: "platform", org_name: "org", team_name: "team" };
export function applyBrand(rows) {
  for (const r of rows ?? []) if (BRAND_KEY[r.key] && r.value) brand[BRAND_KEY[r.key]] = r.value;
}

// Learner details used for reporting
export const MARKETS = ["US", "Sri Lanka", "India", "Philippines"];
export const DETAIL_LABEL = { department: "Department", designation: "Designation", market: "Market", manager: "Reporting Manager" };
const MARKET_ALIASES = { usa: "US", "united states": "US", us: "US", "sri lanka": "Sri Lanka", srilanka: "Sri Lanka", lk: "Sri Lanka", sl: "Sri Lanka",
  india: "India", in: "India", ind: "India", philippines: "Philippines", ph: "Philippines", phl: "Philippines", phils: "Philippines" };
// "usa", "PH", "philippines " → the standard spelling; anything else is kept as typed
export const cleanMarket = (v) => {
  const t = String(v ?? "").trim().replace(/\s+/g, " ");
  if (!t) return "";
  return MARKET_ALIASES[t.toLowerCase()]
    ?? (t.length <= 3 ? t.toUpperCase() : t.replace(/\b\w/g, (c) => c.toUpperCase()));
};

export const PROGRAM_TYPE = { self_paced: "Self-Paced", ilt: "ILT", blended: "Blended", project: "Project / Initiative" };
// Training types (with learners); a "project" is a task list only
export const TRAINING_TYPE = { self_paced: "Self-Paced", ilt: "ILT", blended: "Blended" };
export const isProject = (p) => p?.program_type === "project";

export const PROGRAM_STATUS = {
  draft:     { label: "Draft",     pill: "" },
  scheduled: { label: "Scheduled", pill: "prog" },
  live:      { label: "Live",      pill: "good" },
  on_hold:   { label: "On Hold",   pill: "warn" },
  completed: { label: "Completed", pill: "teal" },
  archived:  { label: "Archived",  pill: "" },
};

export const STEP_TYPE = {
  module:      { label: "Self-Paced Module", short: "Module" },
  ilt_session: { label: "Live Session (Teams)", short: "Live Session" },
  assessment:  { label: "Assessment", short: "Assessment" },
  survey:      { label: "Survey", short: "Survey" },
  upload:      { label: "Upload (Certificate / Workbook)", short: "Upload" },
  resource:    { label: "Document / Link (SharePoint)", short: "Document" },
};

// Question types for the assessment and survey builder
export const QTYPE = {
  single:    { label: "Single Choice",            forms: ["assessment", "survey"], choices: true },
  multi:     { label: "Multiple Choice (Several Answers)", forms: ["assessment", "survey"], choices: true },
  truefalse: { label: "True / False",             forms: ["assessment"] },
  short:     { label: "Short Answer",             forms: ["assessment"] },
  matching:  { label: "Matching (Terms And Definitions)", forms: ["assessment"] },
  crossword: { label: "Crossword",                forms: ["assessment"] },
  rating:    { label: "Rating (1 To 5 Stars)",    forms: ["survey"] },
  likert:    { label: "Agree / Disagree Scale",   forms: ["survey"] },
  nps:       { label: "0 To 10 Scale",            forms: ["survey"] },
  text:      { label: "Short Text",               forms: ["survey"] },
  paragraph: { label: "Long Text",                forms: ["survey"] },
};
export const LIKERT = ["Strongly Disagree", "Disagree", "Neutral", "Agree", "Strongly Agree"];

export const statusPill = (status) =>
  `<span class="pill ${PROGRAM_STATUS[status]?.pill ?? ""}">${esc(PROGRAM_STATUS[status]?.label ?? status)}</span>`;

// Dates: "2026-11-04" (date columns) and ISO timestamps
export function fmtDate(value) {
  if (!value) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function fmtDateTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

// <input type="datetime-local"> works in local time without a zone
export function toLocalInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const fromLocalInput = (value) => (value ? new Date(value).toISOString() : null);

export const icons = {
  tasks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17"/></svg>',
  activity: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  approve: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 12l2 2 4-4"/><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/></svg>',
  comment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  // Open book with a spark of insight: the platform's mark
  brand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M12 11c-2-1.4-5-1.9-8.5-1.4v10c3.5-.5 6.5 0 8.5 1.4 2-1.4 5-1.9 8.5-1.4v-10c-3.5-.5-6.5 0-8.5 1.4z"/><path d="M12 11v10"/><path d="M12 2.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" fill="currentColor" stroke-width="1"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  people: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2a5 5 0 0 1 5.5 4.8"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  sidebar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/></svg>',
  logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/></svg>',
  dots: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
  programs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 13h8M8 16.5h5"/></svg>',
  next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>',
  print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V3h12v6"/><rect x="6" y="14" width="12" height="7" rx="1"/><path d="M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  expand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  collapse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
  dashboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  review: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8.5 14.5l2.5 2.5 4.5-5"/></svg>',
  messages: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12z"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v12M7 11l5 5 5-5M4 20h16"/></svg>',
  archive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/></svg>',
  filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16l-6 7.5V19l-4 1.5v-8z"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M10.5 8.8v6.4l5-3.2z" fill="currentColor"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5L5 20"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  flag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
  route: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  // Learning-journey step types
  module: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M10 8.5v5l4-2.5z" fill="currentColor"/><path d="M8 21h8"/></svg>',
  ilt_session: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="6" width="13" height="12" rx="2"/><path d="M15.5 10.5 21 7.5v9l-5.5-3"/></svg>',
  assessment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3.5" width="14" height="18" rx="2"/><path d="M9 3.5h6v3H9zM8.5 12l2 2 4-4M8.5 17.5h7"/></svg>',
  survey: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/></svg>',
  resource: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
  upload_step: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M12 18v-6M9.5 14.5 12 12l2.5 2.5"/></svg>',
};

export const stepIcon = (type) => icons[type === "upload" ? "upload_step" : type] ?? icons.module;

// Self-paced learning time credited for one learner's step (live sessions are counted separately).
// Counts only completed steps: staff-confirmed minutes first; else, for a module taken in the tool,
// the active time measured on its page, capped at twice the standard duration (8 hours with none).
export function learningMinutes(step, progress, activeSeconds = 0) {
  if (!step || step.step_type === "ilt_session" || step.step_type === "resource") return { minutes: 0, source: null };
  if (!progress || progress.status !== "completed") return { minutes: 0, source: null };
  if (progress.credited_minutes != null) return { minutes: Number(progress.credited_minutes), source: "confirmed" };
  if (step.step_type === "module" && activeSeconds > 0) {
    const cap = step.standard_minutes ? step.standard_minutes * 2 : 480;
    return { minutes: Math.min(activeSeconds / 60, cap), source: "tracked" };
  }
  return { minutes: 0, source: step.standard_minutes ? "unconfirmed" : null };
}
