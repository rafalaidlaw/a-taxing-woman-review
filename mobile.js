// Dialogue review app, phone view: one line at a time, the screenshot on top and its text below;
// arrows (hold to run), swipes on the screenshot, a slider and a stage menu move through the lines.
// core.js holds the edit store shared with the list view (app.js), so edits made here and on the
// computer all end up in review/edits.json.
"use strict";

const POS = "taxing-woman-review-mobile-pos";          // the line shown last (a position, not an edit)
const FILTERS = "taxing-woman-review-mobile-filters";  // the filter settings
const view = { list: [], i: 0, e: null };
const idOf = (uid) => uid.replace(":", "_");
const coarse = matchMedia("(pointer: coarse)").matches;

// ---- which lines -------------------------------------------------------------------------------
function filters() {
  return {
    stage: $("#fStage").value, status: $("#fStatus").value, q: $("#fSearch").value.trim().toLowerCase(),
    edited: $("#fEdited").checked, notes: $("#fNotes").checked, stock: $("#fStock").checked,
  };
}

function matches(e, f) {
  if (f.stage && stageKey(e) !== f.stage) return false;
  if (f.status && e.status !== f.status) return false;
  if (!f.stock && e.stock) return false;
  if (f.edited && !activeEdit(e)) return false;
  if (f.notes && !e.notes.length) return false;
  if (f.q && !`${e.uid} ${e.speaker} ${currentText(e)} ${e.text} ${e.jp} ${e.notes.join(" ")}`.toLowerCase().includes(f.q)) return false;
  return true;
}

// rebuild the list from the filters; stay on `uid`, or on the next matching line in story order
function rebuild(uid) {
  const f = filters();
  localStorage.setItem(FILTERS, JSON.stringify(f));
  view.list = state.entries.filter((e) => matches(e, f));
  let i = view.list.findIndex((e) => e.uid === uid);
  if (i < 0 && uid && state.byUid.has(uid)) {
    const g = state.byUid.get(uid)._i;
    i = view.list.findIndex((e) => e._i >= g);
    if (i < 0) i = view.list.length - 1;
  }
  const jump = $("#jump");
  jump.replaceChildren(...[...new Set(view.list.map(stageKey))].map((k) => el("option", { value: k, text: stageName(k) })));
  $("#scrub").max = Math.max(0, view.list.length - 1);
  drawTicks();
  show(Math.max(0, i));
}

// ---- one line ----------------------------------------------------------------------------------
function show(i) {
  const n = view.list.length, ta = $("#text");
  $("#loading").hidden = true;
  if (!n) {
    view.e = null;
    $("#shotImg").hidden = true;
    $("#noShot").hidden = false;
    $("#noShot").textContent = "No lines match these filters (☰ to change them)";
    $("#meta").replaceChildren();
    ta.value = ""; ta.disabled = true;
    $("#where").textContent = "0 lines";
    for (const id of ["#prev", "#next", "#scrub", "#jump"]) $(id).disabled = true;
    refresh();
    return;
  }
  i = Math.max(0, Math.min(n - 1, i));
  const e = view.list[i];
  view.i = i; view.e = e;
  const img = $("#shotImg");
  img.hidden = !e.shot;
  $("#noShot").hidden = !!e.shot;
  $("#noShot").textContent = "No screenshot: the playtest never showed this line";
  if (e.shot) { img.src = e.shot; img.alt = `Screenshot for ${e.uid}`; }
  const info = el("button", { class: `chip${e.notes.length ? " notes" : ""}`, type: "button", text: e.notes.length ? "Notes" : "Info" });
  info.addEventListener("click", openInfo);
  $("#meta").replaceChildren(...[
    el("span", { class: `badge ${e.status}`, text: e.status }),
    el("span", { class: "speaker", text: e.speaker || "(no name)" }),
    e.stock ? el("span", { text: "stock" }) : null,
    e.stale ? el("span", { class: "stale", text: "old shot" }) : null,
    el("span", { class: "grow" }), info].filter(Boolean));
  ta.disabled = false;
  ta.value = currentText(e);
  fitText();
  refresh();
  $("#where").textContent = `${stageName(stageKey(e))} · ${i + 1} / ${n}`;
  for (const id of ["#scrub", "#jump"]) $(id).disabled = false;
  $("#scrub").value = i;
  $("#jump").value = stageKey(e);
  $("#prev").disabled = i === 0;
  $("#next").disabled = i === n - 1;
  localStorage.setItem(POS, e.uid);
  history.replaceState(null, "", "#" + idOf(e.uid));
  for (const d of [1, 2, -1]) {                       // have the next screenshots ready
    const o = view.list[i + d];
    if (o && o.shot) new Image().src = o.shot;
  }
}

function refresh() {
  const e = view.e, ta = $("#text");
  const { lines, out } = checkText(e ? ta.value : " ");
  drawBox($("#preview"), e ? lines : []);
  $("#checks").replaceChildren(...(e ? out : []).map(([k, t]) => el("div", { class: k, text: t })));
  const ed = e && activeEdit(e);
  $("#app").classList.toggle("edited", !!ed);
  $("#revert").hidden = !ed;
  const conflict = !!ed && ed.base !== e.en;
  $("#conflict").hidden = !conflict;
  $("#conflict").textContent = conflict ? CONFLICT : "";
}

function fitText() {
  const ta = $("#text");
  ta.style.height = "auto";
  const line = parseFloat(getComputedStyle(ta).lineHeight) || 24;
  ta.style.height = `${Math.min(ta.scrollHeight + 2, line * 5 + 18)}px`;
}

function go(i) { if (view.list.length && i !== view.i) show(i); }
function step(d) { go(Math.max(0, Math.min(view.list.length - 1, view.i + d))); }

// ---- the slider --------------------------------------------------------------------------------
function drawTicks() {
  const n = view.list.length, box = $("#ticks");
  const marks = [];
  if (n > 1) {
    view.list.forEach((e, i) => {
      const left = `${(i / (n - 1)) * 100}%`;
      if (i > 0 && stageKey(e) !== stageKey(view.list[i - 1])) marks.push(el("span", { class: "stage", style: `left:${left}` }));
      if (activeEdit(e)) marks.push(el("span", { class: "edit", style: `left:${left}` }));
    });
  }
  box.replaceChildren(...marks);
}

let tipTimer = null;
function showTip() {
  const s = $("#scrub"), tip = $("#tip"), e = view.e;
  if (!e) return;
  clearTimeout(tipTimer);
  const n = view.list.length, thumb = 28;
  const x = (n > 1 ? view.i / (n - 1) : 0) * (s.clientWidth - thumb) + thumb / 2;
  tip.replaceChildren(el("b", { text: `${stageName(stageKey(e))} · ${view.i + 1}/${n}` }),
    el("span", { text: `${e.speaker ? e.speaker + ": " : ""}${currentText(e).replace(/\n/g, " ")}` }));
  tip.hidden = false;
  tip.style.left = `${Math.max(90, Math.min(s.clientWidth - 90, x))}px`;
}
function hideTip(ms = 700) { clearTimeout(tipTimer); tipTimer = setTimeout(() => { $("#tip").hidden = true; }, ms); }

// ---- arrows: tap = one line, hold = keep going ----------------------------------------------------
function holdButton(btn, d) {
  let wait = null, run = null;
  const stop = () => { clearTimeout(wait); clearInterval(run); };
  btn.addEventListener("pointerdown", (ev) => {
    if (ev.button > 0 || btn.disabled) return;
    ev.preventDefault();
    stop();
    step(d);
    wait = setTimeout(() => { run = setInterval(() => { step(d); if (btn.disabled) stop(); }, 80); }, 450);
  });
  for (const k of ["pointerup", "pointercancel", "pointerleave"]) btn.addEventListener(k, stop);
  btn.addEventListener("mousedown", (ev) => ev.preventDefault());                       // keep the keyboard up
  btn.addEventListener("touchstart", (ev) => ev.preventDefault(), { passive: false });   // (and no double tap zoom)
  btn.addEventListener("contextmenu", (ev) => ev.preventDefault());
  btn.addEventListener("click", (ev) => { if (ev.detail === 0) step(d); });               // Enter / Space
}

// swipe the screenshot: left = next, right = previous; a tap enlarges it
function swipes(area) {
  let x0 = null, y0 = 0;
  area.addEventListener("pointerdown", (ev) => { x0 = ev.clientX; y0 = ev.clientY; });
  area.addEventListener("pointercancel", () => { x0 = null; });
  area.addEventListener("pointerup", (ev) => {
    if (x0 === null) return;
    const dx = ev.clientX - x0, dy = ev.clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    else if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && view.e && view.e.shot) {
      $("#lightbox img").src = view.e.shot;
      $("#lightbox").hidden = false;
    }
  });
}

// ---- sheets ------------------------------------------------------------------------------------
function openInfo() {
  const e = view.e;
  if (!e) return;
  const ed = activeEdit(e);
  const rows = [
    ["Line", `${e.uid} (script/en/${e.file})`],
    ["Speaker", e.speaker || "(no name shown)"],
    ["Status", e.status + (e.stock ? " · stock reply" : "")],
  ];
  const body = [el("dl", {}, ...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })]))];
  if (e.stale) body.push(el("p", { class: "stale", text: "The screenshot is older than the script text." }));
  if (e.notes.length) body.push(el("div", { class: "notes", text: e.notes.join("\n") }));
  if (ed) body.push(el("h3", { text: "Script text (before your edit)" }), el("div", { class: "script", text: e.text }));
  body.push(el("h3", { text: "Japanese" }),
    el("div", { class: "jp", text: jpText(e.jp) }),
    el("a", { class: "listlink", href: `index.html?list#${idOf(e.uid)}`, text: "Show in the list view" }));
  $("#infoTitle").textContent = e.speaker || e.uid;
  $("#infoBody").replaceChildren(...body);
  $("#info").hidden = false;
}

// the Japanese without control codes: dictionary words {w:013|よしのくん} keep their text, {nl} = new line
function jpText(jp) {
  return jp.replace(/\{w:[^|{}]*\|([^{}]*)\}/g, "$1").replace(/\{nl\}/g, "\n").replace(/\{[^{}]*\}/g, "").trim();
}

function openSheet() { updateSheet(); $("#sheet").hidden = false; }
function updateSheet() {
  $("#fCount").textContent = `${view.list.length} lines to go through · ${countEdited()} edited in all`;
  $("#mode").textContent = modeText();
}

// ---- saving ------------------------------------------------------------------------------------
let tickTimer = null;
function changed() {
  const b = $("#saveState");
  let text, cls;
  if (!state.server) {                               // online (no server): Save downloads edits.json
    const n = browserOnly();
    text = n ? `${n} on phone only` : "Online";
    cls = n ? "local" : "";
  }
  else if (state.offline) { text = "Offline: on phone"; cls = "warn"; }
  else if (state.dirty) { text = "Saving…"; cls = "busy"; }
  else { text = "Saved"; cls = "ok"; }
  b.textContent = text;
  b.className = `savestate ${cls}`;
  if (!$("#sheet").hidden) updateSheet();
  clearTimeout(tickTimer);
  tickTimer = setTimeout(drawTicks, 600);
}

let toastTimer = null;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

function synced(uid) {
  if (!view.e || view.e.uid !== uid) return;
  const ta = $("#text");
  if (document.activeElement !== ta) { ta.value = state.edits[uid].text; fitText(); }
  refresh();
}

// ---- the screen --------------------------------------------------------------------------------
// keep the layout inside what is visible, also with the on-screen keyboard up (iOS doesn't resize)
function fitViewport() {
  const vv = window.visualViewport;
  if (vv && vv.scale > 1.01) return;                  // pinch-zoomed: leave the layout alone
  const root = document.documentElement.style;
  root.setProperty("--vh", `${vv ? vv.height : window.innerHeight}px`);
  root.setProperty("--vtop", `${vv ? vv.offsetTop : 0}px`);
}

async function main() {
  ui.changed = changed;
  ui.flash = toast;
  ui.synced = synced;
  document.body.append(el("div", { id: "toast", class: "toast", hidden: "" }));
  fitViewport();
  window.visualViewport?.addEventListener("resize", fitViewport);
  window.visualViewport?.addEventListener("scroll", fitViewport);
  window.addEventListener("resize", fitViewport);

  const fileEdits = await loadAll();
  state.entries.forEach((e, i) => { e._i = i; });
  const sel = $("#fStage");
  sel.append(el("option", { value: "", text: "All stages" }));
  for (const k of new Set(state.entries.map(stageKey))) sel.append(el("option", { value: k, text: stageName(k) }));
  try {
    const f = JSON.parse(localStorage.getItem(FILTERS) || "{}");
    if ([...sel.options].some((o) => o.value === f.stage)) sel.value = f.stage || "";
    $("#fStatus").value = f.status || "";
    $("#fSearch").value = f.q || "";
    $("#fEdited").checked = !!f.edited;
    $("#fNotes").checked = !!f.notes;
    $("#fStock").checked = !!f.stock;
  } catch { /* defaults */ }
  const fromHash = location.hash.slice(1).replace("_", ":");
  rebuild(state.byUid.has(fromHash) ? fromHash : localStorage.getItem(POS));
  changed();
  await startSync(fileEdits);

  const ta = $("#text");
  ta.addEventListener("input", () => { if (!view.e) return; setEdit(view.e, ta.value); fitText(); refresh(); });
  if (coarse) {                                       // keyboard up: room for the screenshot
    ta.addEventListener("focus", () => document.body.classList.add("typing"));
    ta.addEventListener("blur", () => { document.body.classList.remove("typing"); window.scrollTo(0, 0); });
  }
  $("#revert").addEventListener("click", () => { const e = view.e; ta.value = e.text; setEdit(e, e.text); fitText(); refresh(); });
  holdButton($("#prev"), -1);
  holdButton($("#next"), 1);
  swipes($("#shot"));

  const scrub = $("#scrub");
  let pending = false;
  scrub.addEventListener("input", () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; go(+scrub.value); showTip(); });
  });
  scrub.addEventListener("change", () => hideTip());
  scrub.addEventListener("pointerup", () => hideTip());
  $("#jump").addEventListener("change", (ev) => {
    const i = view.list.findIndex((e) => stageKey(e) === ev.target.value);
    if (i >= 0) { go(i); showTip(); hideTip(1500); }
  });

  $("#menuBtn").addEventListener("click", openSheet);
  $("#sheetClose").addEventListener("click", () => { $("#sheet").hidden = true; });
  $("#infoClose").addEventListener("click", () => { $("#info").hidden = true; });
  for (const id of ["#sheet", "#info"]) $(id).addEventListener("click", (ev) => { if (ev.target === ev.currentTarget) ev.currentTarget.hidden = true; });
  for (const id of ["#fStage", "#fStatus", "#fEdited", "#fNotes", "#fStock"]) $(id).addEventListener("change", () => { rebuild(view.e?.uid); updateSheet(); });
  let qt = null;
  $("#fSearch").addEventListener("input", () => { clearTimeout(qt); qt = setTimeout(() => { rebuild(view.e?.uid); updateSheet(); }, 250); });
  $("#saveState").addEventListener("click", save);
  $("#saveNow").addEventListener("click", save);
  $("#download").addEventListener("click", download);
  $("#load").addEventListener("change", async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    try { await loadEditsFile(f); rebuild(view.e?.uid); toast(`Loaded ${f.name}`); }
    catch (err) { toast(`Could not read ${f.name}`); console.error(err); }
    ev.target.value = "";
  });
  $("#lightbox").addEventListener("click", () => { $("#lightbox").hidden = true; });
  document.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") { ev.preventDefault(); save(); return; }
    if (ev.key === "Escape") { for (const id of ["#lightbox", "#sheet", "#info"]) $(id).hidden = true; return; }
    const typing = /^(TEXTAREA|INPUT|SELECT)$/.test(ev.target.tagName);
    const d = { ArrowLeft: -1, ArrowRight: 1, PageUp: -10, PageDown: 10 }[ev.key];
    if (d && (!typing || ev.altKey)) { ev.preventDefault(); step(d); }
  });
}

main().catch((err) => {
  $("#loading").textContent = `Could not load the data: ${err.message}. Run py tools/review.py data, then py tools/review.py serve.`;
  console.error(err);
});
