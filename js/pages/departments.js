// Departments (Super Admin): each department has its own people, programs, projects and names.
// The Super Admin adds departments (each with its own Admin) and switches between them.
import { sb, manageAccount } from "../supabase.js";
import { esc, toast, openModal, brand } from "../ui.js";
import { passwordField, wireGenerate, showCredentials } from "./people.js";

export async function loadDepartments() {
  const { data, error } = await sb.rpc("department_list");
  if (error) throw new Error(/function|schema cache/i.test(error.message) ? "Run database update 24 first." : error.message);
  return data ?? [];
}

// Go to another department: everything reloads with that department's data
export async function switchDepartment(id) {
  const { error } = await sb.rpc("switch_department", { p_department: id });
  if (error) { toast(error.message); return; }
  try { localStorage.removeItem("brand"); } catch { /* storage blocked */ }
  location.hash = "#/dashboard";
  location.reload();
}

export async function openDepartments() {
  const { form, close } = openModal({
    title: "Departments",
    intro: "Each department has its own people, programs, projects and names. Nothing is shared between them.",
    body: '<div data-list><div class="empty"><div>Loading…</div></div></div>',
    wide: true,
    submitLabel: "+ New Department",
    cancelLabel: "Close",
    onSubmit: () => { newDepartment(() => draw()); return false; },
  });
  const box = form.querySelector("[data-list]");
  let list = [];

  async function draw() {
    try { list = await loadDepartments(); } catch (err) {
      box.innerHTML = `<div class="empty"><div><strong>Couldn't Load Departments</strong>${esc(err.message)}</div></div>`;
      return;
    }
    box.innerHTML = `
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Department</th><th>Admin</th><th>People</th><th>Programs</th><th></th></tr></thead>
        <tbody>${list.map((d) => `
          <tr>
            <td><strong>${esc(d.name)}</strong>${d.is_current ? ' <span class="pill teal">You Are Here</span>' : ""}
              <div class="muted small">${esc(d.platform ?? "")}</div></td>
            <td>${d.admins.length
              ? d.admins.map((a) => `${esc(a.name)}<div class="muted small">${esc(a.email)}</div>`).join("")
              : d.is_main ? '<span class="muted">You (Super Admin)</span>' : '<span class="pill warn">Needs An Admin</span>'}</td>
            <td>${d.people}</td>
            <td>${d.programs}</td>
            <td class="actions">
              ${d.is_main || d.admins.length ? "" : `<button type="button" class="btn sm" data-admin="${d.id}">Add Admin</button>`}
              ${d.is_current ? "" : `<button type="button" class="btn sm primary" data-switch="${d.id}">Switch To</button>`}
            </td>
          </tr>`).join("")}</tbody>
      </table></div>`;
  }

  box.addEventListener("click", (e) => {
    const sw = e.target.closest("[data-switch]");
    if (sw) { sw.disabled = true; switchDepartment(sw.dataset.switch); return; }
    const ad = e.target.closest("[data-admin]");
    if (ad) {
      const d = list.find((x) => x.id === ad.dataset.admin);
      addAdmin(d, () => draw());
    }
  });
  draw();
  return close;
}

const adminFields = () => `
  <label class="field">Admin Full Name <input class="input" name="full_name" autocomplete="off" required></label>
  <label class="field">Admin Work Email <input class="input" type="email" name="email" autocomplete="off" required></label>
  ${passwordField()}`;

async function createAdmin(f, departmentId) {
  const person = { full_name: f.full_name.value.trim(), email: f.email.value.trim().toLowerCase(), role: "admin" };
  if (!person.full_name || !person.email) throw new Error("Please enter the Admin's name and email.");
  const password = f.password.value.trim();
  const { emailed } = await manageAccount({ action: "create", ...person, password, send_email: f.send_email.checked, department_id: departmentId });
  return { person, password, emailed };
}

function newDepartment(done) {
  let createdId = null;   // kept if the department saves but the Admin account doesn't, so a retry doesn't add it twice
  const { form } = openModal({
    title: "New Department",
    intro: "Every department needs an Admin. They manage its people and programs.",
    body: `
      <label class="field">Department Name <input class="input" name="name" maxlength="60" required>
        <span class="hint">For example, Quality Assurance.</span></label>
      <label class="field">Platform Name <input class="input" name="platform" maxlength="60">
        <span class="hint">Optional. What its people see as the platform's name. Leave blank to use ${esc(brand.platform)}.</span></label>
      ${adminFields()}`,
    submitLabel: "Add Department",
    onSubmit: async (f) => {
      const name = f.name.value.trim();
      if (!name) throw new Error("Please enter the department name.");
      if (!f.full_name.value.trim() || !f.email.value.trim()) throw new Error("Please enter the Admin's name and email.");
      if (!createdId) {
        const { data, error } = await sb.rpc("create_department", { p_name: name, p_platform: f.platform.value.trim() || null });
        if (error) throw new Error(error.message);
        createdId = data;
        f.name.disabled = f.platform.disabled = true;
        done();
      }
      let made;
      try { made = await createAdmin(f, createdId); } catch (err) {
        throw new Error(`The department was added, but its Admin account wasn't: ${err.message}`);
      }
      toast(`${name} added.`);
      done();
      showCredentials(made.person, made.password, made.emailed);
    },
  });
  wireGenerate(form);
}

function addAdmin(d, done) {
  const { form } = openModal({
    title: `Add Admin: ${d.name}`,
    body: adminFields(),
    submitLabel: "Create Account",
    onSubmit: async (f) => {
      const made = await createAdmin(f, d.id);
      toast(`${made.person.full_name} is now ${d.name}'s Admin.`);
      done();
      showCredentials(made.person, made.password, made.emailed);
    },
  });
  wireGenerate(form);
}
