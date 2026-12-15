// Matching and Crossword questions on the learner's test page.
// Matching: terms (options) matched to definitions (match_choices). Shown as connect-the-dots
// on wider screens (or dropdowns, if chosen in the builder, and always on phones). Answer: the definition number picked for each term (or null).
// Crossword: the clues (options) and a grid (layout). Answer: the word typed for each clue.
import { esc } from "./ui.js";
import { gridCells } from "./crossword.js";

const LINES_MIN_WIDTH = 700;   // narrower screens (phones) get dropdowns instead of lines

// ---------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------
export function matchingBody(q, order) {
  const terms = order?.terms ?? q.options.map((_, i) => i);
  const choices = order?.choices ?? (q.match_choices ?? []).map((_, i) => i);
  const name = (ti) => `q-${q.id}-${ti}`;
  // Connect the dots (the default); dropdowns only when "list" is chosen in the builder, or on phones.
  // (Questions saved before had "dropdown" as the default, not a choice, so they connect the dots too.)
  if (q.layout?.display !== "list" && window.innerWidth >= LINES_MIN_WIDTH) {
    return `
      <p class="muted small" style="margin:0">Drag from a dot to its match, or click one side and then the other. Click a matched item to undo.</p>
      <div class="match-lines" data-match="${q.id}">
        <svg class="match-svg" aria-hidden="true"></svg>
        <div class="match-col">${terms.map((ti) => `
          <button type="button" class="match-item term" data-t="${ti}"><span>${esc(q.options[ti])}</span><i class="match-dot"></i></button>
          <input type="hidden" name="${name(ti)}" value="">`).join("")}</div>
        <div class="match-col">${choices.map((ci) => `<button type="button" class="match-item def" data-c="${ci}"><i class="match-dot"></i><span>${esc(q.match_choices[ci])}</span></button>`).join("")}</div>
      </div>`;
  }
  return `<div class="match-drop">${terms.map((ti) => `
    <label class="match-row"><span>${esc(q.options[ti])}</span>
      <select class="select" name="${name(ti)}">
        <option value="">Choose…</option>
        ${choices.map((ci) => `<option value="${ci}">${esc(q.match_choices[ci])}</option>`).join("")}
      </select></label>`).join("")}</div>`;
}

// Each pair gets its own colour, so crossing lines are easy to follow
const PAIR_COLORS = ["#2a7fc0", "#3f9a8c", "#c7792b", "#8a5cb8", "#c24f6e", "#5f7f2e", "#2f5d8a", "#b0891f", "#4b8bbe", "#9c4f3a"];

// Connect the dots: drag from a dot (or click one side, then the other); one definition per term
export function wireMatching(root) {
  root.querySelectorAll("[data-match]").forEach((box) => {
    let picking = null;   // { t } or { c }: the item clicked first
    let drag = null;      // { from, x, y, moved }
    const svg = box.querySelector("svg");
    const input = (ti) => box.querySelector(`input[name$="-${ti}"]`);
    const termOf = (ci) => [...box.querySelectorAll("[data-t]")].find((t) => input(t.dataset.t).value === ci);
    const dotAt = (el, base) => { const r = el.querySelector(".match-dot").getBoundingClientRect(); return [r.left + r.width / 2 - base.left, r.top + r.height / 2 - base.top]; };
    const draw = () => {
      const base = box.getBoundingClientRect();
      svg.setAttribute("width", base.width);
      svg.setAttribute("height", base.height);
      let lines = "";
      box.querySelectorAll("[data-c]").forEach((c) => { c.classList.remove("paired", "picking"); c.style.removeProperty("--pair"); });
      [...box.querySelectorAll("[data-t]")].forEach((t, i) => {
        const ci = input(t.dataset.t).value;
        const color = PAIR_COLORS[i % PAIR_COLORS.length];
        t.classList.toggle("paired", ci !== "");
        t.classList.toggle("picking", picking?.t === t.dataset.t);
        t.style.setProperty("--pair", color);
        if (ci === "") return;
        const c = box.querySelector(`[data-c="${ci}"]`);
        c.classList.add("paired");
        c.style.setProperty("--pair", color);
        const [x1, y1] = dotAt(t, base), [x2, y2] = dotAt(c, base);
        lines += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" style="stroke:${color}"/>`;
      });
      if (picking?.c != null) box.querySelector(`[data-c="${picking.c}"]`)?.classList.add("picking");
      if (drag?.moved) {
        const [x1, y1] = dotAt(drag.from, base);
        lines += `<line class="live" x1="${x1}" y1="${y1}" x2="${drag.x - base.left}" y2="${drag.y - base.top}"/>`;
      }
      svg.innerHTML = lines;
    };
    const changed = () => { draw(); box.dispatchEvent(new Event("change", { bubbles: true })); };
    const pair = (ti, ci) => {
      box.querySelectorAll('input[type="hidden"]').forEach((i) => { if (i.value === ci) i.value = ""; });
      input(ti).value = ci;
      picking = null;
      changed();
    };
    const unpair = (el) => {
      const t = el.dataset.t != null ? el : termOf(el.dataset.c);
      if (!t) return false;
      if (input(t.dataset.t).value === "") return false;
      input(t.dataset.t).value = "";
      picking = null;
      changed();
      return true;
    };
    // Click: the first side, then the other side
    const choose = (el) => {
      const side = el.dataset.t != null ? "t" : "c", key = el.dataset[side];
      if (picking && picking[side] == null) return side === "t" ? pair(key, picking.c) : pair(picking.t, key);
      if (!picking && unpair(el)) return;
      picking = picking?.[side] === key ? null : { [side]: key };
      draw();
    };
    box.addEventListener("pointerdown", (e) => {
      const el = e.target.closest("[data-t], [data-c]");
      if (!el || e.button !== 0) return;
      drag = { from: el, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
      box.setPointerCapture?.(e.pointerId);
    });
    box.addEventListener("pointermove", (e) => {
      if (!drag) return;
      drag.x = e.clientX; drag.y = e.clientY;
      if (!drag.moved && Math.hypot(drag.x - drag.sx, drag.y - drag.sy) > 6) { drag.moved = true; picking = null; }
      if (drag.moved) { e.preventDefault(); draw(); }
    });
    box.addEventListener("pointerup", (e) => {
      if (!drag) return;
      const { from, moved } = drag;
      drag = null;
      if (!moved) { choose(from); return; }
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-t], [data-c]");
      const fromT = from.dataset.t != null;
      if (over && box.contains(over) && (over.dataset.t != null) !== fromT) {
        fromT ? pair(from.dataset.t, over.dataset.c) : pair(over.dataset.t, from.dataset.c);
      } else draw();
    });
    box.addEventListener("pointercancel", () => { drag = null; draw(); });
    // Keyboard: Enter / Space on an item works like a click
    box.addEventListener("click", (e) => { if (e.detail === 0) { const el = e.target.closest("[data-t], [data-c]"); if (el) choose(el); } });
    box.addEventListener("refresh", draw);
    new ResizeObserver(draw).observe(box);
    draw();
  });
}

export function readMatching(form, q) {
  const vals = q.options.map((_, ti) => {
    const v = form.querySelector(`[name="q-${q.id}-${ti}"]`)?.value ?? "";
    return v === "" ? null : Number(v);
  });
  return vals.some((v) => v != null) ? vals : null;
}

export function fillMatching(form, q, saved) {
  (saved ?? []).forEach((v, ti) => {
    const el = form.querySelector(`[name="q-${q.id}-${ti}"]`);
    if (el && v != null) el.value = String(v);
  });
  form.querySelector(`[data-match="${q.id}"]`)?.dispatchEvent(new Event("refresh"));
}

// ---------------------------------------------------------------------
// Crossword
// ---------------------------------------------------------------------
export function crosswordBody(q) {
  const L = q.layout ?? { rows: 0, cols: 0, words: [] };
  const cells = gridCells(L);
  let grid = "";
  for (let r = 0; r < L.rows; r++) {
    for (let c = 0; c < L.cols; c++) {
      const cell = cells.get(`${r},${c}`);
      grid += cell
        ? `<label class="cw-cell">${cell.n ? `<i>${cell.n}</i>` : ""}<input maxlength="1" data-r="${r}" data-c="${c}" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Row ${r + 1}, column ${c + 1}"></label>`
        : '<span class="cw-empty"></span>';
    }
  }
  const clues = (d) => L.words.filter((w) => w.d === d).sort((a, b) => a.n - b.n)
    .map((w) => `<li><b>${w.n}</b> ${esc(q.options[w.i] ?? "")} <span class="muted">(${w.len})</span></li>`).join("");
  return `
    <div class="cw" data-cw="${q.id}" style="--cw-cols:${L.cols}">
      <div class="cw-grid" style="grid-template-columns:repeat(${L.cols}, var(--cw-size))">${grid}</div>
      <div class="cw-clues">
        ${L.words.some((w) => w.d === "a") ? `<div><h4>Across</h4><ol>${clues("a")}</ol></div>` : ""}
        ${L.words.some((w) => w.d === "d") ? `<div><h4>Down</h4><ol>${clues("d")}</ol></div>` : ""}
      </div>
    </div>`;
}

// Typing moves to the next square of the word; Backspace moves back; arrow keys move around
export function wireCrossword(root, questions) {
  root.querySelectorAll("[data-cw]").forEach((box) => {
    const q = questions.find((x) => x.id === box.dataset.cw);
    let dir = "a";
    const cell = (r, c) => box.querySelector(`input[data-r="${r}"][data-c="${c}"]`);
    const step = (el, by, d = dir) => {
      const r = Number(el.dataset.r) + (d === "d" ? by : 0), c = Number(el.dataset.c) + (d === "a" ? by : 0);
      return cell(r, c);
    };
    box.addEventListener("focusin", (e) => {
      const el = e.target.closest("input");
      if (!el) return;
      // Pick the direction this square belongs to (across first, unless it's only part of a down word)
      if (!step(el, 1, dir) && !step(el, -1, dir)) dir = dir === "a" ? "d" : "a";
      el.select();
    });
    box.addEventListener("input", (e) => {
      const el = e.target;
      el.value = el.value.replace(/[^a-z]/gi, "").slice(-1).toUpperCase();
      if (el.value) step(el, 1)?.focus();
    });
    box.addEventListener("keydown", (e) => {
      const el = e.target.closest("input");
      if (!el) return;
      const moves = { ArrowRight: ["a", 1], ArrowLeft: ["a", -1], ArrowDown: ["d", 1], ArrowUp: ["d", -1] };
      if (moves[e.key]) {
        e.preventDefault();
        const [d, by] = moves[e.key];
        dir = d;
        step(el, by, d)?.focus();
      } else if (e.key === "Backspace" && !el.value) {
        e.preventDefault();
        const prev = step(el, -1);
        if (prev) { prev.value = ""; prev.focus(); prev.dispatchEvent(new Event("input", { bubbles: true })); }
      }
    });
    box.dataset.ready = q ? "1" : "";
  });
}

export function readCrossword(form, q) {
  const box = form.querySelector(`[data-cw="${q.id}"]`);
  if (!box) return null;
  const words = q.options.map(() => "");
  let any = false;
  for (const w of q.layout?.words ?? []) {
    let s = "";
    for (let k = 0; k < w.len; k++) {
      const r = w.d === "d" ? w.r + k : w.r, c = w.d === "a" ? w.c + k : w.c;
      const v = box.querySelector(`input[data-r="${r}"][data-c="${c}"]`)?.value ?? "";
      s += v || " ";
      if (v) any = true;
    }
    words[w.i] = s.trimEnd();
  }
  return any ? words : null;
}

export function fillCrossword(form, q, saved) {
  const box = form.querySelector(`[data-cw="${q.id}"]`);
  if (!box || !Array.isArray(saved)) return;
  for (const w of q.layout?.words ?? []) {
    const s = String(saved[w.i] ?? "");
    for (let k = 0; k < w.len; k++) {
      const r = w.d === "d" ? w.r + k : w.r, c = w.d === "a" ? w.c + k : w.c;
      const el = box.querySelector(`input[data-r="${r}"][data-c="${c}"]`);
      if (el && s[k] && s[k] !== " ") el.value = s[k];
    }
  }
}
