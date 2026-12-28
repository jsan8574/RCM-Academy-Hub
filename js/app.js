// RCM Academy Hub — sign-in, first-time password, and the page shell
import { sb } from "./supabase.js";
import { brand, team, applyBrand, esc, toast, openModal, icons, ROLE_LABEL } from "./ui.js";
import { renderPeople } from "./pages/people.js";
import { renderPrograms } from "./pages/programs.js";
import { renderLearning, renderPreview } from "./pages/learner.js";
import { renderReview } from "./pages/review.js";
import { renderMessages } from "./pages/messages.js";
import { renderDashboard } from "./pages/dashboard.js";
import { renderTasksDashboard } from "./pages/tasks-dashboard.js";
import { renderActivityLog } from "./pages/activity-log.js";
import { renderLeaderReviews } from "./pages/program-reviews.js";
import { renderCalendar } from "./pages/calendar.js";
import { loadDepartments, switchDepartment, openDepartments } from "./pages/departments.js";

const root = document.getElementById("root");
const MIN_PASSWORD = 8;

let me = null; // the signed-in person's profile

// Pages in the sidebar, and who can open them
const STAFF = ["admin", "ld"];
const PAGES = {
  home:      { title: "My Learning",  icon: icons.home,      roles: ["learner"], render: renderLearning },
  dashboard: { title: "Dashboard",    icon: icons.dashboard, roles: STAFF,       render: renderDashboard },
  programs:  { title: "Programs",     icon: icons.programs,  roles: STAFF,       render: renderPrograms },
  calendar:  { title: "Calendar",     icon: icons.calendar,  roles: STAFF,       render: renderCalendar },
  tasks:     { title: "Tasks & Hours", icon: icons.tasks,    roles: STAFF,       render: renderTasksDashboard },
  reviews:   { title: "Program Reviews", icon: icons.approve, roles: ["leader"], render: renderLeaderReviews },
  review:    { title: "Review Queue", icon: icons.review,    roles: STAFF,       render: renderReview, badge: "review" },
  messages:  { title: "Messages",     icon: icons.messages,  roles: [...STAFF, "learner"], render: renderMessages, badge: "messages" },
  people:    { title: "People",       icon: icons.people,    roles: STAFF,       render: renderPeople },
  activity:  { title: "Activity Log", icon: icons.activity,  roles: STAFF,       render: renderActivityLog },
  // Opened from a program (Preview As Learner / View As Learner), not from the sidebar
  preview:   { title: "Learner View", icon: icons.eye,       roles: STAFF,       render: renderPreview, hidden: true, navAs: "programs" },
};

const RAIL_KEY = "hub:menu-collapsed";
// Trainers, Admins and Leaders enrolled in a program also get My Learning (last in their menu)
let hasLearning = false;
const allowedPages = () => {
  const list = Object.entries(PAGES).filter(([k, p]) => p.roles.includes(me.role) || (k === "home" && hasLearning));
  return me.role === "learner" ? list : [...list.filter(([k]) => k !== "home"), ...list.filter(([k]) => k === "home")];
};

// ---------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------
async function start() {
  await loadBrand();
  const { data } = await sb.auth.getSession();
  if (!data.session) return showSignIn();
  await enter();
}

// Organization names (Organization Settings). Last-known names show at once; the saved ones replace them.
async function loadBrand() {
  try { applyBrand(JSON.parse(localStorage.getItem("brand") || "[]")); } catch { /* no saved copy */ }
  try {
    const { data, error } = await sb.from("app_settings").select("key, value");
    if (!error && data) {
      applyBrand(data);
      try { localStorage.setItem("brand", JSON.stringify(data)); } catch { /* storage blocked */ }
    }
  } catch { /* keep the defaults */ }
  document.title = brand.platform;
}

async function enter() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return showSignIn();

  const { data: profile, error } = await sb.from("profiles").select("*").eq("user_id", user.id).maybeSingle();
  if (error || !profile || !profile.is_active) {
    await sb.auth.signOut();
    return showSignIn(`Your account isn't set up for ${brand.platform}, or it has been deactivated. Please contact the ${team()}.`);
  }
  me = profile;
  hasLearning = false;
  if (me.role !== "learner") {
    const { count } = await sb.from("enrollments").select("id", { count: "exact", head: true }).eq("learner_id", me.id).is("dropped_at", null);
    hasLearning = count > 0;
  }
  await loadBrand();   // this person's department names
  if (me.must_change_password) return showNewPassword();
  showApp();
}

// All tabs share one sign-in. If another tab signs out or signs in as someone
// else, follow it here so this tab never acts as a different person than it shows.
sb.auth.onAuthStateChange((event, session) => {
  if (!me) return;
  if (event === "SIGNED_OUT" || !session) { me = null; showSignIn(); return; }
  if (session.user.id !== me.user_id) {
    me = null;
    setTimeout(() => { toast("You signed in as someone else in another tab, so this tab switched too."); enter(); }, 0);
  }
});

// ---------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------
function showSignIn(message = "") {
  root.innerHTML = `
    <div class="auth">
      <div class="auth-card">
        <div class="brand-mark">${icons.brand}</div>
        <h1>${brand.platform}</h1>
        <p class="lead">Sign in with the email and password the ${team()} gave you.</p>
        <form id="signin" novalidate>
          <div class="form-error" ${message ? "" : "hidden"}>${esc(message)}</div>
          <label class="field">Email
            <input class="input" type="email" name="email" autocomplete="username" required>
          </label>
          <label class="field">Password
            <input class="input" type="password" name="password" autocomplete="current-password" required>
          </label>
          <button class="btn primary" type="submit">Sign In</button>
        </form>
        <p class="auth-note"><button type="button" class="auth-link" data-change>Change Your Password</button><br>
          Forgot your password? Ask the ${team()} to reset it.</p>
      </div>
    </div>`;

  root.querySelector("[data-change]").addEventListener("click", () => showChangePassword(root.querySelector("#signin").email.value.trim()));
  const form = root.querySelector("#signin");
  const errorBox = form.querySelector(".form-error");
  form.email.focus();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = form.email.value.trim();
    const password = form.password.value;
    if (!email || !password) return showError("Please enter your email and password.");

    const btn = form.querySelector("button");
    btn.disabled = true;
    btn.textContent = "Signing In…";
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
      btn.disabled = false;
      btn.textContent = "Sign In";
      return showError(signInProblem(error));
    }
    await enter();
  });

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.hidden = false;
  }
}

const signInProblem = (error) => (/banned/i.test(error.message)
  ? `This account has been deactivated. Please contact the ${team()}.`
  : /invalid login/i.test(error.message) ? "Email or password is incorrect." : error.message);

// ---------------------------------------------------------------------
// Change password from the sign-in page: the current password proves who it is,
// then the new one is saved and the person goes straight in
// ---------------------------------------------------------------------
function showChangePassword(email = "") {
  root.innerHTML = `
    <div class="auth">
      <div class="auth-card">
        <div class="brand-mark">${icons.brand}</div>
        <h1>Change Your Password</h1>
        <p class="lead">Enter your current password, then choose a new one.</p>
        <form id="changepass" novalidate>
          <div class="form-error" hidden></div>
          <label class="field">Email
            <input class="input" type="email" name="email" autocomplete="username" value="${esc(email)}" required>
          </label>
          <label class="field">Current Password
            <input class="input" type="password" name="current" autocomplete="current-password" required>
          </label>
          ${passwordFields()}
          <button class="btn primary" type="submit">Save And Sign In</button>
        </form>
        <p class="auth-note"><button type="button" class="auth-link" data-back>Back To Sign In</button><br>
          Forgot your current password? Ask the ${team()} to reset it.</p>
      </div>
    </div>`;

  const form = root.querySelector("#changepass");
  const errorBox = form.querySelector(".form-error");
  root.querySelector("[data-back]").addEventListener("click", async () => {
    await sb.auth.signOut();   // in case the current password was accepted but the new one wasn't
    showSignIn();
  });
  (email ? form.current : form.email).focus();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorBox.hidden = true;
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const address = form.email.value.trim();
      if (!address || !form.current.value) throw new Error("Please enter your email and current password.");
      checkNewPassword(form);
      if (form.password.value === form.current.value) throw new Error("Please choose a password different from your current one.");
      const { error } = await sb.auth.signInWithPassword({ email: address, password: form.current.value });
      if (error) throw new Error(signInProblem(error).replace("Email or password", "Email or current password"));
      await saveNewPassword(form);
      toast("Password changed.");
      await enter();
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.hidden = false;
      btn.disabled = false;
    }
  });
}

// ---------------------------------------------------------------------
// First sign-in: replace the temporary password
// ---------------------------------------------------------------------
function showNewPassword() {
  root.innerHTML = `
    <div class="auth">
      <div class="auth-card">
        <div class="brand-mark">${icons.brand}</div>
        <h1>Set Your Own Password</h1>
        <p class="lead">Welcome, ${esc(me.full_name)}. You signed in with a temporary password. Choose a new one that only you know.</p>
        <form id="newpass" novalidate>
          <div class="form-error" hidden></div>
          ${passwordFields()}
          <button class="btn primary" type="submit">Save And Continue</button>
        </form>
        <p class="auth-note"><button class="link-btn" style="color:var(--ink-3)" data-signout>Sign Out</button></p>
      </div>
    </div>`;

  const form = root.querySelector("#newpass");
  const errorBox = form.querySelector(".form-error");
  root.querySelector("[data-signout]").addEventListener("click", () => sb.auth.signOut());
  form.password.focus();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorBox.hidden = true;
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      await saveNewPassword(form);
      me.must_change_password = false;
      toast("Password saved.");
      showApp();
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.hidden = false;
      btn.disabled = false;
    }
  });
}

function passwordFields() {
  return `
    <label class="field">New Password
      <input class="input" type="password" name="password" autocomplete="new-password" minlength="${MIN_PASSWORD}" required>
      <span class="hint">At least ${MIN_PASSWORD} characters.</span>
    </label>
    <label class="field">Type It Again
      <input class="input" type="password" name="confirm" autocomplete="new-password" required>
    </label>`;
}

function checkNewPassword(form) {
  if (form.password.value.length < MIN_PASSWORD) throw new Error(`Your password needs at least ${MIN_PASSWORD} characters.`);
  if (form.password.value !== form.confirm.value) throw new Error("The two passwords don't match.");
}

async function saveNewPassword(form) {
  checkNewPassword(form);
  const password = form.password.value;

  const { error } = await sb.auth.updateUser({ password });
  if (error) {
    throw new Error(/different/i.test(error.message)
      ? `Please choose a password different from ${me?.must_change_password ? "the temporary" : "your current"} one.`
      : error.message);
  }
  await sb.rpc("password_changed");
}

// ---------------------------------------------------------------------
// The app shell (sidebar + page)
// ---------------------------------------------------------------------
function showApp() {
  const nav = allowedPages().filter(([, p]) => !p.hidden)
    .map(([key, p]) => `<a href="#/${key}" data-page="${key}" data-hint="${esc(p.title)}">${p.icon}<span>${esc(p.title)}</span>${p.badge ? `<b class="count" data-badge="${p.badge}" hidden></b>` : ""}</a>`)
    .join("");
  const initials = (me.full_name || me.email).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  const rail = localStorage.getItem(RAIL_KEY) === "1";

  root.innerHTML = `
    <div class="app ${rail ? "rail" : ""}">
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-mark">${icons.brand}</div>
          <div class="brand-text"><strong>${brand.platform}</strong><span>${me.is_super_admin ? "Super Admin" : esc(ROLE_LABEL[me.role])}</span></div>
          <button type="button" class="side-toggle" data-side-toggle aria-label="${rail ? "Expand Menu" : "Collapse Menu"}" data-hint="${rail ? "Expand Menu" : "Collapse Menu"}">${icons.sidebar}</button>
        </div>
        ${me.is_super_admin ? `<label class="dept-switch"><span>Department</span>
          <select class="select" data-dept><option>${esc(brand.team)}</option></select></label>` : ""}
        <nav class="nav">${nav}</nav>
        <div class="sidebar-foot">
          <div class="me-row">
            <span class="avatar" aria-hidden="true">${esc(initials)}</span>
            <div class="me-text"><strong>${esc(me.full_name)}</strong><span>${esc(me.email)}</span></div>
            <button type="button" class="gear-btn" data-settings aria-haspopup="true" aria-expanded="false" aria-label="Settings" data-hint="Settings">${icons.gear}</button>
          </div>
          <div class="foot-pop" role="menu" hidden>
            <div class="foot-pop-head"><strong>${esc(me.full_name)}</strong><span>${esc(me.email)}</span></div>
            <button type="button" role="menuitem" data-changepass>${icons.lock} Change Password</button>
            ${me.role === "admin" ? `<button type="button" role="menuitem" data-orgsettings>${icons.gear} Organization Settings</button>` : ""}
            ${me.is_super_admin ? `<button type="button" role="menuitem" data-departments>${icons.people} Departments</button>` : ""}
            <hr>
            <button type="button" role="menuitem" data-signout>${icons.logout} Sign Out</button>
          </div>
        </div>
      </aside>
      <main id="page"></main>
    </div>`;

  // Collapse the menu to icons (remembered on this computer)
  const app = root.querySelector(".app");
  root.querySelector("[data-side-toggle]").addEventListener("click", (e) => {
    const on = app.classList.toggle("rail");
    localStorage.setItem(RAIL_KEY, on ? "1" : "0");
    const label = on ? "Expand Menu" : "Collapse Menu";
    e.currentTarget.setAttribute("aria-label", label);
    e.currentTarget.dataset.hint = label;
  });

  // Settings pop-up: Change Password, Organization Settings, Departments, Sign Out
  const gear = root.querySelector("[data-settings]");
  const pop = root.querySelector(".foot-pop");
  const setPop = (open) => { pop.hidden = !open; gear.setAttribute("aria-expanded", String(open)); gear.classList.toggle("on", open); };
  gear.addEventListener("click", (e) => { e.stopPropagation(); setPop(pop.hidden); });
  document.addEventListener("click", (e) => { if (!pop.hidden && !pop.contains(e.target)) setPop(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !pop.hidden) setPop(false); });
  pop.addEventListener("click", (e) => { if (e.target.closest("button")) setPop(false); });

  root.querySelector("[data-signout]").addEventListener("click", () => sb.auth.signOut());
  root.querySelector("[data-changepass]").addEventListener("click", changePassword);
  root.querySelector("[data-orgsettings]")?.addEventListener("click", orgSettings);
  root.querySelector("[data-departments]")?.addEventListener("click", openDepartments);
  if (me.is_super_admin) fillDepartmentSwitch();
  route();
}

// Super Admin: pick a department to work in
async function fillDepartmentSwitch() {
  const sel = root.querySelector("[data-dept]");
  let list = [];
  try { list = await loadDepartments(); } catch { return; }
  if (!sel?.isConnected || !list.length) return;
  sel.innerHTML = list.map((d) => `<option value="${d.id}"${d.is_current ? " selected" : ""}>${esc(d.name)}</option>`).join("")
    + '<option value="manage">Manage Departments…</option>';
  sel.addEventListener("change", () => {
    if (sel.value === "manage") {
      sel.value = list.find((d) => d.is_current)?.id ?? "";
      openDepartments();
    } else {
      sel.disabled = true;
      switchDepartment(sel.value);
    }
  });
}

function route() {
  if (!me || me.must_change_password) return;
  const main = document.getElementById("page");
  if (!main) return;

  // #/programs/<id>/<tab> → page "programs", params [id, tab]
  const pages = allowedPages();
  const [wanted, ...params] = location.hash.replace(/^#\//, "").split("/");
  const found = pages.find(([k]) => k === wanted);
  const [key, page] = found ?? pages[0];
  if (!found) history.replaceState(null, "", `#/${key}`);

  root.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.page === (page.navAs ?? key)));
  document.title = `${page.title} · ${brand.platform}`;
  page.render(main, { me, params: found ? params.map(decodeURIComponent) : [] });
  refreshBadges();
}
window.addEventListener("hashchange", route);
window.addEventListener("hub:messages-changed", () => refreshBadges());

// Sidebar counts for Trainer: uploads waiting for review, open messages
async function refreshBadges() {
  if (!STAFF.includes(me?.role)) return;
  const [{ count: pending }, { count: open }] = await Promise.all([
    sb.from("uploads").select("id", { count: "exact", head: true }).eq("status", "pending"),
    sb.from("message_threads").select("id", { count: "exact", head: true }).eq("status", "open"),
  ]);
  for (const [name, n] of [["review", pending], ["messages", open]]) {
    const el = root.querySelector(`[data-badge="${name}"]`);
    if (!el) continue;
    el.textContent = n ?? "";
    el.hidden = !n;
  }
}

function changePassword() {
  openModal({
    title: "Change Your Password",
    body: passwordFields(),
    submitLabel: "Save Password",
    onSubmit: async (form) => {
      await saveNewPassword(form);
      toast("Password changed.");
    },
  });
}

start();

// ---------------------------------------------------------------------
// Organization Settings (Admin): the names shown everywhere
// ---------------------------------------------------------------------
const BAD_NAME = /[<>"`\\]/;
function orgSettings() {
  openModal({
    title: "Organization Settings",
    saved: true,
    intro: me.is_super_admin
      ? "These names show on every screen and report in this department. The main department's names also show on the sign-in page and in the emails."
      : "These names show on every screen and report in this department.",
    body: `
      <label class="field">Platform Name <input class="input" name="platform" maxlength="60" value="${esc(brand.platform)}" required>
        <span class="hint">For example, RCM Academy Hub.</span></label>
      <label class="field">Organization Name <input class="input" name="org" maxlength="60" value="${esc(brand.org)}" required>
        <span class="hint">For example, HRC.</span></label>
      <label class="field">Department / Team Name <input class="input" name="team" maxlength="60" value="${esc(brand.team)}" required>
        <span class="hint">For example, Technical Training. Learners see it as "the Technical Training Team".</span></label>`,
    onSubmit: async (f) => {
      const v = { platform: f.platform.value.trim(), org: f.org.value.trim(), team: f.team.value.trim() };
      if (!v.platform || !v.org || !v.team) throw new Error("Please fill in all three names.");
      if (Object.values(v).some((x) => BAD_NAME.test(x))) throw new Error('Names can\'t contain < > " ` or \\.');
      const { error } = await sb.rpc("save_app_settings", { p_platform: v.platform, p_org: v.org, p_team: v.team });
      if (error) throw new Error(/function|schema cache/i.test(error.message) ? "Run database update 21 first." : error.message);
      Object.assign(brand, v);
      try { localStorage.setItem("brand", JSON.stringify([{ key: "platform_name", value: v.platform }, { key: "org_name", value: v.org }, { key: "team_name", value: v.team }])); } catch { /* storage blocked */ }
      toast("Organization settings saved.");
      showApp();
    },
  });
}
