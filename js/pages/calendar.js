// Calendar: every program's live sessions, start and due dates, and step deadlines, by month.
// Clicking an item opens the program. On a phone the month shows as a list of days.
import { sb } from "../supabase.js";
import { esc, openModal, icons, PROGRAM_STATUS, isProject } from "../ui.js";

const filters = { status: "current", client: "", show: "all" };
const MAX_IN_CELL = 3;
const KIND = {
  session: { label: "Live Session", cls: "session" },
  start:   { label: "Starts", cls: "start" },
  due:     { label: "Program Due", cls: "due" },
  stepdue: { label: "Step Due", cls: "stepdue" },
};
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const pad = (n) => String(n).padStart(2, "0");
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// ---------------------------------------------------------------------
// Time zone: sessions and step deadlines are placed on the day (and time)
// in the chosen zone. "US Time" is the client's working day, so a session at
// 12:00 AM Dec 3 in Manila shows on Dec 2 (11:00 AM Eastern).
// Program start and due dates are plain dates, so they never move.
// ---------------------------------------------------------------------
const US_ZONES = {
  ET: { tz: "America/New_York", label: "Eastern" },
  CT: { tz: "America/Chicago", label: "Central" },
  MT: { tz: "America/Denver", label: "Mountain" },
  PT: { tz: "America/Los_Angeles", label: "Pacific" },
};
// Where the team and learners work, besides the US
const PLACE_ZONES = {
  IN: { tz: "Asia/Kolkata", label: "India" },
  LK: { tz: "Asia/Colombo", label: "Sri Lanka" },
};
const MY_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const MY_PLACE = MY_TZ.split("/").pop().replace(/_/g, " ");
const TZ_KEY = "rcm.calendarZone";
const readZone = () => { try { return localStorage.getItem(TZ_KEY) || "ET"; } catch { return "ET"; } };
let zone = readZone();                           // "local", a US_ZONES key or a PLACE_ZONES key
const isUS = (z = zone) => !!US_ZONES[z];
const tzOf = (z = zone) => (z === "local" ? MY_TZ : (US_ZONES[z] ?? PLACE_ZONES[z] ?? US_ZONES.ET).tz);
function keyIn(date, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(date).map((x) => [x.type, x.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
const timeIn = (d, tz) => d.toLocaleTimeString(undefined, { timeZone: tz, hour: "numeric", minute: "2-digit" });
const abbr = (d, tz) => new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(d).find((x) => x.type === "timeZoneName")?.value ?? "";
const whenIn = (d, tz) => d.toLocaleString(undefined, { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export async function renderCalendar(main, ctx) {
  // #/calendar/2026-11 → that month; otherwise this month
  const m = /^(\d{4})-(\d{2})$/.exec(ctx.params[0] ?? "");
  const today = new Date();
  const month = m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : new Date(today.getFullYear(), today.getMonth(), 1);
  const ym = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const go = (offset) => { location.hash = `#/calendar/${ym(new Date(month.getFullYear(), month.getMonth() + offset, 1))}`; };

  main.innerHTML = `
    <header class="topbar">
      <div><h1>Calendar</h1><p>Live sessions, start and due dates for all programs. Click an item to open the program.</p></div>
      <div class="top-actions">
        <div class="cal-nav">
          <button type="button" class="text-btn icon-only" data-go="-1" aria-label="Previous month" title="Previous Month">${icons.back}</button>
          <button type="button" class="text-btn" data-go="today">Today</button>
          <button type="button" class="text-btn icon-only" data-go="1" aria-label="Next month" title="Next Month">${icons.next}</button>
        </div>
      </div>
    </header>
    <div class="cal-zone">
      <div class="seg seg-sm" role="radiogroup" aria-label="Show times in">
        <button type="button" role="radio" data-zone="us">US Time</button>
        ${Object.entries(PLACE_ZONES).map(([k, z]) => `<button type="button" role="radio" data-zone="${k}">${z.label}</button>`).join("")}
        <button type="button" role="radio" data-zone="local">My Time · ${esc(MY_PLACE)}</button>
      </div>
      <select class="select sm" data-uszone aria-label="US time zone">
        ${Object.entries(US_ZONES).map(([k, z]) => `<option value="${k}">${z.label}</option>`).join("")}
      </select>
      <span class="cal-zone-note muted small" data-zone-note></span>
    </div>
    <div class="toolbar">
      <h2 class="cal-month">${esc(month.toLocaleDateString(undefined, { month: "long", year: "numeric" }))}</h2>
      <select class="select" data-f="show">
        <option value="all">All Dates</option>
        <option value="session">Live Sessions Only</option>
      </select>
      <select class="select" data-f="status">
        <option value="current">Not Archived</option>
        ${Object.entries(PROGRAM_STATUS).map(([k, s]) => `<option value="${k}">${s.label}</option>`).join("")}
        <option value="">All</option>
      </select>
      <select class="select" data-f="client" hidden><option value="">All Clients / Groups</option></select>
      <span class="count"></span>
    </div>
    <div class="cal-legend">${Object.values(KIND).map((k) => `<span><i class="cal-dot ${k.cls}"></i>${k.label}</span>`).join("")}</div>
    <div id="cal"><div class="empty"><div>Loading…</div></div></div>`;

  main.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.go === "today") location.hash = `#/calendar/${ym(today)}`;
    else go(Number(b.dataset.go));
  }));

  const { data: programs, error } = await sb.from("programs")
    .select("id, title, program_type, client, status, start_date, due_date, owner:profiles!programs_owner_id_fkey(full_name), program_steps(id, title, step_type, session_start, session_end, due_at)");
  const box = main.querySelector("#cal");
  if (!box.isConnected) return;
  if (error) {
    box.innerHTML = `<div class="empty"><div><strong>Couldn't Load The Calendar</strong>${esc(error.message)}</div></div>`;
    return;
  }

  // Client / Group filter from what's been typed on programs
  const clients = [...new Set(programs.map((p) => (p.client ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const clientSel = main.querySelector('[data-f="client"]');
  if (clients.length) {
    clientSel.insertAdjacentHTML("beforeend", clients.map((c) => `<option>${esc(c)}</option>`).join(""));
    clientSel.hidden = false;
  }
  if (!clients.includes(filters.client)) filters.client = "";
  for (const k of Object.keys(filters)) main.querySelector(`[data-f="${k}"]`).value = filters[k];

  // Every dated item, keyed by its day in the chosen time zone
  let allItems = [];
  const build = () => {
  const tz = tzOf();
  // Shown on hover, for comparison: US Eastern, or your own time when viewing US time
  const other = isUS() ? MY_TZ : US_ZONES.ET.tz;
  const otherName = isUS() ? `Your time (${MY_PLACE})` : "US Eastern";
  allItems = [];
  for (const p of programs) {
    const open = `#/programs/${p.id}`;
    const base = { program: p.title, client: p.client, status: p.status, pid: p.id };
    if (p.start_date) allItems.push({ ...base, kind: "start", day: p.start_date, sort: "~0", title: p.title, sub: isProject(p) ? "Project starts" : "Program starts", href: open });
    if (p.due_date) allItems.push({ ...base, kind: "due", day: p.due_date, sort: "~1", title: p.title, sub: isProject(p) ? "Project due" : "Program due", href: open });
    for (const s of p.program_steps ?? []) {
      if (s.step_type === "ilt_session" && s.session_start) {
        const a = new Date(s.session_start);
        const b = s.session_end ? new Date(s.session_end) : null;
        allItems.push({ ...base, kind: "session", day: keyIn(a, tz), sort: a.toISOString(), short: timeIn(a, tz),
          time: `${timeIn(a, tz)}${b ? ` – ${timeIn(b, tz)}` : ""} ${abbr(a, tz)}`,
          alt: `${otherName}: ${whenIn(a, other)}${b ? ` – ${timeIn(b, other)}` : ""} ${abbr(a, other)}`,
          title: s.title, sub: p.title, href: `${open}/journey` });
      } else if (s.due_at) {
        const d = new Date(s.due_at);
        allItems.push({ ...base, kind: "stepdue", day: keyIn(d, tz), sort: d.toISOString(), short: timeIn(d, tz), time: `${timeIn(d, tz)} ${abbr(d, tz)}`,
          alt: `${otherName}: ${whenIn(d, other)} ${abbr(d, other)}`, title: s.title, sub: `Due · ${p.title}`, href: `${open}/journey` });
      }
    }
  }
  };

  // The zone switch: US Time (with its zone) or the viewer's own time
  const zoneBox = main.querySelector(".cal-zone");
  const usSel = zoneBox.querySelector("[data-uszone]");
  const syncZone = () => {
    const us = isUS();
    zoneBox.querySelectorAll("[data-zone]").forEach((b) => {
      const on = b.dataset.zone === "us" ? us : b.dataset.zone === zone;
      b.classList.toggle("on", on);
      b.setAttribute("aria-checked", on);
    });
    usSel.hidden = !us;
    if (us) usSel.value = zone;
    const now = new Date();
    zoneBox.querySelector("[data-zone-note]").textContent = us
      ? `Days and times in US ${US_ZONES[zone].label} Time (${abbr(now, tzOf())}). Hover a session to see your time.`
      : PLACE_ZONES[zone]
        ? `Days and times in ${PLACE_ZONES[zone].label} time (${abbr(now, tzOf())}). Hover a session to see US Eastern Time.`
        : `Days and times in your time (${MY_PLACE}, ${abbr(now, MY_TZ)}). Hover a session to see US Eastern Time.`;
  };
  const setZone = (z) => {
    zone = z;
    try { localStorage.setItem(TZ_KEY, z); } catch { /* not saved: fine */ }
    syncZone(); build(); draw();
  };
  zoneBox.addEventListener("click", (e) => {
    const b = e.target.closest("[data-zone]");
    if (b) setZone(b.dataset.zone !== "us" ? b.dataset.zone : (isUS() ? zone : usSel.value || "ET"));
  });
  usSel.addEventListener("change", () => setZone(usSel.value));
  syncZone();
  build();

  const draw = () => {
    const items = allItems.filter((i) =>
      (filters.status === "" || (filters.status === "current" ? i.status !== "archived" : i.status === filters.status)) &&
      (!filters.client || (i.client ?? "").trim() === filters.client) &&
      (filters.show === "all" || i.kind === "session"));
    const byDay = {};
    for (const i of items) (byDay[i.day] ??= []).push(i);
    for (const list of Object.values(byDay)) list.sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0));

    // Weeks from the Sunday on or before the 1st to the Saturday on or after the last day
    const first = new Date(month);
    first.setDate(1 - first.getDay());
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
    last.setDate(last.getDate() + (6 - last.getDay()));
    const days = [];
    for (let d = new Date(first); d <= last; d.setDate(d.getDate() + 1)) days.push(new Date(d));

    const inMonth = (d) => d.getMonth() === month.getMonth();
    const monthDays = days.filter(inMonth).map(dayKey);
    const sessions = monthDays.reduce((n, k) => n + (byDay[k] ?? []).filter((i) => i.kind === "session").length, 0);
    main.querySelector(".count").textContent = `${sessions} live session${sessions === 1 ? "" : "s"} this month`;

    const chip = (i) => `
      <a class="cal-item ${KIND[i.kind].cls}" href="${esc(i.href)}"${i.kind === "start" || i.kind === "due" ? ` data-pid="${i.pid}"` : ` title="${esc([[i.time, i.title, i.sub].filter(Boolean).join(" · "), i.alt].filter(Boolean).join("\n"))}"`}>
        ${i.short ? `<b>${esc(i.short)}</b> ` : ""}${esc(i.title)}${i.kind === "stepdue" ? "" : `<small>${esc(i.sub)}</small>`}
      </a>`;
    const todayKey = keyIn(new Date(), tzOf());

    const grid = `
      <div class="cal-grid" role="grid">
        ${WEEKDAYS.map((w) => `<div class="cal-head" role="columnheader">${w}</div>`).join("")}
        ${days.map((d) => {
          const k = dayKey(d);
          const list = byDay[k] ?? [];
          const more = list.length - MAX_IN_CELL;
          return `
            <div class="cal-cell${inMonth(d) ? "" : " other"}${k === todayKey ? " today" : ""}" role="gridcell">
              <span class="cal-num">${d.getDate()}</span>
              ${list.slice(0, more > 0 ? MAX_IN_CELL - 1 : MAX_IN_CELL).map(chip).join("")}
              ${more > 0 ? `<button class="cal-more" data-day="${k}">+${more + 1} More</button>` : ""}
            </div>`;
        }).join("")}
      </div>`;

    // Phone: the month's days that have something, as a list
    const agendaDays = monthDays.filter((k) => byDay[k]?.length);
    const agenda = `
      <div class="cal-agenda">
        ${agendaDays.length ? agendaDays.map((k) => dayBlock(k, byDay[k], k === todayKey)).join("")
          : '<div class="empty"><div><strong>Nothing This Month</strong>No sessions or dates match the filters.</div></div>'}
      </div>`;

    box.innerHTML = grid + agenda;
    box.querySelectorAll("[data-day]").forEach((b) => b.addEventListener("click", () => showDay(b.dataset.day, byDay[b.dataset.day])));
  };

  // Hovering a program's start or due date shows its summary
  const byId = new Map(programs.map((p) => [p.id, p]));
  const tip = document.createElement("div");
  tip.className = "cal-tip";
  tip.hidden = true;
  box.after(tip);
  box.addEventListener("mouseover", (e) => {
    const a = e.target.closest("[data-pid]");
    const p = a && byId.get(a.dataset.pid);
    if (!p) { tip.hidden = true; return; }
    tip.innerHTML = summaryCard(p);
    tip.hidden = false;
    const r = a.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    const top = r.bottom + h + 8 > window.innerHeight ? r.top - h - 6 : r.bottom + 6;
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(8, top)}px`;
  });
  box.addEventListener("mouseleave", () => { tip.hidden = true; });
  const hide = () => { tip.hidden = true; if (!tip.isConnected) window.removeEventListener("scroll", hide, true); };
  window.addEventListener("scroll", hide, { passive: true, capture: true });

  main.querySelectorAll("[data-f]").forEach((el) => el.addEventListener("input", () => { filters[el.dataset.f] = el.value; draw(); }));
  draw();
}

// Monday–Friday days from start to due, both included
function workingDays(start, due) {
  const a = new Date(`${start}T00:00:00`), b = new Date(`${due}T00:00:00`);
  if (b < a) return 0;
  let n = 0;
  for (const d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) if (d.getDay() % 6) n++;
  return n;
}
const longDate = (k) => new Date(`${k}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function summaryCard(p) {
  const rows = [];
  if (p.start_date && p.due_date) {
    const wd = workingDays(p.start_date, p.due_date);
    const weeks = Math.round((wd / 5) * 10) / 10;
    rows.push(["Duration", `${wd} working day${wd === 1 ? "" : "s"} · ${weeks} week${weeks === 1 ? "" : "s"}`]);
  }
  if (p.start_date) rows.push(["Starts", longDate(p.start_date)]);
  if (p.due_date) rows.push(["Due", longDate(p.due_date)]);
  rows.push(["Owner", p.owner?.full_name || "Not Set"]);
  return `
    <strong>${esc(p.title)}</strong>
    <span class="muted small">${isProject(p) ? "Project" : "Program"}${p.client ? ` · ${esc(p.client)}` : ""}</span>
    <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
}

function dayLabel(k) {
  const [y, mo, d] = k.split("-").map(Number);
  return new Date(y, mo - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

function dayBlock(k, list, isToday = false) {
  return `
    <section class="cal-day${isToday ? " today" : ""}">
      <h3>${esc(dayLabel(k))}${isToday ? ' <span class="pill teal">Today</span>' : ""}</h3>
      ${list.map((i) => `
        <a class="cal-row ${KIND[i.kind].cls}" href="${esc(i.href)}">
          <i class="cal-dot ${KIND[i.kind].cls}"></i>
          <span class="cal-when">${esc(i.time ?? KIND[i.kind].label)}</span>
          <span><strong>${esc(i.title)}</strong><small>${esc(i.sub)}${i.alt ? ` · ${esc(i.alt)}` : ""}</small></span>
        </a>`).join("")}
    </section>`;
}

function showDay(k, list) {
  const { form, close } = openModal({ title: dayLabel(k), body: dayBlock(k, list).replace(/<h3>.*?<\/h3>/s, ""), submitLabel: "", cancelLabel: "Close" });
  form.addEventListener("click", (e) => { if (e.target.closest("a[href]")) close(); });
}
