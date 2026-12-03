// Dialogue review app, shared by its two views: index.html (every line in a list, app.js) and
// mobile.html (one line at a time, mobile.js). See tools/review.py. Static: works from
// `py tools/review.py serve` (edits save to review/edits.json as you type) and from any static host
// such as GitHub Pages (edits stay in this browser; Save downloads edits.json).
"use strict";

const WIDTH = 16, HEIGHT = 6;                        // tools/textfmt.py: dialogue box columns, lines
const NORM = [["...", "…"], ["’", "'"], ["‘", "'"], ["“", '"'], ["”", '"']];   // textfmt Encoder.norm
// Never rename this key or change the {uid: {text, base, t}} format: it holds edits not yet saved.
const STORE = "taxing-woman-review-edits";

const state = {
  entries: [], byUid: new Map(), font: {}, sheet: null,
  edits: {},                // uid -> {text, base, t}; a record equal to the script text = reverted
  applied: {},              // uid -> t of the newest edit written into script/en (review/applied.json)
  dirty: false,             // edits not yet written to review/edits.json (local server mode)
  rev: 0,                   // bumped on every edit: a save only counts for the edits it carried
  offline: false,           // the last save could not reach the local server
  server: false,
  lan: [],                  // the app's addresses on this network, for a phone (serve --lan)
  fileEdits: {},            // review/edits.json as loaded (online: the edits published with the site)
};
// what the view does when edits change; app.js and mobile.js fill these in
const ui = { changed() {}, flash() {}, synced(uid) {} };
const $ = (s) => document.querySelector(s);

// ---- text layout (same rules as tools/textfmt.py layout) ------------------------------------
function norm(s) { for (const [a, b] of NORM) s = s.split(a).join(b); return s; }

function wrap(text) {
  const lines = [""];
  let col = 0;
  const newline = () => { lines.push(""); col = 0; };
  norm(text).split("\n").forEach((para, i) => {
    if (i > 0) newline();
    let pendingSpace = false;
    for (let piece of para.split(/( +)/)) {
      if (!piece) continue;
      if (piece.startsWith(" ")) { pendingSpace = col > 0; continue; }
      let gap = pendingSpace ? 1 : 0;
      if (col > 0 && col + gap + piece.length > WIDTH) { newline(); gap = 0; }
      if (gap) { lines[lines.length - 1] += " "; col += 1; }
      while (piece.length > WIDTH - col) {           // very long word: split after a hyphen if possible
        let take = WIDTH - col;
        const hy = piece.lastIndexOf("-", take - 1);
        if (hy > 0) take = hy + 1;
        lines[lines.length - 1] += piece.slice(0, take);
        piece = piece.slice(take);
        newline();
      }
      lines[lines.length - 1] += piece;
      col += piece.length;
      pendingSpace = false;
    }
  });
  return lines;
}

function drawBox(canvas, lines) {
  const pad = 8, w = WIDTH * 8 + pad * 2, h = HEIGHT * 8 + pad * 2;
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext("2d");
  g.imageSmoothingEnabled = false;
  g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
  g.strokeStyle = "#bcbcbc"; g.lineWidth = 2; g.strokeRect(2, 2, w - 4, h - 4);
  lines.slice(0, HEIGHT).forEach((line, r) => {
    [...line].forEach((ch, c) => {
      const x = pad + c * 8, y = pad + r * 8;
      const code = state.font[ch];
      if (ch === " ") return;
      if (code === undefined || !state.sheet) { g.fillStyle = "#ff5252"; g.fillRect(x + 1, y + 1, 6, 6); return; }
      const n = code - 0x80;
      g.drawImage(state.sheet, (n % 16) * 8, Math.floor(n / 16) * 8, 8, 8, x, y, 8, 8);
    });
  });
}

function checkText(text) {
  const lines = wrap(text);
  const unknown = [...new Set([...norm(text).replace(/\n/g, "")].filter((c) => c !== " " && state.font[c] === undefined))];
  const out = [];
  if (!text.trim()) out.push(["bad", "Empty line: the game would show nothing here."]);
  if (unknown.length) out.push(["bad", `Not in the game font: ${unknown.join(" ")}`]);
  if (lines.length > HEIGHT) out.push(["bad", `${lines.length} lines: more than one box (${HEIGHT} lines); the game adds a page break.`]);
  else out.push(["ok", `${lines.length} of ${HEIGHT} lines`]);
  return { lines, out };
}

const CONFLICT = "This line changed in the script after you edited it. Your text is kept; Claude checks it with you before applying.";

// ---- edits ------------------------------------------------------------------------------------
// Edits are only ever merged (per line, the newest wins), never replaced wholesale: this browser's
// storage, review/edits.json, other open tabs and other devices all keep every edit until review.py
// apply has written it into the script (review/applied.json then retires it everywhere).
function activeEdit(e) { const ed = state.edits[e.uid]; return ed && ed.text !== e.text ? ed : null; }
function currentText(e) { const ed = state.edits[e.uid]; return ed ? ed.text : e.text; }

function setEdit(e, text) {
  if (text === e.text && !state.edits[e.uid]) return;
  state.edits[e.uid] = { text, base: e.en, t: Date.now() };     // back to the script text = a revert
  state.dirty = true;
  state.rev++;
  persistLocal();
  autosave();
  ui.changed();
}

function retired(uid, ed) { return state.applied[uid] !== undefined && (ed.t || 0) <= state.applied[uid]; }

function mergeEdits(...sources) {
  const out = {};
  for (const src of sources) {
    for (const [uid, ed] of Object.entries(src || {})) {
      if (!ed || typeof ed.text !== "string" || retired(uid, ed)) continue;
      if (!out[uid] || (ed.t || 0) > (out[uid].t || 0)) out[uid] = ed;
    }
  }
  return out;
}

function storedEdits() {
  try { return JSON.parse(localStorage.getItem(STORE) || "{}"); } catch { return {}; }
}
// everything this browser knows: this tab plus what other tabs stored
function allEdits() { return mergeEdits(storedEdits(), state.edits); }

let localTimer = null;
function writeLocal() { clearTimeout(localTimer); localStorage.setItem(STORE, JSON.stringify(allEdits())); }
function persistLocal() { clearTimeout(localTimer); localTimer = setTimeout(writeLocal, 250); }

let autoTimer = null;
function autosave() {
  if (!state.server) return;
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => post(false), 1500);
}

async function post(manual, leaving = false) {
  clearTimeout(autoTimer);
  writeLocal();
  const rev = state.rev, body = JSON.stringify(allEdits());
  try {
    // leaving: the page is being hidden (phone: app switch, screen off); keepalive lets the save finish
    const r = await fetch("api/edits", { method: "POST", headers: { "Content-Type": "application/json" }, body,
      keepalive: leaving && body.length < 60000 });
    if (!r.ok) throw new Error(await r.text());
    if (state.rev === rev) state.dirty = false;      // else: typed during the save; the next autosave has it
    state.offline = false;
    if (manual) ui.flash(`Saved ${countEdited()} edited lines to review/edits.json`);
  } catch (err) {
    state.offline = true;
    ui.flash("Could not reach the local server: edits are kept in this browser. Use Download edits.");
    console.error(err);
  }
  ui.changed();
}

async function save() {
  writeLocal();
  if (!state.server) { download(); return; }
  await post(true);
}

// edits from elsewhere (another tab's storage, or edits.json saved from another device): newer ones win
function mergeIn(src) {
  for (const [uid, ed] of Object.entries(mergeEdits(src))) {
    const mine = state.edits[uid];
    if (mine && (mine.t || 0) >= (ed.t || 0)) continue;
    state.edits[uid] = ed;
    ui.synced(uid);
  }
  ui.changed();
}
function syncFromStorage() { mergeIn(storedEdits()); }
async function pullServer() {
  if (!state.server || document.hidden) return;
  try { mergeIn(await getJSON("edits.json")); } catch { /* nothing saved yet, or the server stopped */ }
}

function download() {
  const blob = new Blob([JSON.stringify(allEdits(), null, 1) + "\n"], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "edits.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  if (!state.server) state.dirty = false;
  ui.changed();
}

async function loadEditsFile(f) {
  state.edits = mergeEdits(state.edits, JSON.parse(await f.text()));
  state.dirty = true;
  state.rev++;
  writeLocal();
  autosave();
}

// edits made in this browser that review/edits.json doesn't have (online: they exist only here)
function browserOnly() {
  return Object.entries(state.edits).filter(([u, ed]) => (state.fileEdits[u] || {}).t !== ed.t).length;
}

function countEdited() {
  return Object.entries(state.edits).filter(([uid, ed]) => { const e = state.byUid.get(uid); return !e || ed.text !== e.text; }).length;
}

function modeText() {
  return state.server ? "Local: edits save automatically to review/edits.json" : "Hosted: edits stay in this browser; Save downloads edits.json";
}

// ---- helpers ----------------------------------------------------------------------------------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v);
  }
  for (const k of kids) if (k) n.append(k);
  return n;
}

function stageKey(e) { return e.stage === null ? "none" : String(e.stage); }
function stageName(k) { return k === "none" ? "No screenshot" : `Stage ${k}`; }

async function getJSON(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

// ---- start ------------------------------------------------------------------------------------
// Loads the data and every saved edit; returns the edits found in review/edits.json (for startSync).
async function loadAll() {
  const [data, font] = await Promise.all([getJSON("data/dialogue.json"), getJSON("data/font.json")]);
  state.font = font;
  state.entries = data.entries.filter((e) => e.text.trim());
  for (const e of state.entries) state.byUid.set(e.uid, e);
  state.sheet = await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = "font.png"; });
  try {
    const r = await fetch("api/ping", { cache: "no-store" });
    state.server = r.ok;
    if (r.ok) state.lan = (await r.json()).lan || [];
  } catch { state.server = false; }
  try { state.applied = await getJSON("applied.json"); } catch { /* nothing applied yet */ }
  let fileEdits = {};
  try { fileEdits = await getJSON("edits.json"); } catch { /* none saved yet */ }
  state.fileEdits = mergeEdits(fileEdits);
  state.edits = mergeEdits(fileEdits, storedEdits());
  writeLocal();                                    // (drops edits already applied to the script)
  return fileEdits;
}

// Call once the view is drawn.
async function startSync(fileEdits) {
  window.addEventListener("storage", (ev) => { if (ev.key === STORE) syncFromStorage(); });
  window.addEventListener("pagehide", writeLocal);
  window.addEventListener("beforeunload", (ev) => { if (state.dirty && state.server) { ev.preventDefault(); ev.returnValue = ""; } });
  // phones rarely fire pagehide/beforeunload: save when the page is hidden, catch up when it is back
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { writeLocal(); if (state.dirty && state.server) post(false, true); }
    else pullServer();
  });
  setInterval(pullServer, 30000);
  // edits only this browser has (typed while the server was down, or in an older tab): save them now
  const file = mergeEdits(fileEdits);
  if (state.server && Object.entries(state.edits).some(([u, ed]) => !file[u] || file[u].t !== ed.t)) {
    state.dirty = true;
    await post(false);
  }
}
