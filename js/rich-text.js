// Longer texts (instructions, overview, welcome message, messages…) are saved as plain text.
// This file shows them with real bullets, numbers and clickable links, and helps people type them.
//   "• item" or "- item"  → bullet        "1. item" → number
//   https://…             → link          [Text](https://…) → link with its own words
// Everything typed is escaped, and only http/https addresses become links.
import { esc, icons } from "./ui.js";

const MARK = /^([ \t]*)(?:([•●▪◦‣·])[ \t]*|([-*–o])[ \t]+|(\d{1,3})[.)][ \t]+)(?=\S)(.*)$/;
// "o" is Word's second-level bullet: only when a tab follows, so "o clock" stays text
const parseLine = (line) => {
  const m = MARK.exec(line);
  if (!m || (m[3] === "o" && !/^[ \t]*o\t/.test(line))) return null;
  return { indent: m[1], number: m[4] ? Number(m[4]) : null, text: m[5] };
};
// One entry per line, without its bullet or number (objectives, required reading)
export const textLines = (s) => (s ?? "").split(/\r?\n/).map((l) => (parseLine(l)?.text ?? l).trim()).filter(Boolean);

// ---------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------
const URL_CHARS = String.raw`(?:[^\s()<>"]|\([^\s()<>"]*\))+`;
const LINKS = new RegExp(String.raw`\[([^\[\]\n]{1,200})\]\((https?:\/\/${URL_CHARS})\)|((?:https?:\/\/|\bwww\.)[^\s<>"]+)`, "gi");
function safeUrl(v) {
  try { const u = new URL(v); return ["http:", "https:"].includes(u.protocol) ? u : null; } catch { return null; }
}
// A long address is shown as its site and page name; the full address is in the tooltip
function shortUrl(u, typed) {
  if (typed.length <= 60) return typed;
  let last = u.pathname.split("/").filter(Boolean).at(-1) ?? "";
  try { last = decodeURIComponent(last); } catch { /* keep it as typed */ }
  if (last.length > 48) last = `${last.slice(0, 47)}…`;
  return `${u.hostname.replace(/^www\./, "")}${last ? `/…/${last}` : "/…"}`;
}
const anchor = (u, label) => `<a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer" title="${esc(u.href)}">${esc(label)}</a>`;
// named: [Text](address) links, for texts written by the training team
export function richInline(text, { named = true } = {}) {
  const s = String(text ?? "");
  let out = "", at = 0;
  for (const m of s.matchAll(LINKS)) {
    let raw = m[0], html = "";
    if (m[2]) {
      const u = named && safeUrl(m[2]);
      if (u) html = anchor(u, m[1]);
    } else {
      // Punctuation after an address isn't part of it
      for (;;) {
        const cut = raw.replace(/[.,;:!?'’”»*]+$/, "");
        const open = (c) => cut.split(c).length;
        const next = (cut.endsWith(")") && open(")") > open("(")) || (cut.endsWith("]") && open("]") > open("[")) ? cut.slice(0, -1) : cut;
        if (next === raw) break;
        raw = next;
      }
      const u = safeUrl(/^www\./i.test(raw) ? `https://${raw}` : raw);
      if (u) html = anchor(u, shortUrl(u, raw));
    }
    if (!html) continue;
    out += esc(s.slice(at, m.index)) + html;
    at = m.index + raw.length;
  }
  return out + esc(s.slice(at));
}

// ---------------------------------------------------------------------
// Show a text: paragraphs, bullets, numbers and links
// ---------------------------------------------------------------------
export function richText(text, opts) {
  const out = [];
  let para = [], list = null;
  const endPara = () => { if (para.length) out.push(`<p>${para.join("<br>")}</p>`); para = []; };
  const endList = () => {
    if (list) out.push(list.ol ? `<ol start="${list.start}">${list.items.join("")}</ol>` : `<ul>${list.items.join("")}</ul>`);
    list = null;
  };
  for (const line of String(text ?? "").replace(/\r\n?/g, "\n").trim().split("\n")) {
    const m = parseLine(line);
    if (m) {
      endPara();
      const ol = m.number != null;
      if (list && list.ol !== ol) endList();
      list ??= { ol, start: m.number, next: m.number, items: [] };
      const sub = /\t| {2}/.test(m.indent) ? ' class="sub"' : "";
      list.items.push(`<li${sub}${ol && m.number !== list.next ? ` value="${m.number}"` : ""}>${richInline(m.text, opts)}</li>`);
      if (ol) list.next = m.number + 1;
    } else if (!line.trim()) { endPara(); endList(); }
    else { endList(); para.push(richInline(line.trim(), opts)); }
  }
  endPara(); endList();
  return `<div class="rich">${out.join("")}</div>`;
}
// For Excel files: named links as "Text (address)"
export const plainText = (text) => String(text ?? "").replace(LINKS, (all, label, url) => (url ? `${label} (${url})` : all));

// ---------------------------------------------------------------------
// Typing: Bullets, Numbers and Link under a <textarea data-rich>, with a preview
// ---------------------------------------------------------------------
const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  bullets: svg('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="3"/>'),
  numbers: svg('<path d="M10 6h10M10 12h10M10 18h10M4 4.5l1.5-1V9M3.6 14.5c.6-1.2 2.9-1 2.9.4 0 1.2-2.7 2-2.9 3.6h3"/>'),
};
const previewHtml = (text) => (/<(?:li|a)[ >]/.test(richText(text)) ? `<span class="rich-label">Preview</span>${richText(text)}` : "");
// Goes right after its textarea
export const richTools = (value = "") => `<div class="rich-tools" data-rich-tools>
  <div class="rich-bar"><button type="button" class="text-btn" data-rt="bullets">${ICON.bullets} Bullets</button>
    <button type="button" class="text-btn" data-rt="numbers">${ICON.numbers} Numbers</button>
    <button type="button" class="text-btn" data-rt="link">${icons.link} Link</button></div>
  <div data-rich-link hidden></div>
  <div class="rich-preview" data-rich-preview>${previewHtml(value)}</div></div>`;

// Replaces start..end in a way Undo still works, and lets the form know
function put(ta, start, end, text) {
  ta.focus();
  ta.setSelectionRange(start, end);
  const ok = text ? document.execCommand("insertText", false, text) : start === end || document.execCommand("delete");
  if (!ok) {
    ta.setRangeText(text, start, end, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
}
function toggleList(ta, numbered) {
  const v = ta.value, from = v.lastIndexOf("\n", ta.selectionStart - 1) + 1;
  const stop = v.indexOf("\n", Math.max(ta.selectionEnd - (ta.selectionEnd > ta.selectionStart ? 1 : 0), from)), to = stop === -1 ? v.length : stop;
  const lines = v.slice(from, to).split("\n");
  const parsed = lines.map((l) => parseLine(l) ?? (/^\s*(?:[•-]|\d{1,3}[.)])\s*$/.test(l) ? { indent: "", number: /\d/.test(l) ? 1 : null, text: "" } : null));
  const filled = lines.map((l, i) => l.trim() || lines.length === 1 ? i : -1).filter((i) => i >= 0);
  const already = filled.every((i) => parsed[i] && (parsed[i].number != null) === numbered);
  let n = 0;
  const next = lines.map((l, i) => {
    if (!filled.includes(i)) return l;
    const text = parsed[i] ? parsed[i].text : l.trim(), indent = parsed[i]?.indent ?? "";
    return already ? text : `${indent}${numbered ? `${++n}.` : "•"} ${text}`;
  }).join("\n");
  put(ta, from, to, next);
  if (lines.length > 1) ta.setSelectionRange(from, from + next.length);
}
const cleanLabel = (s) => s.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 200);
const cleanUrl = (s) => {
  const v = s.trim(), full = /^https?:\/\//i.test(v), u = full || /^[^\s/]+\.[a-z]{2,}(?:[/?#:]|$)/i.test(v) ? safeUrl(full ? v : `https://${v}`) : null;
  return u && u.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
};
function linkForm(ta, box) {
  if (!box.hidden) { box.hidden = true; box.innerHTML = ""; ta.focus(); return; }
  const start = ta.selectionStart, end = ta.selectionEnd, picked = ta.value.slice(start, end).trim();
  const isUrl = /^https?:\/\/\S+$/i.test(picked);
  box.hidden = false;
  box.innerHTML = `<div class="rich-link"><input class="input" data-l="text" aria-label="Words to show" placeholder="Words to show, e.g. Open the tracker" value="${esc(isUrl ? "" : picked)}">
    <input class="input" data-l="url" aria-label="Link address" inputmode="url" placeholder="Paste the link" value="${esc(isUrl ? picked : "")}">
    <button type="button" class="text-btn" data-l="add">${icons.check} Add Link</button></div><span class="rich-err" data-l="err" role="alert"></span>`;
  const el = (k) => box.querySelector(`[data-l="${k}"]`);
  const add = () => {
    const url = cleanUrl(el("url").value), label = cleanLabel(el("text").value);
    if (!url) { el("err").textContent = "Paste a full web address, starting with https://"; el("url").focus(); return; }
    box.hidden = true; box.innerHTML = "";
    put(ta, start, end, label ? `[${label}](${url})` : url);
  };
  el("add").addEventListener("click", add);
  for (const type of ["input", "change"]) box.firstChild.addEventListener(type, (e) => e.stopPropagation());   // not part of the form
  box.firstChild.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); add(); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); box.hidden = true; box.innerHTML = ""; ta.focus(); }
  });
  el(isUrl || !picked ? "text" : "url").focus();
}

// Pasting from Word, Outlook, Teams or a web page keeps bullets, numbers and links
export function pastedText(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const word = /mso-list/i.test(html);
  if (doc.querySelector("table") || !(word || doc.querySelector("li, a[href^='http']"))) return null;
  const office = word || /class=["']?Mso/i.test(html);
  let out = "";
  const line = () => { if (out && !out.endsWith("\n")) out += "\n"; };
  const walk = (node, depth) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { const t = n.data.replace(/[\s\u00a0]+/g, " "); out += !out || /\s$/.test(out) ? t.trimStart() : t; continue; }
      if (n.nodeType !== 1 || /^(STYLE|SCRIPT|TITLE|META|LINK|BUTTON)$/.test(n.tagName)) continue;
      const tag = n.tagName, style = n.getAttribute("style") ?? "";
      if (tag === "BR") { out = `${out.trimEnd()}\n`; continue; }
      if (/mso-list:\s*Ignore/i.test(style)) { const k = n.textContent.replace(/[\s\u00a0]+/g, ""); out += /^\(?\d{1,3}[.)]$/.test(k) ? `${k.replace(/\D/g, "")}. ` : "• "; continue; }
      if (tag === "A" && /^https?:/i.test(n.getAttribute("href") ?? "")) {
        const label = cleanLabel(n.textContent), url = cleanUrl(n.getAttribute("href"));
        if (url) { out += !label || cleanUrl(label) === url || /^https?:\/\//i.test(label) ? url : `[${label}](${url})`; continue; }
      }
      if (tag === "LI") {
        line();
        const p = n.parentElement, ol = p?.tagName === "OL";
        const k = ol ? (Number(p.getAttribute("start")) || 1) + [...p.children].filter((c) => c.tagName === "LI").indexOf(n) : 0;
        out += `${"  ".repeat(Math.max(0, depth - 1))}${ol ? `${k}.` : "•"} `;
        walk(n, depth); line(); continue;
      }
      if (/^(UL|OL)$/.test(tag)) { line(); walk(n, depth + 1); line(); continue; }
      const inItem = !!n.closest("li");
      const block = /^(P|DIV|H[1-6]|SECTION|ARTICLE|BLOCKQUOTE)$/.test(tag);
      if (block && !(inItem && /(?:•|\d\.) $/.test(out))) line();
      walk(n, depth);
      if (block) { line(); if (!office && !inItem && tag !== "DIV" && tag !== "SECTION" && tag !== "ARTICLE") out += "\n"; else if (office && !n.textContent.replace(/[\s\u00a0]+/g, "")) out += "\n"; }
    }
  };
  walk(doc.body, 0);
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() || null;
}

const richArea = (t) => (t instanceof HTMLTextAreaElement && t.hasAttribute("data-rich") ? t : null);
if (typeof document !== "undefined") {
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-rt]");
    if (!b) return;
    const tools = b.closest("[data-rich-tools]"), ta = tools.previousElementSibling;
    if (b.dataset.rt === "link") linkForm(ta, tools.querySelector("[data-rich-link]"));
    else toggleList(ta, b.dataset.rt === "numbers");
  });
  document.addEventListener("input", (e) => {
    const box = richArea(e.target)?.nextElementSibling?.querySelector?.("[data-rich-preview]");
    if (box) box.innerHTML = previewHtml(e.target.value);
  });
  // Enter carries the list on; Enter on an empty item ends it
  document.addEventListener("keydown", (e) => {
    const ta = richArea(e.target);
    if (!ta || e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || ta.selectionStart !== ta.selectionEnd) return;
    const at = ta.selectionStart, from = ta.value.lastIndexOf("\n", at - 1) + 1, line = ta.value.slice(from, at);
    if (/^\s*(?:[•-]|\d{1,3}[.)])\s*$/.test(line)) { e.preventDefault(); put(ta, from, at, ""); return; }
    const m = parseLine(line);
    if (!m) return;
    e.preventDefault();
    put(ta, at, at, `\n${m.indent}${m.number != null ? `${m.number + 1}.` : /^\s*-/.test(line) ? "-" : "•"} `);
  });
  document.addEventListener("paste", (e) => {
    const ta = richArea(e.target);
    if (!ta || !e.clipboardData) return;
    const plain = e.clipboardData.getData("text/plain").trim(), picked = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    // A link pasted over selected words links those words
    const over = /^https?:\/\/\S+$/i.test(plain) && picked.trim() && !/\n|https?:/i.test(picked) ? cleanUrl(plain) : null;
    const html = e.clipboardData.getData("text/html");
    const text = over ? `[${cleanLabel(picked)}](${over})` : /^https?:\/\/\S+$/i.test(plain) || !html ? null : pastedText(html);
    if (!text) return;
    e.preventDefault();
    // A pasted list starts on its own line (and replaces an empty bullet)
    let from = ta.selectionStart, lead = "";
    if (parseLine(text.split("\n")[0])) {
      const start = ta.value.lastIndexOf("\n", from - 1) + 1, before = ta.value.slice(start, from);
      if (/^\s*(?:[•-]|\d{1,3}[.)])?\s*$/.test(before)) from = start; else lead = "\n";
    }
    put(ta, from, ta.selectionEnd, lead + text);
  });
}
