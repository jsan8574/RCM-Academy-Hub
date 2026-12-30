// Messages between learners and the Technical Training Team.
//   Learners: their own conversations, and "New Message".
//   Admin / Trainer: every conversation, reply, mark resolved.
//   #/messages            the inbox
//   #/messages/<thread>   the inbox with that conversation open
import { sb } from "../supabase.js";
import { team, esc, toast, openModal, icons, fmtDate, fmtDateTime } from "../ui.js";
import { richText } from "../rich-text.js";

const filters = { status: "open", q: "" };

const isStaff = (me) => me.role === "admin" || me.role === "ld";

// Learner: start a conversation (optionally about one program)
export async function newMessage(me, programId = null) {
  const { data: enrolled } = await sb.from("enrollments").select("program:programs(id, title)").eq("learner_id", me.id);
  const programs = (enrolled ?? []).map((e) => e.program).filter(Boolean);
  openModal({
    title: `Message The ${team()}`,
    intro: `Ask a question or report a problem. The ${team()} will reply here.`,
    body: `
      <label class="field">About
        <select class="select" name="program">
          <option value="">General Question</option>
          ${programs.map((p) => `<option value="${p.id}" ${p.id === programId ? "selected" : ""}>${esc(p.title)}</option>`).join("")}
        </select>
      </label>
      <label class="field">Subject <input class="input" name="subject" maxlength="120" placeholder="e.g. Can't open Module 2"></label>
      <label class="field">Message <textarea class="input prose" name="body"></textarea></label>`,
    submitLabel: "Send Message",
    onSubmit: async (f) => {
      const subject = f.subject.value.trim();
      const body = f.body.value.trim();
      if (!subject || !body) throw new Error("Please add a subject and a message.");
      const { data: thread, error } = await sb.from("message_threads")
        .insert({ learner_id: me.id, program_id: f.program.value || null, subject })
        .select("id").single();
      if (error) throw error;
      const { error: msgErr } = await sb.from("thread_messages").insert({ thread_id: thread.id, body });
      if (msgErr) throw msgErr;
      toast(`Message sent to the ${team()}.`);
      location.hash = `#/messages/${thread.id}`;
    },
  });
}

// ---------------------------------------------------------------------
// The inbox: conversations on the left, the open one on the right.
// On narrow screens it shows one at a time.
// ---------------------------------------------------------------------
const wide = window.matchMedia("(min-width: 1001px)");
const drafts = new Map();   // replies typed but not sent yet, per conversation
let view = null;            // the inbox now on screen

export async function renderMessages(main, ctx) {
  const id = ctx.params[0] ?? null;
  // Another conversation picked in the same inbox: keep the list where it is
  if (view && view.root.isConnected && view.main === main && view.me === ctx.me) {
    view.active = id;
    const loading = view.load();
    view.draw();
    return loading;
  }
  view = inbox(main, ctx.me, id);
  await view.load();
}

const initialsOf = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// Today → time, this year → "Dec 28", older → full date
function shortWhen(value) {
  const d = new Date(value), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.getFullYear() === now.getFullYear() ? d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) : fmtDate(value);
}

function inbox(main, me, active) {
  const staff = isStaff(me);
  let threads = null, snapshot = "", failed = "", busy = false, unsure = false;

  main.innerHTML = `
    <header class="topbar">
      <div><h1>Messages</h1><p>${staff ? "Questions and requests from learners." : `Your conversations with the ${team()}.`}</p></div>
      ${staff ? "" : `<div class="top-actions"><button class="btn primary" data-new>${icons.plus} New Message</button></div>`}
    </header>
    <div class="mail">
      <section class="mail-list" aria-label="Conversations">
        ${staff ? `
          <div class="mail-tools">
            <input class="input" type="search" placeholder="Search messages" aria-label="Search messages" value="${esc(filters.q)}">
            <div class="mail-tabs">
              ${[["open", "Open"], ["resolved", "Resolved"], ["", "All"]].map(([k, l]) => `<button type="button" data-tab="${k}">${l} <span></span></button>`).join("")}
            </div>
          </div>` : ""}
        <div class="mail-rows"></div>
      </section>
      <section class="mail-pane" aria-label="Conversation"></section>
    </div>`;
  const root = main.querySelector(".mail");
  const rows = root.querySelector(".mail-rows");
  const pane = root.querySelector(".mail-pane");

  const last = (t) => t.messages[t.messages.length - 1];
  const waiting = (t) => staff && t.status === "open" && last(t)?.author_id === t.learner_id;
  const matches = (t) => {
    const q = filters.q.trim().toLowerCase();
    return !q || `${t.learner?.full_name} ${t.learner?.email} ${t.subject} ${t.program?.title ?? ""} ${t.messages.map((m) => m.body).join(" ")}`.toLowerCase().includes(q);
  };
  const shownThreads = () => (staff ? threads.filter((t) => (!filters.status || t.status === filters.status) && matches(t)) : threads);
  // Nothing picked yet: a wide screen opens the first one, so the space is never empty
  const current = () => {
    if (active) return threads.find((t) => t.id === active) ?? null;
    return wide.matches ? shownThreads()[0] ?? null : null;
  };

  function drawList() {
    const shown = shownThreads();
    const open = current();
    root.querySelectorAll("[data-tab]").forEach((b) => {
      const on = b.dataset.tab === filters.status;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
      b.querySelector("span").textContent = threads.filter((t) => !b.dataset.tab || t.status === b.dataset.tab).length;
    });
    rows.innerHTML = shown.map((t) => {
      const m = last(t);
      const from = m && (m.author_id === me.id ? "You: " : "");
      const about = t.program?.title ?? "General Question";
      return `
        <a class="mail-row ${t.id === open?.id ? "on" : ""} ${waiting(t) ? "waiting" : ""}" href="#/messages/${t.id}" ${t.id === open?.id ? 'aria-current="true"' : ""}>
          ${staff ? `<span class="mail-avatar" aria-hidden="true">${esc(initialsOf(t.learner?.full_name))}</span>` : ""}
          <span class="mail-main">
            <span class="mail-line"><strong>${esc(staff ? t.learner?.full_name ?? "Former User" : t.subject)}</strong>
              <time datetime="${esc(t.updated_at)}" title="${esc(fmtDateTime(t.updated_at))}">${esc(shortWhen(t.updated_at))}</time></span>
            <span class="mail-line"><span class="mail-subject">${staff ? `${esc(t.subject)}<i> · ${esc(about)}</i>` : `<i>${esc(about)}</i>`}</span>
              ${waiting(t) ? '<span class="mail-dot" role="img" aria-label="Waiting For Your Reply" title="Waiting For Your Reply"></span>'
                : t.status === "resolved" ? `<span class="mail-done" role="img" aria-label="Resolved" title="Resolved">${icons.check}</span>` : ""}</span>
            <span class="mail-snippet">${esc(from + oneLine(m?.body)) || "&nbsp;"}</span>
          </span>
        </a>`;
    }).join("") || `<div class="mail-none"><strong>${filters.q.trim() ? "No Matches" : staff ? "No Messages Here" : "No Messages Yet"}</strong>${
      filters.q.trim() ? "Try another name, subject or word."
        : staff ? "New questions from learners will appear here." : `Use <b>New Message</b> to ask the ${team()} a question.`}</div>`;
  }

  function drawPane() {
    const t = current();
    root.classList.toggle("showing", !!active);
    unsure = !t && !!active && busy;   // just sent, so it isn't in the list yet
    if (unsure) { pane.innerHTML = '<div class="mail-none">Loading…</div>'; return; }
    if (!t) {
      pane.innerHTML = active
        ? `<div class="mail-none"><strong>Conversation Not Found</strong>It may have been removed. <a href="#/messages">Back To Messages</a></div>`
        : `<div class="mail-none">${icons.messages}<strong>Nothing Selected</strong>Choose a conversation to read it here.</div>`;
      return;
    }
    const isOpen = t.status === "open";
    pane.innerHTML = `
      <header class="mail-head">
        <a class="back-link" href="#/messages">${icons.back} Messages</a>
        <div class="mail-title">
          <h2>${esc(t.subject)}</h2><span class="pill ${isOpen ? "prog" : "good"}">${isOpen ? "Open" : "Resolved"}</span>
          ${staff ? `<div class="mail-actions">
            ${t.program ? `<a class="text-btn" href="#/preview/${t.learner_id}/${t.program.id}">${icons.eye} View As Learner</a>` : ""}
            <button type="button" class="text-btn" data-toggle>${isOpen ? `${icons.check} Mark Resolved` : `${icons.messages} Reopen`}</button>
          </div>` : ""}
        </div>
        <p>${staff ? `${esc(t.learner?.full_name ?? "Former User")} (${esc(t.learner?.email ?? "")}) · ` : ""}${esc(t.program?.title ?? "General Question")}</p>
      </header>
      <div class="mail-thread">
        ${t.messages.map((m) => {
          const fromStaff = m.author && m.author.role !== "learner" && m.author_id !== t.learner_id;
          const name = m.author?.full_name ?? "Former User";
          return `
            <article class="mail-msg">
              <span class="mail-avatar ${fromStaff ? "staff" : ""}" aria-hidden="true">${esc(initialsOf(name))}</span>
              <div>
                <div class="mail-msg-head"><strong>${esc(name)}</strong>${fromStaff ? '<span class="pill teal">Trainer</span>' : ""}
                  <time>${esc(fmtDateTime(m.created_at))}</time></div>
                <div class="prose-text">${richText(m.body, { named: false })}</div>
              </div>
            </article>`;
        }).join("")}
      </div>
      <form class="mail-reply" novalidate>
        <div class="form-error" hidden></div>
        <textarea class="input prose" name="body" rows="3" aria-label="Reply" placeholder="Write a reply…"></textarea>
        <div class="mail-reply-foot">
          ${staff && isOpen ? '<label class="check"><input type="checkbox" name="resolve"> Mark Resolved When Sent</label>' : ""}
          ${!staff && !isOpen ? '<span class="muted small">This conversation is marked resolved. Replying reopens it.</span>' : ""}
          <button class="btn primary" type="submit">Send Reply</button>
        </div>
      </form>`;

    const thread = pane.querySelector(".mail-thread");
    thread.scrollTop = thread.scrollHeight;   // newest message in view

    pane.querySelector("[data-toggle]")?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      const { error } = await sb.from("message_threads").update({ status: isOpen ? "resolved" : "open" }).eq("id", t.id);
      if (error) { e.target.closest("button").disabled = false; return toast(error.message, "err"); }
      toast(isOpen ? "Marked resolved." : "Reopened.");
      changed(t.id);
    });

    const form = pane.querySelector("form");
    form.body.value = drafts.get(t.id) ?? "";
    form.body.addEventListener("input", () => drafts.set(t.id, form.body.value));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const body = form.body.value.trim();
      const errorBox = form.querySelector(".form-error");
      if (!body) { errorBox.textContent = "Write a reply first."; errorBox.hidden = false; return; }
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      const { error } = await sb.from("thread_messages").insert({ thread_id: t.id, body });
      if (error) { errorBox.textContent = error.message; errorBox.hidden = false; btn.disabled = false; return; }
      drafts.delete(t.id);
      if (form.resolve?.checked) await sb.from("message_threads").update({ status: "resolved" }).eq("id", t.id);
      toast("Reply sent.");
      changed(t.id);
    });
  }

  // After a reply or a status change, stay on that conversation (unless another was opened meanwhile)
  async function changed(id) {
    if (!active && wide.matches) active = id;
    await load();
    window.dispatchEvent(new Event("hub:messages-changed"));   // refresh the count in the menu
  }

  function draw() {
    if (failed) {
      rows.innerHTML = "";
      pane.innerHTML = `<div class="mail-none"><strong>Couldn't Load Messages</strong>${esc(failed)}</div>`;
      root.classList.add("showing");
    } else if (!threads) {
      rows.innerHTML = '<div class="mail-none">Loading…</div>';
      root.classList.toggle("showing", !!active);
    } else { drawList(); drawPane(); }
  }

  async function load() {
    busy = true;
    const { data, error } = await sb.from("message_threads")
      .select("id, subject, status, learner_id, created_at, updated_at, program:programs(id, title), learner:profiles(full_name, email), messages:thread_messages(id, body, created_at, author_id, author:profiles(full_name, role))")
      .order("updated_at", { ascending: false });
    busy = false;
    if (!root.isConnected) return;
    if (error) { if (threads) return toast(error.message, "err"); failed = error.message; return draw(); }
    failed = "";
    data.forEach((t) => t.messages.sort((a, b) => a.created_at.localeCompare(b.created_at)));
    const first = !threads;
    threads = data;
    // Opened from a link: show the list that conversation is in
    const linked = first && active && threads.find((t) => t.id === active);
    if (linked && filters.status && linked.status !== filters.status) filters.status = linked.status;
    const next = JSON.stringify(data);
    if (!first && next === snapshot && !unsure) return;   // nothing new, so leave the screen alone
    snapshot = next;
    const typing = pane.contains(document.activeElement) && document.activeElement.name === "body";
    draw();
    if (typing) pane.querySelector("textarea")?.focus();
  }

  main.querySelector("[data-new]")?.addEventListener("click", () => newMessage(me));
  root.querySelector("input[type=search]")?.addEventListener("input", (e) => {
    filters.q = e.target.value;
    if (!threads) return;
    const before = current()?.id;
    drawList();
    if (current()?.id !== before) drawPane();
  });
  root.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
    filters.status = b.dataset.tab;
    if (!threads) return;
    // Move to a conversation from this list if the open one isn't in it
    if (active && !shownThreads().some((t) => t.id === active)) {
      active = null;
      history.replaceState(null, "", "#/messages");
    }
    draw();
  }));
  const onWidth = () => { if (!root.isConnected) return wide.removeEventListener("change", onWidth); draw(); };
  wide.addEventListener("change", onWidth);
  draw();

  return { main, me, root, draw, load, set active(id) { active = id; } };
}
