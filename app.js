// Dialogue review app, list view: every line with its screenshot (core.js holds the text layout and
// the edit store shared with the phone view, mobile.js).
"use strict";

let flashTimer = null;
function flash(msg) {
  const m = $("#mode");
  m.textContent = msg;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(showMode, 4000);
}
function showMode() {
  $("#mode").textContent = modeText() + (state.lan.length ? ` · on a phone: ${state.lan[0]}` : "");
}

function updateCounts() {
  const shown = document.querySelectorAll(".card:not([hidden])").length;
  const edited = countEdited();
  $("#counts").innerHTML = `<b>${shown}</b> lines shown · <b>${edited}</b> edited` +
    (state.dirty && state.server ? ' · <span class="unsaved">unsaved changes</span>' : "");
  $("#save").classList.toggle("clean", !state.dirty);
}

// ---- cards ------------------------------------------------------------------------------------
function card(e) {
  const c = el("article", { class: "card", id: e.uid.replace(":", "_") });
  const shot = el("div", { class: "shot" });
  if (e.shot) {
    const img = el("img", { src: e.shot, loading: "lazy", alt: `Screenshot for ${e.uid}`, width: 512, height: 480 });
    img.addEventListener("click", () => { $("#lightbox img").src = e.shot; $("#lightbox").hidden = false; });
    shot.append(img);
  } else {
    shot.append(el("div", { class: "none", text: "No screenshot: the playtest never showed this line" }));
  }
  const meta = el("div", { class: "meta" },
    el("span", { class: "uid", text: e.uid }),
    el("span", { class: `badge ${e.status}`, text: e.status }),
    e.speaker ? el("span", { class: "speaker", text: e.speaker }) : null,
    e.stock ? el("span", { text: "stock reply" }) : null,
    e.stale ? el("span", { class: "stale", text: "screenshot is older than the text" }) : null);
  const ta = el("textarea", { spellcheck: "true", "aria-label": `English text for ${e.uid}` });
  ta.value = currentText(e);
  const canvas = el("canvas", { width: 144, height: 64 });
  const checks = el("div", { class: "checks" });
  const status = el("span", { class: "state" });
  const revert = el("button", { text: "Revert", type: "button" });
  const refresh = () => {
    const { lines, out } = checkText(ta.value);
    drawBox(canvas, lines);
    checks.replaceChildren(...out.map(([k, t]) => el("div", { class: k, text: t })));
    const ed = activeEdit(e);
    c.classList.toggle("edited", !!ed);
    revert.hidden = !ed;
    status.className = "state";
    if (ed && ed.base !== e.en) { status.className = "conflict"; status.textContent = CONFLICT; }
    else status.textContent = ed ? "edited" : "";
  };
  ta.addEventListener("input", () => { setEdit(e, ta.value); refresh(); });
  revert.addEventListener("click", () => { ta.value = e.text; setEdit(e, e.text); refresh(); });
  c._refresh = refresh;
  const body = el("div", { class: "body" }, meta, ta,
    el("div", { class: "preview" }, canvas, checks),
    el("div", { class: "actions" }, revert, status));
  if (e.notes.length) body.append(el("div", { class: "notes", text: e.notes.join("\n") }));
  const jp = el("details", {}, el("summary", { text: "Japanese" }), el("div", { class: "jp", text: e.jp }));
  body.append(jp);
  c.append(shot, body);
  c._entry = e;
  return c;
}

// an edit arrived from another tab or device: show it on its card
function synced(uid) {
  const c = document.getElementById(uid.replace(":", "_"));
  if (!c) return;
  const ta = c.querySelector("textarea");
  if (document.activeElement !== ta) ta.value = state.edits[uid].text;
  c._refresh();
}

// ---- list, filters ----------------------------------------------------------------------------
function render() {
  const list = $("#list");
  list.replaceChildren();
  let last = null;
  const seen = new IntersectionObserver((items) => {
    for (const it of items) if (it.isIntersecting) { it.target._refresh(); seen.unobserve(it.target); }
  }, { rootMargin: "600px" });
  for (const e of state.entries) {
    const k = stageKey(e);
    if (k !== last) {
      const h = el("h2", { class: "stage", id: `stage-${k}`, "data-stage": k },
        document.createTextNode(k === "none" ? "Lines without a screenshot" : `Stage ${k}`),
        el("small", { text: k === "none" ? "not reached by the playtest, or not shown in the dialogue box" : `password stage ${k} (docs/passwords.md)` }));
      list.append(h);
      last = k;
    }
    const c = card(e);
    list.append(c);
    seen.observe(c);
  }
  applyFilters();
}

function applyFilters() {
  const stage = $("#stage").value, status = $("#status").value;
  const q = $("#search").value.trim().toLowerCase();
  const editedOnly = $("#editedOnly").checked, showStock = $("#showStock").checked;
  const visibleStages = new Set();
  for (const c of document.querySelectorAll(".card")) {
    const e = c._entry;
    let show = true;
    if (stage && stageKey(e) !== stage) show = false;
    if (status && e.status !== status) show = false;
    if (!showStock && e.stock) show = false;
    if (editedOnly && !activeEdit(e)) show = false;
    if (show && q) {
      const hay = `${e.uid} ${e.speaker} ${currentText(e)} ${e.text} ${e.jp} ${e.notes.join(" ")}`.toLowerCase();
      show = hay.includes(q);
    }
    c.hidden = !show;
    if (show) visibleStages.add(stageKey(e));
  }
  for (const h of document.querySelectorAll("h2.stage")) h.hidden = !visibleStages.has(h.dataset.stage);
  let empty = $("#list .empty");
  if (!visibleStages.size && !empty) $("#list").append(el("p", { class: "empty", text: "No lines match these filters." }));
  if (visibleStages.size && empty) empty.remove();
  updateCounts();
}

function fillStageSelect() {
  const sel = $("#stage");
  sel.append(el("option", { value: "", text: "All stages" }));
  for (const k of new Set(state.entries.map(stageKey))) sel.append(el("option", { value: k, text: stageName(k) }));
}

// ---- start ------------------------------------------------------------------------------------
async function main() {
  ui.changed = updateCounts;
  ui.flash = flash;
  ui.synced = synced;
  const fileEdits = await loadAll();
  fillStageSelect();
  render();
  showMode();
  await startSync(fileEdits);

  for (const id of ["#stage", "#status", "#editedOnly", "#showStock"]) $(id).addEventListener("change", applyFilters);
  let t = null;
  $("#search").addEventListener("input", () => { clearTimeout(t); t = setTimeout(applyFilters, 200); });
  $("#save").addEventListener("click", save);
  $("#download").addEventListener("click", download);
  $("#load").addEventListener("change", async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    try { await loadEditsFile(f); render(); flash(`Loaded ${f.name}`); }
    catch (err) { flash(`Could not read ${f.name}`); console.error(err); }
    ev.target.value = "";
  });
  $("#lightbox").addEventListener("click", () => { $("#lightbox").hidden = true; });
  document.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") { ev.preventDefault(); save(); }
    if (ev.key === "Escape") $("#lightbox").hidden = true;
  });
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

main().catch((err) => {
  $("#list").replaceChildren(el("p", { class: "empty", text: `Could not load the data: ${err.message}. Run py tools/review.py data, then py tools/review.py serve.` }));
  console.error(err);
});
