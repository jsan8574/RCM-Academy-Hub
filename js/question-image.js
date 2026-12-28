// Images in assessment questions.
// Trainers: pick a picture, black out patient information (PHI), confirm, use it. The boxes are
// drawn into the picture here in the browser, so only the blacked-out copy is ever uploaded
// (re-saving also drops hidden details such as location or camera data).
// Everyone else: private images, opened with links that expire.
import { sb } from "./supabase.js";
import { esc, icons, openModal } from "./ui.js";

const BUCKET = "question-images";
const MAX_SIDE = 2000;             // enough to read a full-page form
const MAX_BYTES = 2 * 1024 * 1024; // same as the storage limit
const TYPES = ["image/png", "image/jpeg", "image/webp"];
const LINK_SECONDS = 3600;

const needsUpdate = (error) => /bucket not found|image_path/i.test(error?.message ?? "");
export const imageProblem = (error) => (needsUpdate(error) ? new Error("Run database update 41 first.") : error);

// ---------------------------------------------------------------------
// Showing images
// ---------------------------------------------------------------------
const links = new Map();   // path → { url, until }

export const imageHtml = (path, label = "Image for this question") => (path ? `
  <figure class="q-img" data-qimg="${esc(path)}">
    <img alt="${esc(label)}" draggable="false" hidden>
    <span class="q-img-note muted small">Loading image…</span>
    <button type="button" class="text-btn" data-qimg-size hidden>${icons.expand} <span>Enlarge</span></button>
  </figure>` : "");

// Fills in every image under `root` that isn't showing yet
export async function showImages(root) {
  const figures = [...root.querySelectorAll("[data-qimg]:not(.ready)")];
  if (!figures.length) return;
  const missing = [...new Set(figures.map((f) => f.dataset.qimg))].filter((p) => !(links.get(p)?.until > Date.now()));
  if (missing.length) {
    const { data } = await sb.storage.from(BUCKET).createSignedUrls(missing, LINK_SECONDS).then((r) => r, () => ({ data: null }));
    (data ?? []).forEach((d) => { if (d.signedUrl) links.set(d.path, { url: d.signedUrl, until: Date.now() + (LINK_SECONDS - 300) * 1000 }); });
  }
  for (const fig of figures) {
    const img = fig.querySelector("img"), note = fig.querySelector(".q-img-note");
    const failed = () => {
      links.delete(fig.dataset.qimg);
      note.innerHTML = 'The image didn\'t load. <button type="button" class="link-btn dark" data-qimg-retry>Try Again</button>';
      note.hidden = false;
      img.hidden = true;
    };
    const url = links.get(fig.dataset.qimg)?.url;
    if (!url) { failed(); continue; }
    img.onload = () => {
      fig.classList.add("ready");
      note.hidden = true;
      img.hidden = false;
      img.style.setProperty("--nw", `${img.naturalWidth}px`);
      // Enlarge only helps when the picture is bigger than the space it's in
      fig.querySelector("[data-qimg-size]").hidden = img.naturalWidth <= img.clientWidth + 8;
    };
    img.onerror = failed;
    img.src = url;
  }
}

// Enlarge in place (no pop-up: closing one with Esc would leave full screen in a Secure Test)
document.addEventListener("click", (e) => {
  const size = e.target.closest("[data-qimg-size], .q-img.ready img");
  const fig = e.target.closest(".q-img");
  if (e.target.closest("[data-qimg-retry]")) {
    fig.querySelector(".q-img-note").textContent = "Loading image…";
    showImages(fig.parentElement);
    return;
  }
  if (!size || !fig) return;
  const btn = fig.querySelector("[data-qimg-size]");
  if (btn.hidden) return;
  const big = fig.classList.toggle("big");
  btn.innerHTML = `${big ? icons.collapse : icons.expand} <span>${big ? "Make Smaller" : "Enlarge"}</span>`;
});

// For the answers PDF: path → { data, w, h }
export async function imageData(paths) {
  const out = {};
  await Promise.all([...new Set(paths.filter(Boolean))].map(async (path) => {
    const { data: blob } = await sb.storage.from(BUCKET).download(path);
    if (!blob) return;
    const img = await openPicture(blob);
    out[path] = { w: img.naturalWidth, h: img.naturalHeight, data: await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); }) };
    URL.revokeObjectURL(img.src);
  }));
  return out;
}

// ---------------------------------------------------------------------
// Saving and deleting
// ---------------------------------------------------------------------
export async function uploadImage(departmentId, blob) {
  const path = `${departmentId}/${crypto.randomUUID()}.jpg`;
  const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg" });
  if (error) throw imageProblem(error);
  return path;
}

// The database refuses to delete an image that another question still uses, so this is always safe
export async function removeImages(paths) {
  const list = [...new Set(paths.filter(Boolean))];
  if (list.length) await sb.storage.from(BUCKET).remove(list).catch(() => {});
}

export async function imagesInSteps(stepIds) {
  if (!stepIds.length) return [];
  const { data } = await sb.from("assessment_questions").select("image_path").in("step_id", stepIds).not("image_path", "is", null);
  return (data ?? []).map((q) => q.image_path);
}

// ---------------------------------------------------------------------
// Black out patient information
// ---------------------------------------------------------------------
async function openPicture(blob) {
  const img = new Image();
  img.src = URL.createObjectURL(blob);
  try { await img.decode(); } catch { URL.revokeObjectURL(img.src); throw new Error("That picture couldn't be opened. Please use a PNG or JPG file."); }
  return img;
}

// The picture with solid boxes, as a new JPG
async function burnIn(img, boxes) {
  let side = MAX_SIDE;
  for (const quality of [0.9, 0.8, 0.7, 0.6]) {
    const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    g.fillStyle = "#000";
    // Round outwards, so no edge of what was covered shows through
    for (const b of boxes) {
      const x = Math.floor(b.x * k) - 1, y = Math.floor(b.y * k) - 1;
      g.fillRect(x, y, Math.ceil((b.x + b.w) * k) + 1 - x, Math.ceil((b.y + b.h) * k) + 1 - y);
    }
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", quality));
    if (blob && blob.size <= MAX_BYTES) return blob;
    side = Math.round(side * 0.85);
  }
  throw new Error("This picture is too large. Please crop it and try again.");
}

// Opens the redaction pop-up for a file, or for an image already in use (a path or a not-yet-saved copy).
// onUse gets the blacked-out picture as { blob, url }.
export async function redactImage(source, onUse) {
  let file = source;
  if (typeof source === "string") {
    const { data, error } = await sb.storage.from(BUCKET).download(source);
    if (error) throw imageProblem(error);
    file = data;
  } else if (source instanceof File && !TYPES.includes(source.type)) {
    throw new Error("Please choose a PNG or JPG picture.");
  }
  const img = await openPicture(file);
  const boxes = [];
  let drag = null;

  const { form } = openModal({
    title: "Black Out Patient Information",
    intro: "Drag over anything that could identify a patient. It is covered permanently, and the original picture never leaves your computer.",
    wide: true,
    body: `
      <div class="redact-tools">
        <button type="button" class="text-btn" data-undo disabled>${icons.back} Undo</button>
        <button type="button" class="text-btn" data-clear disabled>${icons.x} Clear All</button>
        <span class="muted small" data-count></span>
      </div>
      <div class="redact-view"><canvas aria-label="Picture to black out"></canvas></div>
      <div class="notice"><b>Look for:</b> names, dates of birth, MRN, account, claim and policy numbers, SSN, addresses, phone numbers, emails, dates of service, faces and barcodes.</div>
      <label class="check redact-ok"><input type="checkbox" name="phi"> I checked the whole picture. No patient information can be seen.</label>`,
    submitLabel: "Use Image",
    onSubmit: async (f) => {
      if (!f.phi.checked) throw new Error("Check the picture, then tick the box to confirm no patient information can be seen.");
      const blob = await burnIn(img, boxes);
      onUse({ blob, url: URL.createObjectURL(blob) });
      URL.revokeObjectURL(img.src);
    },
  });
  form.classList.add("redact");
  form.querySelector("[data-expand]").click();   // start large: small print has to be readable

  const canvas = form.querySelector("canvas");
  const g = canvas.getContext("2d");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const undo = form.querySelector("[data-undo]"), clear = form.querySelector("[data-clear]");
  const draw = () => {
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0);
    g.fillStyle = "#000";
    for (const b of drag ? [...boxes, boxOf(drag)] : boxes) g.fillRect(b.x, b.y, b.w, b.h);
    undo.disabled = clear.disabled = !boxes.length;
    form.querySelector("[data-count]").textContent = boxes.length ? `${boxes.length} area${boxes.length === 1 ? "" : "s"} blacked out` : "Nothing blacked out yet";
  };
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return [Math.max(0, Math.min(canvas.width, (e.clientX - r.left) * canvas.width / r.width)),
      Math.max(0, Math.min(canvas.height, (e.clientY - r.top) * canvas.height / r.height))];
  };
  const boxOf = (d) => ({ x: Math.min(d.x1, d.x2), y: Math.min(d.y1, d.y2), w: Math.abs(d.x2 - d.x1), h: Math.abs(d.y2 - d.y1) });
  // Changing the picture means it has to be checked again
  const changed = () => { form.phi.checked = false; draw(); };
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const [x, y] = at(e);
    drag = { x1: x, y1: y, x2: x, y2: y };
  });
  canvas.addEventListener("pointermove", (e) => { if (drag) { [drag.x2, drag.y2] = at(e); draw(); } });
  canvas.addEventListener("pointerup", (e) => {
    if (!drag) return;
    [drag.x2, drag.y2] = at(e);
    const b = boxOf(drag);
    drag = null;
    const min = 4 * canvas.width / canvas.getBoundingClientRect().width;   // ignore plain clicks
    if (b.w >= min && b.h >= min) { boxes.push(b); changed(); } else draw();
  });
  canvas.addEventListener("pointercancel", () => { drag = null; draw(); });
  undo.addEventListener("click", () => { boxes.pop(); changed(); });
  clear.addEventListener("click", () => { boxes.length = 0; changed(); });
  draw();
}
