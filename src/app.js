// UI of the Confirmation Tool. Everything runs locally in the browser.
import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { zipSync, unzipSync, strToU8 } from 'fflate';
import {
  processDocument, ANCHORS, ALIASES, parseDate, fmtDate, isoLocal, normalizeRequestType, outputName, TOOL_VERSION, readCertificate,
  FIRST_ACTIVITIES, LAST_ACTIVITIES, verifyExamList, autoCheck, KNOWN_LECTURE_STARTS, retakePeriodFor, DEPARTMENTS,
} from './core.js';
import { ocrAvailable, ocrText } from './ocr.js';

// ---------------------------------------------------------------------------
// Boot: inline worker and font
// ---------------------------------------------------------------------------
const b64ToBytes = (b64) => { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
const workerBlob = new Blob([b64ToBytes(window.__PDFJS_WORKER_B64)], { type: 'text/javascript' });
pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(workerBlob);
const FONT_BYTES = b64ToBytes(window.__FONT_B64);
const mctx = document.createElement('canvas').getContext('2d');
mctx.font = '100px Arial, Helvetica, "Liberation Sans", sans-serif';
const measure = (s) => mctx.measureText(s).width;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const FIELDS = [
  ['id', 'Entry ID'], ['lastName', 'Family name'], ['firstName', 'First name(s)'], ['studentId', 'Student number (host university)'],
  ['homeId', 'Student ID at home university'], ['email', 'Email'], ['homeUni', 'Home university'], ['country', 'Country of home university'],
  ['programme', 'Study programme'], ['semester', 'Duration of stay'], ['acadYear', 'Academic year'], ['requestType', 'Request type'],
  ['arrival', 'Arrival date'], ['departure', 'Departure date'], ['expDeparture', 'Expected departure date'], ['fileName', 'File name in export'], ['status', 'Status in web form'], ['signedPdf', 'Signed PDF in web form'], ['screenshot', 'Exam list screenshot (file name)'], ['activityType', 'Type of first academic activity'], ['lastActivity', 'Type of last academic activity'], ['department', 'Department at TUM'], ['selfCheckCode', 'Self-check code'], ['noAnchors', 'Could not add anchors (web form)'], ['noAnchorsReason', 'Reason: no anchors'], ['comment', 'Comment'],
];
const DATE_FIELDS = ['arrival', 'departure', 'expDeparture'];
const SELECT_LABELS = {
  semester: { winter: 'Winter semester', summer: 'Summer semester', year: 'Academic year' },
  activityType: { ...FIRST_ACTIVITIES, other: 'Other' },
  lastActivity: { ...LAST_ACTIVITIES },
  department: { ...DEPARTMENTS },
};
const PROOF_RE = /\.(png|jpe?g|gif)$/i;
const GUESS = [
  ['department', /^department|department at|fachbereich|^abteilung/i],
  ['selfCheckCode', /self.?check|^selfcheckcode$/i],
  ['noAnchorsReason', /^noanchorsreason$|why .*anchors|reason.*anchors/i],
  ['noAnchors', /^noanchors$|could not add anchors|cannot add anchors/i],
  ['id', /^(id|entry ?id|#|_?id|record ?id)$/i],
  ['homeId', /home.*(id|number)|id.*home/i],
  ['studentId', /student ?number|matrikel|matr|tum.*(id|number)|student ?id/i],
  ['lastName', /family|surname|last ?name/i],
  ['firstName', /first ?name|given/i],
  ['email', /e-?mail/i],
  ['country', /country/i],
  ['homeUni', /home ?univ|sending|home institution|partner ?uni/i],
  ['programme', /programme|program|study|degree/i],
  ['acadYear', /academic ?year|^year$/i],
  ['semester', /duration|semester/i],
  ['requestType', /request|type/i],
  ['fileName', /form ?sheet|file|upload|attachment|pdf/i],
  ['activityType', /^activitytype$|type of (your )?first/i],
  ['lastActivity', /^lastactivity$|type of (your )?last/i],
  ['expDeparture', /approx|expected|^exp/i],
  ['arrival', /arrival/i],
  ['departure', /departure|last academic/i],
  ['comment', /comment/i],
  ['status', /^status$/i],
  ['signedPdf', /signed/i],
  ['screenshot', /screenshot|exam ?list/i],
];

const DEFAULT_SETTINGS = {
  hostUni: '',
  erasmus: '',
  faculty: '',
  address: '',
  contact: '',
  phone: '',
  place: '',
  profiles: [{ name: '', position: '', pp: false, label: 'Responsible person' }],
  activeProfile: 0,
  stampDataUrl: '',
  stampWidthMm: 40,
  ownerPassword: '',
  lock: true,
  earliestDate: '',
  winterStart: '',
  lectureStarts: '',
  winterRetakeFrom: '03-29',
  summerRetakeFrom: '09-28',
  summerStart: '',
  requireExamProof: false,
  requireSelfCheckCode: false,
  autoCheck: false,
  requireFileNames: false,
  emlDrafts: false,
  department: '',
  requireSignature: false,
  mailSignature: '',
};

let settings = loadSettings();
let csv = { headers: [], rows: [], mapping: {}, defaultType: '' };
let entries = []; // {uid, record, file:{name, bytes}, result, checked}
let looseFiles = []; // PDFs not assigned
let looseProofs = []; // exam list screenshots not assigned
let uidCounter = 1;
let query = '';
let procDate = isoLocal(new Date()); // date of signature
let datePicked = false; // true after somebody chose the date by hand
let selected = null; // the entry or the unmatched file shown on the right
let includeUnreviewed = false; // export option
let unsaved = false; // approved PDFs that are not exported yet
let savedAs = ''; // name of the last export
let practice = null; // practice mode: keeps the real settings while sample data is open
// Digital signature: kept only in memory of this tab. Never stored, never exported.
let signer = null; // { p12: Uint8Array, passphrase, info }

function loadSettings() {
  try {
    const raw = localStorage.getItem('confirmation-tool-settings') || localStorage.getItem('tum-confirmation-tool-settings');
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch (e) { /* storage not available */ }
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
}
function saveSettings() {
  if (practice) return true; // sample settings are never stored
  try { localStorage.setItem('confirmation-tool-settings', JSON.stringify(settings)); return true; } catch (e) { return false; }
}

// ---------------------------------------------------------------------------
// Small DOM helper
// ---------------------------------------------------------------------------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const $ = (sel) => document.querySelector(sel);
let toastEl = null;
function toast(msg, action = null, ms = 3200) {
  if (toastEl) toastEl.remove();
  const t = h('div', { class: 'toast', role: 'status' }, h('span', {}, msg),
    action ? h('button', { onclick: () => { t.remove(); action[1](); } }, action[0]) : null);
  toastEl = t;
  document.body.append(t);
  const go = () => { if (t.matches(':hover, :focus-within')) { setTimeout(go, 1500); return; } t.remove(); if (toastEl === t) toastEl = null; };
  setTimeout(go, action ? Math.max(ms, 8000) : ms);
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast('Copied to clipboard'); }
  catch (e) {
    const ta = h('textarea', {}, t); document.body.append(ta); ta.select();
    try { document.execCommand('copy'); toast('Copied to clipboard'); } catch (e2) { toast('Copy failed'); }
    ta.remove();
  }
}
function download(name, bytes, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------
function parseCSV(text) {
  text = text.replace(/^\ufeff/, '');
  const sep = text.match(/^"?sep=(.)"?\r?\n/i); // hint line for Excel
  if (sep) text = text.slice(sep[0].length);
  // the separator of the first record; the ones inside quotes do not count
  const counts = { ',': 0, ';': 0, '\t': 0, '|': 0 }; let inQ = false;
  for (const c of text) { if (c === '"') inQ = !inQ; else if (!inQ && (c === '\n' || c === '\r')) break; else if (!inQ && c in counts) counts[c]++; }
  const delim = sep ? sep[1] : Object.entries(counts).sort((x, y) => y[1] - x[1])[0][0];
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && !cell.trim()) { q = true; cell = ''; } // a quote in the middle of a value is a normal character
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  const headers = (rows.shift() || []).map((x) => x.trim());
  return { headers, rows };
}

function guessMapping(headers) {
  const map = {};
  const used = new Set();
  for (const [field, re] of GUESS) {
    const idx = headers.findIndex((hd, i) => {
      if (used.has(i) || !re.test(hd)) return false;
      if ((field === 'arrival' || field === 'departure') && /form|sheet|file|upload|screenshot/i.test(hd)) return false;
      if (field === 'homeUni' && /country|id\b|number/i.test(hd)) return false;
      if (field === 'requestType' && /file|date/i.test(hd)) return false;
      if (field === 'fileName' && /signed|screenshot/i.test(hd)) return false;
      return true;
    });
    if (idx >= 0) { map[field] = idx; used.add(idx); }
  }
  return map;
}

function rowToRecord(row) {
  const r = {};
  for (const [field] of FIELDS) {
    const idx = csv.mapping[field];
    r[field] = idx === undefined || idx === '' ? '' : (row[idx] || '').trim();
  }
  const bad = {};
  for (const f of DATE_FIELDS) { const raw = r[f]; r[f] = parseDate(raw, csv.monthFirst); if (raw && !r[f]) bad[f] = raw; }
  if (Object.keys(bad).length) r.unreadable = bad; // for the team: this is no mistake of the student
  r.requestType = normalizeRequestType(r.requestType) || csv.defaultType || '';
  // short IDs of select fields (web form export) -> readable labels
  for (const [f, map] of Object.entries(SELECT_LABELS)) if (map[String(r[f]).toLowerCase()]) r[f] = map[String(r[f]).toLowerCase()];
  if (/^academic year/i.test(r.semester)) r.semester = SELECT_LABELS.semester.year;
  if (/^\d{4}$/.test(r.acadYear)) r.acadYear = `${r.acadYear}/${String((Number(r.acadYear) + 1) % 100).padStart(2, '0')}`;
  return r;
}

// Department filter: with a department in the settings, each team sees only its own entries
let otherDept = 0;
const deptOf = (r) => { const t = String(r.department || '').trim().toLowerCase(); for (const [k, l] of Object.entries(DEPARTMENTS)) if (t === k || t === l.toLowerCase()) return k; return t; };
let parked = []; // entries of the export without work for the team: signed, or sent back and not corrected yet
const isWaiting = (r) => String(r.status || '').trim().toLowerCase() === 'rejected';
/** Is the export written with the month first (10/31/2026)? Only if a day shows it and no other date speaks against it. */
function monthFirst(rows, map) {
  const d = rows.flatMap((row) => DATE_FIELDS.map((f) => /^(\d{1,2})\/(\d{1,2})\/\d{4}/.exec((row[map[f]] || '').trim()))).filter(Boolean);
  return d.some((m) => +m[2] > 12) && !d.some((m) => +m[1] > 12);
}
/** Nothing to do for the team: signed, or the arrival part is signed and the student has not sent the departure yet */
const isFinished = (r) => { const t = String(r.status || '').trim().toLowerCase(); return t === 'signed' || (/^(arrivaldone|arrival part signed)$/.test(t) && !r.departure); };
function buildEntriesFromCSV() {
  csv.monthFirst = monthFirst(csv.rows, csv.mapping);
  const byHand = entries.filter((e) => e.manual);
  const fromCsv = entries.filter((e) => !e.manual);
  const keepFiles = fromCsv.filter((e) => e.file).map((e) => e.file);
  const all = csv.rows.map((row) => ({ uid: uidCounter++, record: rowToRecord(row), file: null, result: null, checked: false }));
  const mine = settings.department ? all.filter((e) => !e.record.department || deptOf(e.record) === settings.department) : all;
  otherDept = all.length - mine.length;
  parked = mine.filter((e) => isFinished(e.record) || isWaiting(e.record));
  const open = mine.filter((e) => !parked.includes(e));
  looseProofs = looseProofs.concat(fromCsv.filter((e) => e.proof).map((e) => e.proof));
  entries = open.concat(byHand);
  looseFiles = looseFiles.concat(keepFiles);
  autoAssign();
  selected = null;
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------
const normName = (s) => String(s || '').toLowerCase().split(/[\\/]/).pop().replace(/\s+/g, ' ').trim();
const plainName = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Does the file belong to the student? A family name alone is not enough when the export names another file. */
function nameFits(file, r, column) {
  const n = plainName(normName(file.name)); const last = plainName(r.lastName);
  if (last.length < 3 || !n.includes(last)) return false;
  if (!/\.(pdf|png|jpe?g|gif)\b/i.test(column || '')) return true;
  return plainName(r.firstName).split(/[\s-]+/).some((x) => x.length >= 2 && n.replace(last, ' ').includes(x));
}
/** Files to entries. The exact names go first, so that an old file from a ZIP never takes the place of the right one. */
function autoAssign() {
  const same = (column, n) => normName(column).normalize('NFC') === n;
  const part = (column, n) => { const c = normName(column).normalize('NFC'); const [a, b] = c.length > n.length ? [c, n] : [n, c]; const at = b ? a.indexOf(b) : -1; return at === 0 || (at > 0 && !/\p{L}/u.test(a[at - 1])); };
  const rules = [(r, f, field) => r[field] && same(r[field], f.n), (r, f, field) => r[field] && part(r[field], f.n), (r, f, field) => nameFits(f.file, r, r[field])];
  let open = [...looseFiles, ...looseProofs].map((file) => ({ file, n: normName(file.name).normalize('NFC') }));
  rules.forEach((rule, step) => {
    open = open.filter((f) => {
      // exam list: an image, or a PDF that the "screenshot" column names
      if (f.file.type === 'image' || step < 2) {
        const hits = entries.filter((e) => !e.proof && rule(e.record, f, 'screenshot'));
        if (hits.length === 1) { hits[0].proof = f.file; reset(hits[0]); return false; }
      }
      if (f.file.type === 'image') return true;
      let hits = entries.filter((e) => !e.file && rule(e.record, f, 'fileName'));
      if (hits.length > 1 && step < 2) hits = hits.filter((e) => nameFits(f.file, e.record, e.record.fileName));
      if (hits.length !== 1) return true;
      hits[0].file = f.file; reset(hits[0]); return false;
    });
  });
  looseFiles = open.filter((f) => f.file.type !== 'image').map((f) => f.file);
  looseProofs = open.filter((f) => f.file.type === 'image').map((f) => f.file);
  // "Download all" also contains the files of older requests: keep the list short
  if (looseFiles.length + looseProofs.length > MANY && !manySeen) { manySeen = true; closed.add('loose'); }
}
const MANY = 10; let manySeen = false;
/** Forms and screenshots from a ZIP, for example from "Download all" in Confluence */
async function fromZip(zip) {
  let parts;
  try { parts = unzipSync(new Uint8Array(await zip.arrayBuffer()), { filter: (x) => /\.(pdf|png|jpe?g|gif)$/i.test(x.name) && !/(^|\/)(__MACOSX\/|\._)/.test(x.name) }); }
  catch { toast(`${zip.name} cannot be read. Unpack it and add the files.`); return []; }
  const utf8 = (n) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(n, (c) => { if (c.charCodeAt(0) > 255) throw 0; return c.charCodeAt(0); })); } catch { return n; } };
  const list = Object.entries(parts).map(([n, b]) => new File([b], utf8(n).split('/').pop()));
  if (!list.length) toast(`${zip.name} has no PDFs or images`);
  return list;
}

async function addPdfFiles(fileList) {
  for (const f of fileList) {
    const isImg = PROOF_RE.test(f.name);
    if (!/\.pdf$/i.test(f.name) && !isImg) { toast(/\.xls[xmb]?$/i.test(f.name) ? `${f.name} is an Excel file. Please export the entries as CSV.` : /\.docx?$/i.test(f.name) ? `${f.name} is a Word file. The student must save it as PDF.` : `${f.name}: only PDF, PNG or JPG files`, null, 7000); continue; }
    (isImg ? looseProofs : looseFiles).push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), type: isImg ? 'image' : 'pdf' });
  }
  autoAssign();
}

// ---------------------------------------------------------------------------
// Processing
// ---------------------------------------------------------------------------
const today = () => procDate;

/** Forget the result of an entry. The queue fills it again. */
function reset(e) { e.rev = (e.rev || 0) + 1; e.result = null; e.checked = false; e.autoChecked = false; e.exam = null; e.auto = null; e.drafted = false; e.before = null; }

async function processEntry(e) {
  const rev = e.rev = (e.rev || 0) + 1;
  const stale = () => e.rev !== rev; // the entry changed while we worked on it
  e.result = { status: 'busy' };
  render();
  let res;
  try {
    res = await processDocument(e.file.bytes, e.record, settings, { pdfjsLib, fontkit, fontBytes: FONT_BYTES, measure, today: today(), signer, signTime: new Date(), fileName: e.file.name });
  } catch (err) {
    console.error(err);
    res = { status: 'error', reasons: [], warnings: [], staffErrors: [`The tool cannot work with this PDF, probably the file is damaged. Send the entry back and ask for a new PDF, or fill in the form by hand. (Technical reason: ${err.message})`], marks: [] };
  }
  if (stale()) return;
  const check = await runAutoCheck(e, res);
  if (stale()) return;
  Object.assign(e, { result: res, exam: check.exam, auto: check.auto, checked: check.approve, autoChecked: check.approve });
  if (check.approve) unsaved = true;
}

// Undo and redo for everything a person does to the entries. A snapshot holds references only, so it is small.
const history = []; const future = [];
const snap = () => ({ csv, looseFiles: [...looseFiles], looseProofs: [...looseProofs], otherDept, parked: [...parked], unsaved, savedAs, selected, list: entries.map((e) => [e, { ...e, record: { ...e.record } }]) });
function remember(label) { history.push({ label, state: snap() }); if (history.length > 200) history.shift(); future.length = 0; }
function forgetHistory() { history.length = 0; future.length = 0; }
function restore(s) {
  entries = s.list.map(([e, v]) => {
    const pending = !v.result || v.result.status === 'busy';
    // filled in since then, with the same file and data: keep the newer result
    if (pending && e.result && e.result.status !== 'busy' && !e.checked && v.file === e.file && v.proof === e.proof && JSON.stringify(v.record) === JSON.stringify(e.record)) return e;
    const rev = (e.rev || 0) + 1;
    Object.assign(e, v, { record: { ...v.record }, rev });
    if (pending) e.result = null;
    return e;
  });
  ({ csv, looseFiles, looseProofs, otherDept, parked, unsaved, savedAs, selected } = s); parked = [...parked];
  looseFiles = [...looseFiles]; looseProofs = [...looseProofs];
  view = 'auto'; startKey = '';
  changed(); reveal();
}
function undo() { const h = history.pop(); if (!h) return; future.push({ label: h.label, state: snap() }); restore(h.state); toast(`Undone: ${h.label}`, ['Redo', redo]); }
function redo() { const f = future.pop(); if (!f) return; history.push({ label: f.label, state: snap() }); restore(f.state); toast(`Done again: ${f.label}`); }

// Queue: every entry with a PDF is filled as soon as the setup is complete. No button needed.
let running = false;
let progress = null; // { done, total }
async function runQueue() {
  if (running || !setupReady()) return;
  running = true;
  const waiting = () => entries.filter((x) => x.file && !x.result);
  let done = 0;
  while (waiting().length && setupReady()) {
    const left = waiting();
    progress = { done, total: done + left.length };
    await processEntry(left[0]);
    done++;
    if (!selected) { const first = entries.find((x) => cat(x) === 'review'); if (first) selected = first; }
    render();
  }
  running = false; progress = null;
  render();
}
function changed() { render(); runQueue(); }

// ---------------------------------------------------------------------------
// Automatic check: first activity (arrival) and exam list read by OCR (departure)
// ---------------------------------------------------------------------------
async function examListText(proof) {
  if (proof.type === 'image') return ocrText(new Blob([proof.bytes]));
  const d = await pdfjsLib.getDocument({ data: proof.bytes.slice(0), isEvalSupported: false }).promise;
  const pg = await d.getPage(1);
  const vp = pg.getViewport({ scale: 2.2 });
  const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
  await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
  d.destroy();
  return ocrText(cv);
}
const isDeparturePart = (r, res) => res.phase === 'departure-done' || (res.phase === 'done' && ['departure', 'both'].includes(r.requestType));
async function runAutoCheck(e, res) {
  if (!res.output) return { exam: null, auto: null, approve: false };
  let exam = null;
  if (isDeparturePart(e.record, res) && e.proof) {
    if (!ocrAvailable()) exam = { verified: false, notes: ['This build has no text recognition for the exam list.'] };
    else {
      e.result = { status: 'busy', note: 'Reading the exam list' };
      render();
      try {
        const text = await examListText(e.proof);
        exam = { ...verifyExamList(text, e.record, today(), settings), text };
      } catch (err) {
        console.error(err);
        exam = { verified: false, notes: ['The exam list could not be read: ' + err.message] };
      }
    }
  }
  const auto = autoCheck(e.record, res, exam);
  return { exam, auto, approve: !!(settings.autoCheck && auto.auto) };
}

const READY = ['ok', 'warning'];
function exportZip() {
  const onlyChecked = !includeUnreviewed;
  const files = {};
  const names = new Map(); // entry -> file name in the ZIP
  let n = 0;
  const free = (name, ext) => { let out = name; for (let i = 2; files[out]; i++) out = `${name.slice(0, -ext.length)}_${i}${ext}`; return out; };
  for (const e of entries) {
    if (!e.result || !READY.includes(e.result.status) || !e.result.output) continue;
    if (onlyChecked && !e.checked) continue;
    const name = free(outputName(e.record, e.result.phase), '.pdf');
    files[name] = e.result.output; names.set(e, name); n++;
  }
  if (!n && !(settings.emlDrafts && entries.some((e) => cat(e) === 'rejected'))) { toast('Nothing to save yet. Approve a form first.'); return; }
  if (settings.emlDrafts) {
    for (const e of entries) {
      if (!e.result || !e.record.email) continue;
      const ready = READY.includes(e.result.status) && e.result.output && (!onlyChecked || e.checked);
      if (!ready && e.result.status !== 'rejected') continue;
      const name = free('email-drafts/' + emlName(e), '.eml');
      files[name] = strToU8(emlDraft(e));
    }
  }
  files['results.csv'] = strToU8(resultsCSV(names));
  savedAs = `${practice ? 'practice_' : ''}confirmations_${today()}.zip`;
  download(savedAs, zipSync(files, { level: 6 }), 'application/zip');
  unsaved = false;
  if (entries.some((e) => cat(e) === 'review')) toast(`Saved ${n} PDF${n === 1 ? '' : 's'} as ${savedAs}`); else selected = null;
  render();
}
function resultsCSV(names = new Map()) {
  // Excel would run a value that starts with = + - or @ as a formula
  const esc = (v) => `"${String(v ?? '').replace(/^(?=[=+\-@\t\r])/, "'").replace(/"/g, '""')}"`;
  const lines = [['Entry ID', 'Family name', 'First name', 'Request type', 'Input file', 'Status', 'Phase', 'Approved', 'Output file', 'Reasons (for the student)', 'Warnings / staff notes'].map(esc).join(';')];
  for (const e of entries) {
    const r = e.result || {};
    lines.push([e.record.id, e.record.lastName, e.record.firstName, e.record.requestType, e.file?.name, r.status || 'not processed', r.phase,
      e.checked ? (e.autoChecked ? 'automatically' : 'yes') : 'no', r.output ? names.get(e) || outputName(e.record, r.phase) : '', (r.reasons || []).join(' | '), [...(r.staffErrors || []), ...(r.warnings || [])].join(' | ')].map(esc).join(';'));
  }
  return '﻿' + lines.join('\r\n');
}
function rejectionMail(e) {
  const r = e.result;
  return `Dear ${e.record.firstName || 'student'},\n\nthank you for your request. Unfortunately, we cannot process your document yet:\n\n${r.reasons.map((x) => '- ' + x).join('\n')}\n\nPlease edit your entry on the web form page, correct the points above and upload the corrected PDF. You do not need to create a new entry.\n\nKind regards\n${settings.mailSignature || ''}`;
}

// ---------------------------------------------------------------------------
// Email drafts for Outlook (.eml with X-Unsent: 1 opens as an unsent draft)
// ---------------------------------------------------------------------------
function approvalMail(e) {
  const r = e.result; const first = e.record.firstName || 'student';
  const what = r.phase === 'arrival-done'
    ? 'please find attached your form with the signed arrival part.\n\nAfter your last academic activity, please edit your entry on the web form page: enter your departure date, add the screenshot of your exam list and upload exactly this PDF again, without changes. You do not need a new self-check code: leave it as it is. We then sign the departure part.'
    : 'please find attached your signed confirmation.';
  return `Dear ${first},\n\n${what}\n\nKind regards\n${settings.mailSignature || ''}`;
}
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
const wrap76 = (t) => t.replace(/.{1,76}/g, '$&\r\n');
const mimeWord = (t) => (/^[\x20-\x7e]*$/.test(t) ? t : `=?UTF-8?B?${b64(new TextEncoder().encode(t))}?=`);
function emlDraft(e) {
  const r = e.result; const rec = e.record;
  const ready = READY.includes(r.status) && r.output;
  const kind = TYPE_LABEL[rec.requestType] || 'request';
  const subject = ready
    ? (r.phase === 'arrival-done' ? `Your confirmation – arrival part signed` : `Your confirmation (${kind}) – signed`)
    : 'Your confirmation request – please correct your entry';
  const body = ready ? approvalMail(e) : rejectionMail(e);
  const bd = `----=_conf_${Date.now().toString(36)}_${e.uid}`;
  const parts = [
    `To: ${String(rec.email || '').replace(/[\r\n]+/g, ' ').trim()}`, `Subject: ${mimeWord(subject)}`, 'X-Unsent: 1', 'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${bd}"`, '', `--${bd}`,
    'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap76(b64(new TextEncoder().encode(body.replace(/\n/g, '\r\n')))),
  ];
  if (ready) {
    const fn = outputName(rec, r.phase);
    parts.push(`--${bd}`, `Content-Type: application/pdf; name="${fn}"`, `Content-Disposition: attachment; filename="${fn}"`, 'Content-Transfer-Encoding: base64', '', wrap76(b64(r.output)));
  }
  parts.push(`--${bd}--`, '');
  return parts.join('\r\n');
}
const emlName = (e) => outputName(e.record, e.result.phase).replace(/_signed\.pdf$/, '') + (READY.includes(e.result.status) ? '_email.eml' : '_rejected_email.eml');

// ---------------------------------------------------------------------------
// Icons (inline SVG, no external files)
// ---------------------------------------------------------------------------
const ICONS = {
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M7 7l10 10M17 7 7 17"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  image: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><circle cx="8.8" cy="10" r="1.7"/><path d="m21 15.5-4.8-4.8L7.5 19.5"/>',
  more: '<circle cx="5.5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18.5" cy="12" r="1"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7.5 8 5.5 8-5.5"/>',
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19.5h14"/>',
  edit: '<path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8.5 18.5l-4 1 1-4z"/>',
  redo: '<path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5"/><path d="M20 4v4.5h-4.5"/>',
  trash: '<path d="M4 6.5h16M9 6.5V4.5h6v2M6.5 6.5l.9 13h9.2l.9-13"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5.5 15H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  drop: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M4 14.5V18a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3.5"/>',
  table: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9.5h16M10 9.5V20"/>',
  back: '<path d="M9 14.5 4.5 10 9 5.5"/><path d="M4.5 10H15a5 5 0 0 1 0 10h-3"/>',
  key: '<circle cx="8" cy="15.5" r="4"/><path d="m11 12.5 8-8M16 7.5l2.5 2.5"/>',
  hash: '<path d="M5 9h15M4 15h15M10 4 8 20M16 4l-2 16"/>',
  updown: '<path d="m8 10 4-4 4 4M8 14l4 4 4-4"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  right: '<path d="m10 7 5 5-5 5"/>',
  panel: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M14.5 5v14"/>',
  bang: '<path d="M12 6.5v7M12 17.3h.01"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
};
const icon = (name, cls = '') => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', `i ${cls}`.trim()); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = ICONS[name] || ''; return s; };
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// Groups of the list on the left
// ---------------------------------------------------------------------------
function cat(e) {
  if (!e.file) return 'missing';
  if (!e.result || e.result.status === 'busy') return 'busy';
  const s = e.result.status;
  if (s === 'rejected') return 'rejected';
  if (READY.includes(s) && e.result.output) return e.checked ? 'approved' : 'review';
  return 'staff';
}
const GROUPS = [
  ['review', 'To review'], ['busy', 'Filling in'], ['staff', 'Needs your help'], ['loose', 'Files without an entry'],
  ['missing', 'PDF missing'], ['rejected', 'Back to the student'], ['approved', 'Approved'],
];
const closed = new Set(); // collapsed groups
const matches = (e) => {
  if (!query) return true;
  const r = e.record;
  return [r.lastName, r.firstName, r.id, r.homeUni, r.email, r.studentId, e.file && e.file.name].join(' ').toLowerCase().includes(query.toLowerCase());
};
const looseItems = () => [...looseFiles, ...looseProofs].filter((f) => !query || f.name.toLowerCase().includes(query.toLowerCase()));
const itemsOf = (k) => (k === 'loose' ? looseItems() : entries.filter((e) => cat(e) === k && matches(e)));
const visible = () => GROUPS.filter(([k]) => !closed.has(k) || query).flatMap(([k]) => itemsOf(k));
const isEntry = (x) => !!(x && x.record);
const count = (k) => (k === 'loose' ? looseFiles.length + looseProofs.length : entries.filter((e) => cat(e) === k).length);
const TYPE_LABEL = { arrival: 'Arrival', departure: 'Departure / stay', both: 'Arrival and departure' };
const needsProof = (e) => (e.record.requestType === 'departure' || (e.record.requestType === 'both' && !!e.record.departure)) && !(e.result && e.result.phase === 'arrival-done');
const nameOf = (e) => [e.record.firstName, e.record.lastName].filter(Boolean).join(' ') || 'New entry';
const notesOf = (e) => (e.result ? [...new Set([...(e.result.staffErrors || []), ...(e.result.warnings || []), ...(settings.autoCheck && e.auto && !e.auto.auto && READY.includes(e.result.status) ? e.auto.missing : [])])] : []);

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
const working = () => (entries.length || looseFiles.length || looseProofs.length || parked.length) && setupReady();
function render() {
  const w = !!working();
  document.body.classList.toggle('work', w);
  if (selected && isEntry(selected) && !entries.includes(selected)) selected = null;
  if (selected && !isEntry(selected) && !looseFiles.includes(selected) && !looseProofs.includes(selected)) selected = null;
  renderBar();
  if (w) { renderList(); renderDetail(); } else renderStart();
}

function renderBar() {
  const n = count('approved') + (includeUnreviewed ? count('review') : 0);
  const review = count('review');
  let sub = '';
  if (progress) sub = `Filling in ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`;
  else if (working()) sub = review ? `${plural(review, 'form')} to review` : 'Nothing left to review';
  $('#status').textContent = sub;
  $('#pbar').style.width = progress ? `${Math.max(4, Math.round((progress.done / progress.total) * 100))}%` : '0';
  $('#practice').hidden = !practice;
  const btn = $('#btnZip');
  btn.querySelector('span').textContent = n ? `Save ${plural(n, 'PDF')}` : 'Save PDFs';
  btn.disabled = !n && !(settings.emlDrafts && count('rejected'));
  btn.classList.toggle('primary', !review && !progress && !btn.disabled);
  // who signs: always visible at the top
  const prof = settings.profiles[settings.activeProfile] || {};
  const label = prof.label || prof.name || 'Signer';
  $('#signerName').textContent = prof.pp && !/p\.p\./.test(label) ? `${label} (p.p.)` : label;
  $('#signerSub').textContent = `${procDate === isoLocal(new Date()) ? 'Today,' : 'Dated'} ${fmtDate(procDate)}${signer ? '' : ', no certificate'}`;
}

// --- list ------------------------------------------------------------------
const MARK = { approved: 'check', rejected: 'back', staff: 'bang', missing: 'file', loose: 'file' };
function rowDetail(e, k) {
  if (k === 'missing') return e.record.fileName ? `Expected: ${e.record.fileName}` : 'No file name in the export';
  if (k === 'busy') return e.result && e.result.note ? `${e.result.note} …` : TYPE_LABEL[e.record.requestType] || '';
  if (k === 'rejected') return e.drafted ? 'Email draft created' : (e.result.reasons || [])[0] || '';
  if (k === 'staff') return e.result.status === 'manual' ? 'Fill in by hand' : notesOf(e)[0] || '';
  const type = (e.result && e.result.phase === 'arrival-done') ? 'Arrival part' : TYPE_LABEL[e.record.requestType] || 'Request type unknown';
  if (k === 'approved') return e.autoChecked ? `${type}, automatically` : type;
  const n = notesOf(e).length;
  return n ? `${type}, ${plural(n, 'note')}` : type;
}
const rowCache = new Map(); // key -> { sig, el }
function reuse(key, sig, make) {
  const c = rowCache.get(key);
  if (c && c.sig === sig) return c.el;
  const el = make(); const had = c && c.el === document.activeElement;
  // the element was drawn again and lost the focus. For rows the focus goes with the selection, not with the old entry
  if (had) queueMicrotask(() => { (el.classList.contains('row') ? $('#list .row.on') : el)?.focus({ preventScroll: true }); });
  rowCache.set(key, { sig, el }); return el;
}
let dragItem = null; // an unmatched file that is dragged to an entry
function canTake(e, ev) {
  if (dragItem) return true;
  const it = [...(ev.dataTransfer?.items || [])];
  return it.length > 0 && it.length <= 2 && it.every((x) => x.kind === 'file' && (x.type === 'application/pdf' || /^image\//.test(x.type)));
}
function makeRow(it, k, mark, name, sub) {
  const row = h('button', { class: `row k-${k}`, title: name.length > 26 ? name : null, 
    // entries react to the press, not to the release: the list can move while the tool fills in forms
    onmousedown: (ev) => { if (ev.button === 0 && isEntry(it)) select(it); },
    onclick: () => { if (selected !== it) select(it); if (compact.matches) { sideOpen = false; layout(); } } },
    mark, h('span', { class: 'rt' }, h('span', { class: 'nm' }, name), h('span', { class: 'sb' }, sub)));
  if (!isEntry(it)) {
    row.draggable = true;
    row.addEventListener('dragstart', (ev) => { dragItem = it; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', it.name); });
    row.addEventListener('dragend', () => { dragItem = null; });
    return row;
  }
  row.addEventListener('contextmenu', (ev) => { ev.preventDefault(); select(it); entryMenu(it, row, { x: ev.clientX, y: ev.clientY }); });
  row.addEventListener('dragover', (ev) => { if (!canTake(it, ev)) return; ev.preventDefault(); row.classList.add('target'); });
  row.addEventListener('dragleave', () => row.classList.remove('target'));
  row.addEventListener('drop', (ev) => {
    row.classList.remove('target');
    if (!canTake(it, ev)) return;
    ev.preventDefault(); ev.stopPropagation(); endDrag();
    if (dragItem) { const f = dragItem; dragItem = null; assign(f, it); return; }
    const fs = [...ev.dataTransfer.files].filter((f) => /\.pdf$/i.test(f.name) || PROOF_RE.test(f.name));
    if (fs.length) attachTo(it, fs);
  });
  return row;
}
function renderList() {
  const box = $('#list');
  const kids = []; const used = new Set(); let tab = null;
  const add = (key, sig, make) => { used.add(key); const el = reuse(key, sig, make); kids.push(el); return el; };
  for (const [k, label] of GROUPS) {
    const items = itemsOf(k);
    if (!items.length) continue;
    const shut = closed.has(k) && !query;
    add(`g-${k}`, `${items.length}|${shut}`, () => h('button', { class: `ghead${shut ? ' shut' : ''}`, 'aria-expanded': String(!shut), onclick: () => { if (closed.has(k)) closed.delete(k); else closed.add(k); renderList(); } },
      h('span', {}, label), h('span', { class: 'cnt' }, String(items.length)), icon('down')));
    if (shut) continue;
    for (const it of items) {
      const on = it === selected;
      const now = k === 'busy' && it.result; // only the form in work spins, the others wait
      const name = isEntry(it) ? nameOf(it) : it.name;
      const sub = isEntry(it) ? rowDetail(it, k) : (it.type === 'image' ? 'Exam list' : 'Form');
      const el = add(isEntry(it) ? `e-${it.uid}` : `f-${it.name}-${it.bytes.length}`, [k, name, sub, !!now].join('|'), () => makeRow(it, k,
        k === 'review' ? h('span', { class: 'dot' }) : now ? h('span', { class: 'spin' }) : k === 'busy' ? h('span', { class: 'wait' }) : h('span', { class: 'mk' }, icon(it.type === 'image' ? 'image' : MARK[k])), name, sub));
      el.classList.toggle('on', on); el.setAttribute('aria-current', String(on)); el.tabIndex = -1;
      if (on || !tab) tab = el;
    }
  }
  if (tab) tab.tabIndex = 0;
  if (!kids.length) kids.push(h('div', { class: 'none' }, query ? `Nothing found for “${query}”.` : 'No entries.'));
  if (otherDept && !query) kids.push(h('div', { class: 'none small' }, `${plural(otherDept, 'entry', 'entries')} of other departments hidden.`));
  const waiting = parked.filter((e) => isWaiting(e.record)); const signed = parked.filter((e) => !isWaiting(e.record));
  const line = (list, text) => { if (list.length && !query) kids.push(h('div', { class: 'none small' }, `${plural(list.length, 'entry', 'entries')} ${text} `, h('button', { class: 'link', onclick: () => unpark(list) }, 'Show'))); };
  line(signed, 'already signed, not shown.');
  line(waiting, 'sent back earlier, no correction yet, not shown.');
  for (const key of [...rowCache.keys()]) if (!used.has(key)) rowCache.delete(key);
  // move only what changed
  kids.forEach((el, i) => { if (box.childNodes[i] !== el) box.insertBefore(el, box.childNodes[i] || null); });
  while (box.childNodes.length > kids.length) box.lastChild.remove();
}
/** Take entries into the list although the web form says that there is nothing to do. */
function unpark(list) {
  remember(`Show ${plural(list.length, 'entry', 'entries')}`);
  parked = parked.filter((e) => !list.includes(e)); entries.push(...list);
  autoAssign(); changed();
}
function reveal(focus = false) {
  const el = $('#list .row.on'); const at = document.activeElement;
  // after a click the focus is on a row. It moves on with the selection, otherwise Return opens the old entry again
  const inList = at !== el && at?.classList.contains('row') && $('#list').contains(at);
  if (el) { el.scrollIntoView({ block: 'nearest' }); if (focus || inList) el.focus({ preventScroll: true }); } else if (inList) at.blur();
}
function select(it) {
  selected = it; view = 'auto'; zoom = 0;
  render(); reveal();
}
function step(d) {
  const p = visible(); if (!p.length) return;
  const i = p.indexOf(selected);
  select(p[i < 0 ? 0 : Math.max(0, Math.min(p.length - 1, i + d))]);
  reveal(true);
}

// --- approve ---------------------------------------------------------------
function approve() {
  const e = selected;
  if (!isEntry(e) || cat(e) !== 'review') return;
  const list = itemsOf('review'); const i = list.indexOf(e);
  remember(`Approve ${nameOf(e)}`);
  e.checked = true; e.autoChecked = false; unsaved = true;
  selected = list[i + 1] || list[i - 1] || entries.find((x) => cat(x) === 'review') || null; view = 'auto'; zoom = 0;
  render(); reveal();
  toast(`${nameOf(e)} approved`, ['Undo', undo]);
}
function unapprove(e) {
  remember(`Remove approval of ${nameOf(e)}`);
  e.checked = false; e.autoChecked = false; e.rev++;
  select(e);
}

// The reviewer found a mistake that the tool cannot see: back to the student, with reasons for the email
function sendBack(e) {
  const box = h('textarea', { rows: 4, 'aria-label': 'Reasons', placeholder: 'One reason per line' });
  const add = (t) => { box.value = [box.value.trim(), t].filter(Boolean).join('\n'); box.focus(); };
  const x = e.exam; const dep = e.record.departure;
  const ideas = [
    x && x.retakes && x.retakes.length ? `Your exam list shows a retake. A retake is not a last academic activity. Please enter the date of your last regular exam${x.lastRegular ? ` (${fmtDate(x.lastRegular)})` : ''}.` : null,
    x && x.lastRegular && dep && x.lastRegular !== dep ? `Your departure date (${fmtDate(dep)}) does not fit your exam list. Your last regular exam was on ${fmtDate(x.lastRegular)}. Please correct the date.` : null,
    x && x.nameFound === false ? 'Your name is not visible on the screenshot of your exam list. Please upload a new screenshot of the whole window.' : null,
    'A field of your form has no anchor. Please add the missing anchor.',
    'The anchors cover other text in your form. Please move them into the empty fields.',
    'Your name in the web form is different from the name in your form. Please correct it.',
  ].filter(Boolean);
  const msg = h('p', { class: 'err', role: 'alert' });
  const dlg = sheet(`Send back to ${nameOf(e)}`, h('div', {},
    h('p', { class: 'muted' }, 'The student gets these reasons by email. You check the draft before you send it.'), box, msg,
    h('h3', {}, 'Click to add'), h('div', { class: 'rows' }, ideas.map((t) => h('button', { class: 'rowbtn', onclick: () => add(t) }, h('span', {}, t), icon('plus'))))), [
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: () => {
      const reasons = box.value.split('\n').map((x) => x.trim().replace(/^[-•]\s*/, '')).filter(Boolean);
      if (!reasons.length) { msg.textContent = 'Write at least one reason.'; box.focus(); return; }
      const list = itemsOf(cat(e)); const i = list.indexOf(e);
      remember(`Send back ${nameOf(e)}`);
      e.before = e.result; e.rev++; e.checked = false;
      e.result = { ...e.result, status: 'rejected', reasons, warnings: [], staffErrors: [], output: null };
      if (settings.emlDrafts) unsaved = true;
      dlg.close();
      select(list[i + 1] || list[i - 1] || e);
      toast(`${nameOf(e)} goes back to the student`, ['Undo', undo]);
    } }, 'Send back')]);
  box.focus();
}

// --- detail: document in the middle, check on the right ----------------------
let view = 'auto'; // filled | original | exam
let zoom = 0; // 0 = fit width
let hideInspector = false;
const viewsOf = (e) => [READY.includes(e.result && e.result.status) && e.result.output && ['filled', 'Filled in'], e.file && ['original', 'Original'], e.proof && ['exam', 'Exam list']].filter(Boolean);
let detailKey = '';
function renderDetail() {
  const doc = $('#doc'); const insp = $('#insp');
  const e = selected;
  const key = !e ? ['all', running, progress && progress.done, progress && progress.total, savedAs, unsaved, ...GROUPS.map(([k]) => count(k))].join('|')
    : !isEntry(e) ? `file|${e.name}|${entries.filter((x) => !x.file).length}|${entries.length}`
      : [e.uid, e.rev, cat(e), view, zoom, hideInspector, e.drafted, e.autoChecked, !!e.before, !!e.proof, e.result && (e.result.note || e.result.status), looseFiles.length, $('#pages').clientWidth].join('|');
  if (key === detailKey) return;
  detailKey = key;
  if (!e) { doc.className = 'plain'; insp.hidden = true; pageKey = ''; $('#docbar').replaceChildren(); $('#pages').replaceChildren(overview()); return; }
  if (!isEntry(e)) { renderLoose(e); return; }
  const k = cat(e);
  const views = viewsOf(e);
  let v = view;
  if (v === 'auto' || !views.some(([x]) => x === v)) v = views.length ? views[0][0] : '';
  doc.className = '';
  $('#docbar').replaceChildren(
    h('div', { class: 'dt' }, h('h2', {}, nameOf(e)), h('p', {}, [TYPE_LABEL[e.record.requestType], e.record.homeUni].filter(Boolean).join(', '))),
    ...(views.length > 1 ? [h('div', { class: 'seg', role: 'group', 'aria-label': 'Show' }, views.map(([x, l]) => h('button', { 'aria-pressed': String(x === v), class: x === v ? 'on' : '', onclick: () => { view = x; zoom = 0; renderDetail(); } }, l)))] : []),
    h('div', { class: 'tools' },
      v ? [h('button', { class: 'ib', title: 'Smaller', 'aria-label': 'Smaller', onclick: () => setZoom(-1) }, icon('minus')), h('button', { class: 'ib', title: 'Larger', 'aria-label': 'Larger', onclick: () => setZoom(1) }, icon('plus'))] : null,
      h('button', { class: 'ib', id: 'btnMore', title: 'More', 'aria-label': 'More actions for this entry', 'aria-haspopup': 'menu', onclick: (ev) => entryMenu(e, ev.currentTarget) }, icon('more')),
      k === 'missing' ? null : h('button', { class: `ib${hideInspector ? '' : ' on'}`, title: hideInspector ? 'Show details' : 'Hide details', 'aria-label': 'Details', 'aria-pressed': String(!hideInspector), onclick: () => { hideInspector = !hideInspector; pageKey = ''; renderDetail(); } }, icon('panel'))));
  insp.hidden = hideInspector && k !== 'missing';
  if (k === 'missing') {
    pageKey = '';
    doc.className = 'msg';
    insp.hidden = true;
    $('#pages').replaceChildren(missingView(e));
    return;
  }
  renderInspector(e, k, v);
  drawDoc(e, v);
}

function missingView(e) {
  // the most similar names first. With many files only those with the name of the student
  const score = (f) => { const n = plainName(f.name); return [e.record.lastName, e.record.firstName].filter((x) => plainName(x).length >= 2 && n.includes(plainName(x))).length; };
  const near = looseFiles.filter((f) => looseFiles.length <= MANY || score(f)).sort((a, b) => score(b) - score(a)).slice(0, MANY);
  return h('div', { class: 'ask' },
    h('button', { class: 'dz', onclick: () => pickFor(e) }, icon('drop'), h('b', {}, `Add the PDF of ${nameOf(e)}`), h('span', {}, e.record.fileName ? `The export names it ${e.record.fileName}` : 'Drop it here or click to choose it')),
    near.length ? h('div', { class: 'grp' }, h('h3', {}, 'Is it one of these?'), h('div', { class: 'rows' }, near.map((f) => h('button', { class: 'rowbtn', onclick: () => assign(f, e) }, icon('file'), f.name)))) : null,
    h('div', { class: 'center' }, h('button', { class: 'link', onclick: () => openEdit(e) }, 'Edit data…'), h('button', { class: 'link danger', onclick: () => removeEntry(e) }, 'Delete entry')));
}

function renderLoose(f) {
  $('#doc').className = '';
  $('#docbar').replaceChildren(h('div', { class: 'dt' }, h('h2', {}, f.name), h('p', {}, 'Not matched to an entry')));
  const img = f.type === 'image';
  const pool = entries.filter((e) => (img ? !e.proof : !e.file));
  const insp = $('#insp'); insp.hidden = false;
  insp.replaceChildren(h('div', { class: 'ibody' },
    h('div', { class: 'verdict v-warn' }, h('h3', {}, 'Whose file is this?'), h('p', {}, 'Look at the name in the document. Then choose the student, or drag the file to an entry on the left.')),
    pool.length ? h('div', { class: 'rows' }, pool.map((e) => h('button', { class: 'rowbtn', onclick: () => assign(f, e) }, h('span', {}, h('b', {}, nameOf(e)), h('small', {}, TYPE_LABEL[e.record.requestType] || ''))))) : h('p', { class: 'muted' }, 'Every entry already has a file.')),
  h('div', { class: 'ifoot one' },
    img ? null : h('button', { onclick: () => { const e = newEntry(); assign(f, e); openEdit(e); } }, 'New entry with this PDF…'),
    h('button', { class: 'danger', onclick: () => { remember(`Remove ${f.name}`); take(f); selected = null; render(); toast(`${f.name} removed`, ['Undo', undo]); } }, 'Remove file')));
  drawDoc({ uid: f.name, rev: f.bytes.length, file: f, proof: f }, img ? 'exam' : 'original');
}

const valueOf = (key, r) => {
  const d = ANCHORS[key]; if (!d) return '';
  const prof = settings.profiles[settings.activeProfile] || {};
  if (d.field === '__full') return [r.firstName, r.lastName].filter(Boolean).join(' ');
  if (d.field) return d.date ? fmtDate(r[d.field]) : r[d.field];
  if (d.setting) return settings[d.setting];
  if (d.profile) return prof[d.profile];
  if (d.special === 'today') return fmtDate(today());
  return d.special === 'stamp' ? 'Placed on the form' : 'X';
};
const SHORT = { FULLNAME: 'Name', STUDENTID: 'Student number', HOMEID: 'ID at home university', COUNTRY: 'Country', SEMESTER: 'Duration of stay', ARRIVAL: 'Arrival', DEPARTURE: 'Departure', EXPDEPARTURE: 'Expected departure', DATE: 'Date of signature', HOSTUNI: 'Host university', ERASMUS: 'Erasmus code', SIGNER: 'Signer', POSITION: 'Position', STAMP: 'Stamp', X: 'Cross', PLACE: 'Place' };
function dataRows(rows) {
  return h('dl', { class: 'kv' }, rows.map(([l, v, key]) => h('div', key ? {
    class: 'link', onmouseenter: () => hot(key, true), onmouseleave: () => hot(key, false),
    onclick: () => { const m = $(`#pages .mark[data-k~="${key}"]`); if (m) m.scrollIntoView({ block: 'center', behavior: 'smooth' }); },
  } : {}, h('dt', {}, l), h('dd', {}, v || 'empty'))));
}
function hot(key, on) {
  const ms = document.querySelectorAll(`#pages .mark[data-k~="${key}"]`);
  ms.forEach((m) => m.classList.toggle('hot', on));
}

function renderInspector(e, k, v) {
  const r = e.record; const res = e.result; const insp = $('#insp');
  const top = insp.dataset.uid === String(e.uid) && insp.firstChild ? insp.firstChild.scrollTop : 0;
  insp.dataset.uid = e.uid;
  const body = h('div', { class: 'ibody' });
  const foot = h('div', { class: 'ifoot' });
  const notes = notesOf(e);
  const list = (a) => h('ul', {}, a.map((x) => h('li', {}, x)));
  const verdict = (c, t, ...more) => h('div', { class: `verdict v-${c}` }, h('h3', {}, t), more);
  const edit = () => h('button', { onclick: () => openEdit(e) }, 'Edit data…');

  if (k === 'busy') body.append(h('div', { class: 'verdict' }, h('h3', {}, h('span', { class: 'spin' }), res && res.note ? res.note : 'Filling in the form')));
  if (k === 'review') {
    body.append(notes.length ? verdict('warn', 'Please look at this', list(notes)) : verdict('ok', 'No problems found', h('p', {}, 'Check the yellow values, the stamp and that no field is empty.')));
    foot.append(h('button', { class: 'primary big', id: 'btnApprove', onclick: approve }, 'Approve', h('kbd', {}, '↩')), h('button', { onclick: () => sendBack(e) }, 'Send back…'), edit());
  }
  if (k === 'approved') {
    body.append(verdict('ok', e.autoChecked ? 'Approved automatically' : 'Approved', e.autoChecked && e.auto ? list(e.auto.why) : null));
    foot.append(h('button', { onclick: () => unapprove(e) }, 'Undo approval'), h('button', { onclick: () => savePdf(e) }, 'Save this PDF'));
  }
  if (k === 'rejected') {
    body.append(verdict('bad', 'The student must correct this', list(res.reasons || [])));
    if (notes.length) body.append(verdict('warn', 'Also noted', list(notes)));
    if (e.before) body.append(h('p', { class: 'muted small', style: 'margin-top:12px' }, 'You sent this form back.'));
    foot.append(
      r.email ? h('button', { class: `big${e.drafted ? '' : ' primary'}`, title: 'Outlook opens the file as a draft. Check it and click Send.', onclick: () => draftFor(e) }, icon(e.drafted ? 'check' : 'mail'), e.drafted ? 'Create email draft again' : 'Create email draft') : null,
      h('button', { onclick: () => copyText(rejectionMail(e)) }, 'Copy email text'),
      e.before ? h('button', { onclick: () => { remember(`Take back ${nameOf(e)}`); e.result = e.before; e.before = null; e.rev++; e.drafted = false; select(e); } }, 'Undo send back') : edit());
  }
  if (k === 'staff') {
    body.append(verdict('warn', res.status === 'manual' ? 'Please fill in this form by hand' : 'The tool cannot finish this form', list(notes)));
    foot.append(h('button', { class: 'big', onclick: () => download(e.file.name, e.file.bytes, 'application/pdf') }, icon('download'), 'Save the original PDF'), h('button', { onclick: () => { reset(e); changed(); } }, 'Fill in again'), h('button', { onclick: () => sendBack(e) }, 'Send back…'), edit());
  }

  if (needsProof(e) && k !== 'busy') {
    const x = e.exam;
    body.append(h('h4', {}, 'Exam list'));
    if (!e.proof) body.append(h('button', { class: 'rowbtn solo', onclick: () => pickFor(e) }, icon('image'), 'Add the screenshot'));
    else {
      body.append(dataRows([
        ['Departure in the web form', r.departure ? fmtDate(r.departure) : ''],
        ...(x ? [['Last regular exam', x.lastRegular ? fmtDate(x.lastRegular) : 'not readable'], ['Name on the list', x.nameFound ? 'found' : 'not found']] : []),
        ...(r.lastActivity ? [['Last activity', r.lastActivity]] : []),
      ]));
      const extra = x && x.notes ? x.notes.filter((t) => !notes.includes(t)) : [];
      if (extra.length) body.append(list(extra));
      if (e.proof.type === 'image' && v !== 'exam') {
        if (!e.proof.url) e.proof.url = URL.createObjectURL(new Blob([e.proof.bytes]));
        body.append(h('button', { class: 'thumb', title: 'Show the exam list', onclick: () => { view = 'exam'; zoom = 0; renderDetail(); } }, h('img', { src: e.proof.url, alt: 'Exam list' })));
      }
    }
  }

  // what the tool wrote on the form; move the pointer over a line to find it on the page
  const marks = res && res.output ? res.marks || [] : [];
  const keys = [...new Set(marks.slice().sort((a, b) => a.page - b.page || b.y - a.y).flatMap((m) => m.label.split('+')))].filter((x) => ANCHORS[x]);
  const own = keys.filter((x) => ['Student', 'Dates'].includes(ANCHORS[x].group));
  const host = keys.filter((x) => !own.includes(x));
  const line = (x) => [SHORT[x] || ANCHORS[x].label, valueOf(x, r), x];
  if (own.length) body.append(h('h4', {}, 'On the form'), dataRows(own.map(line)));
  if (host.length) body.append(h('h4', {}, 'From your settings'), dataRows(host.map(line)));
  const all = FIELDS.filter(([f]) => r[f] && !['status', 'signedPdf'].includes(f)).map(([f, l]) => [l, DATE_FIELDS.includes(f) ? fmtDate(r[f]) : (f === 'requestType' ? TYPE_LABEL[r[f]] : r[f])]);
  if (all.length) body.append(h('details', { open: !keys.length, ontoggle: (ev) => { allOpen = ev.target.open; } }, h('summary', {}, 'All web form data'), dataRows(all)));
  if (keys.length && allOpen) body.querySelector('details').open = true;
  insp.replaceChildren(body, foot.childNodes.length ? foot : '');
  body.scrollTop = top;
}
let allOpen = false;

function overview() {
  if (running && progress) {
    const pc = Math.round((progress.done / progress.total) * 100);
    return h('div', { class: 'ask center' }, h('h2', {}, 'Filling in the forms'), h('div', { class: 'pbar', role: 'progressbar', 'aria-label': 'Filling in the forms', 'aria-valuenow': pc, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('i', { style: `width:${Math.max(3, pc)}%` })),
      h('p', { class: 'muted' }, 'The review can start as soon as the first form is ready.'));
  }
  const n = count('approved'); const review = count('review'); const back = count('rejected');
  const lines = [['approved', 'approved'], ['review', 'to review'], ['staff', 'need your help'], ['loose', 'files without an entry'], ['missing', 'without a PDF'], ['rejected', 'back to the student']].filter(([k]) => count(k));
  const allDone = !review && (n || back);
  return h('div', { class: 'ask center' },
    allDone ? h('span', { class: 'bigcheck' }, icon('check')) : null,
    h('h2', {}, savedAs && !unsaved && allDone ? 'Saved' : allDone ? 'All reviewed' : review ? `${plural(review, 'form')} to review` : entries.length ? 'Nothing to review yet' : 'No open entries'),
    h('p', { class: 'muted' }, savedAs && !unsaved && allDone ? `The file is ${savedAs} in your downloads. ${settings.emlDrafts ? 'Unpack it, open the drafts in the folder email-drafts, check and send them. Then set the status in the web form.' : 'Next, add each PDF to its entry in the web form.'}`
      : allDone ? 'Save the finished PDFs now. The results list is included.' : review ? 'Choose a form on the left.' : entries.length ? 'Drop the missing PDFs anywhere on this page.' : looseFiles.length ? 'Drop the export of the web form (CSV) anywhere on this page.' : 'Everything in this export is already done, or the student has not corrected it yet.'),
    h('div', { class: 'rows sumrows' }, lines.map(([k, l]) => h('button', { class: 'rowbtn', onclick: () => { closed.delete(k); select(itemsOf(k)[0]); } }, h('b', {}, String(count(k))), h('span', {}, l), icon('right')))),
    h('div', { class: 'acts' },
      allDone && n ? h('button', { class: `big${savedAs && !unsaved ? '' : ' primary'}`, onclick: exportZip }, savedAs && !unsaved ? 'Save again' : `Save ${plural(n, 'PDF')}`) : null,
      savedAs && !unsaved && allDone ? h('button', { class: 'big primary', onclick: startOver }, 'Start the next batch') : null,
      review ? h('button', { class: 'big primary', onclick: () => select(itemsOf('review')[0]) }, 'Start the review') : null));
}

// --- pages -----------------------------------------------------------------
let pageKey = ''; let pageRun = 0;
let shown = { uid: null, at: 0 }; // which entry is visible since when (guard for the Enter key)
function setZoom(d) {
  const cur = zoom || 1;
  zoom = Math.max(0.6, Math.min(2.4, Math.round((cur + d * 0.2) * 10) / 10));
  renderDetail();
}
async function drawDoc(e, v) {
  const box = $('#pages');
  const key = [e.uid, v, e.rev, zoom, box.clientWidth].join('|');
  if (key === pageKey) return;
  const same = pageKey.split('|').slice(0, 2).join('|') === [e.uid, v].join('|');
  pageKey = key;
  const my = ++pageRun;
  const stop = () => my !== pageRun;
  const src = v === 'filled' ? { bytes: e.result.output } : v === 'exam' ? e.proof : e.file;
  const width = Math.max(320, box.clientWidth - 48) * (zoom || 1);
  const stack = h('div', { class: 'stack' });
  const show = () => { if (stop()) return; box.replaceChildren(stack); if (!same) { box.scrollTop = 0; $('#work').scrollTop = 0; } if (shown.uid !== e.uid) shown = { uid: e.uid, at: performance.now() }; };
  if (src.type === 'image') {
    if (!src.url) src.url = URL.createObjectURL(new Blob([src.bytes]));
    const im = h('img', { class: 'sheetimg', src: src.url, alt: 'Exam list', style: `width:${Math.round(width)}px` });
    stack.append(im); show(); return;
  }
  let doc;
  try { doc = await pdfjsLib.getDocument({ data: src.bytes.slice(0), isEvalSupported: false }).promise; } catch (err) { if (!stop()) box.replaceChildren(h('div', { class: 'ask center' }, h('h2', {}, 'This PDF cannot be shown'), h('p', { class: 'muted' }, err.message))); return; }
  const marks = v === 'filled' ? e.result.marks || [] : [];
  for (let p = 1; p <= doc.numPages; p++) {
    if (stop()) break;
    const page = await doc.getPage(p);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(zoom ? 9 : 1.45, width / base.width) });
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cv = h('canvas', { width: Math.floor(vp.width * dpr), height: Math.floor(vp.height * dpr), style: `width:${vp.width}px;height:${vp.height}px` });
    await page.render({ canvasContext: cv.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null, annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS }).promise;
    const wrap = h('div', { class: 'sheet', style: `width:${vp.width}px;height:${vp.height}px` }, cv);
    for (const m of marks.filter((mm) => mm.page === p - 1)) {
      const [x1, y1, x2, y2] = vp.convertToViewportRectangle([m.x - 1, m.y - 1, m.x + m.w + 1, m.y + m.h + 1]);
      wrap.append(h('div', { class: 'mark', 'data-k': m.label.replace(/\+/g, ' '), style: `left:${Math.min(x1, x2)}px;top:${Math.min(y1, y2)}px;width:${Math.abs(x2 - x1)}px;height:${Math.abs(y2 - y1)}px` }));
    }
    stack.append(wrap);
    if (p === 1) show(); // the old page stays until the new one is ready: no flicker
  }
  doc.destroy();
}

// ---------------------------------------------------------------------------
// Start page: set up, unlock, drop
// ---------------------------------------------------------------------------
function setupItems() {
  const prof = settings.profiles[settings.activeProfile] || {};
  const items = [
    { k: 'uni', ok: !!settings.hostUni, t: 'University data', d: 'Name, address, Erasmus code', tab: 'uni' },
    { k: 'signer', ok: !!prof.name, t: 'Signer', d: 'The person who confirms', tab: 'sign' },
    { k: 'stamp', ok: !!settings.stampDataUrl, t: 'Stamp with signature', d: 'A PNG image', tab: 'sign' },
  ];
  if (!signer && settings.requireSignature) items.push({ k: 'cert', ok: false });
  else if (!signer && !(settings.lock !== false && settings.ownerPassword)) items.push({ k: 'cert', ok: false });
  return items;
}
const setupReady = () => setupItems().every((x) => x.ok);

let startKey = '';
function renderStart() {
  const items = setupItems();
  const basics = items.filter((x) => x.k !== 'cert');
  const need = basics.some((x) => !x.ok) ? 'setup' : items.some((x) => !x.ok) ? 'cert' : 'ready';
  const waiting = entries.length + entries.filter((e) => e.file).length + entries.filter((e) => e.proof).length + looseFiles.length + looseProofs.length;
  const key = JSON.stringify([need, basics.map((x) => x.ok), waiting, !!practice]);
  if (key === startKey && $('#start').firstChild) return; // keep a half-typed password
  startKey = key;
  const box = $('#start');
  const wait = waiting ? h('p', { class: 'wait' }, 'Your files are loaded. They are filled in as soon as this step is done.') : null;
  const tryIt = h('p', { class: 'try' }, 'New here? ', h('button', { class: 'link', id: 'btnPractice', onclick: startPractice }, 'Practice with sample data'));
  const privacy = h('p', { class: 'priv' }, 'Works offline. Your files never leave this computer.');
  if (need === 'setup') {
    box.replaceChildren(h('div', { class: 'col' },
      h('h1', {}, 'Set up this computer'), h('p', { class: 'lead' }, 'You do this once. If your team has a settings file, import it and you are ready.'), wait,
      h('div', { class: 'acts' }, importButton('Import settings file…', 'primary big')),
      h('div', { class: 'grp' }, h('h2', {}, 'Or enter the data by hand'), h('div', { class: 'rows' }, basics.map((x) => h('button', { class: `rowbtn${x.ok ? ' done' : ''}`, onclick: () => openSettings(x.tab) },
        h('span', {}, h('b', {}, x.t), h('small', {}, x.ok ? 'Done' : x.d)), icon(x.ok ? 'check' : 'right'))))),
      tryIt, privacy));
  } else if (need === 'cert') {
    box.replaceChildren(h('div', { class: 'col' },
      h('h1', {}, 'Unlock your signature'), h('p', { class: 'lead' }, 'Choose your certificate and enter its password. The tool forgets both when you close this tab.'), wait,
      certForm(() => { startKey = ''; changed(); toast(`Signing as ${signer.info.name}`); }),
      tryIt, privacy));
  } else {
    box.replaceChildren(h('div', { class: 'col wide' },
      h('h1', {}, 'Drop your files here'),
      h('p', { class: 'lead' }, 'The export of the web form, the PDFs and the exam lists. A ZIP works too.'),
      h('button', { class: 'dz huge', id: 'dzAll', onclick: () => $('#inAll').click() }, icon('drop'), h('b', {}, 'Choose files…'), h('span', {}, 'or drop them anywhere on this page')),
      h('p', { class: 'lead sm' }, 'The tool fills in, stamps and signs every form. You check the result and save the PDFs.'),
      tryIt, privacy));
  }
}

function certForm(done, preset = null) {
  let file = preset;
  const inp = h('input', { type: 'file', accept: '.p12,.pfx,application/x-pkcs12', hidden: true });
  const lbl = h('span', {}, file ? file.name : 'Choose certificate…');
  const pick = h('button', { class: 'field pick', type: 'button', onclick: () => inp.click() }, icon('key'), lbl);
  const pw = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Password of the certificate', 'aria-label': 'Password of the certificate' });
  const msg = h('p', { class: 'err', role: 'alert' });
  inp.addEventListener('change', () => { if (!inp.files[0]) return; file = inp.files[0]; lbl.textContent = file.name; pick.classList.add('has'); msg.textContent = ''; pw.focus(); });
  const go = async () => {
    msg.textContent = '';
    if (!file) { msg.textContent = 'Choose your certificate file first. Its name ends in .p12 or .pfx.'; return; }
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      const info = readCertificate(bytes, pw.value);
      signer = { p12: bytes, passphrase: pw.value, info };
      pw.value = '';
      entries.forEach(reset); forgetHistory();
      done();
    } catch (err) { msg.textContent = err.message; pw.select(); }
  };
  pw.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); go(); } });
  if (file) pick.classList.add('has');
  return h('div', { class: 'cert' }, inp, pick, pw, msg, h('button', { class: 'primary big', onclick: go }, 'Unlock'));
}

function importButton(label, cls = '') {
  return h('label', { class: `btn ${cls}` }, label, h('input', { type: 'file', class: 'vh', accept: '.json,application/json', onchange: (ev) => { const f = ev.target.files[0]; ev.target.value = ''; if (f) importSettings(f); } }));
}
async function importSettings(f) {
  let imp;
  try { imp = JSON.parse(await f.text()); if (!imp || typeof imp !== 'object' || !('hostUni' in imp)) throw new Error('x'); } catch (err) { toast(`${f.name} is not a settings file of this tool.`); return; }
  document.querySelectorAll('dialog').forEach((d) => d.close());
  applySettings({ ...DEFAULT_SETTINGS, ...imp }, `Settings imported from ${f.name}`);
}
// only these settings do not change the filled forms
const COSMETIC = ['emlDrafts', 'mailSignature'];
async function applySettings(next, msg) {
  const strip = (s) => JSON.stringify(Object.entries(s).filter(([k]) => !COSMETIC.includes(k)).sort());
  const refill = strip(next) !== strip(settings);
  if (refill && !(await okToRefill())) return false;
  const dept = next.department !== settings.department;
  settings = next;
  if (!saveSettings()) toast('This browser cannot store the settings. Save them with “Export settings”.'); else toast(msg);
  if (refill) forgetHistory();
  if (dept && csv.headers.length) buildEntriesFromCSV(); else if (refill) entries.forEach(reset);
  changed();
  return true;
}
/** Ask before a change throws away approvals that a person gave. */
function okToRefill() {
  const n = entries.filter((e) => e.checked && !e.autoChecked).length;
  if (!n) return Promise.resolve(true);
  return ask('Fill in all forms again?', `This change is on every form. You need to review ${n === 1 ? 'the form that you approved' : `the ${n} forms that you approved`} again.`, 'Fill in again');
}
function ask(title, text, action) {
  return new Promise((resolve) => {
    let ok = false;
    const dlg = h('dialog', { class: 'alert' }, h('h2', {}, title), h('p', {}, text),
      h('div', { class: 'acts' }, h('button', { onclick: () => dlg.close() }, 'Cancel'), h('button', { class: 'danger', onclick: () => { ok = true; dlg.close(); } }, action)));
    dlg.setAttribute('role', 'alertdialog'); dlg.setAttribute('aria-label', title); dlg.tabIndex = -1; dlg.autofocus = true;
    dlg.addEventListener('close', () => { dlg.remove(); resolve(ok); });
    document.body.append(dlg); dlg.showModal();
  });
}

// ---------------------------------------------------------------------------
// Practice mode with sample data
// ---------------------------------------------------------------------------
async function startPractice() {
  if (practice) return;
  const data = JSON.parse(new TextDecoder().decode(b64ToBytes(window.__PRACTICE_B64)));
  forgetHistory();
  practice = { settings, signer, procDate, csv, entries, looseFiles, looseProofs, otherDept, parked, unsaved, savedAs };
  settings = { ...DEFAULT_SETTINGS, ...data.config.settings };
  signer = null; procDate = data.config.date; entries = []; looseFiles = []; looseProofs = []; otherDept = 0; parked = []; unsaved = false; savedAs = ''; selected = null; query = ''; $('#search').value = '';
  csv = { headers: [], rows: [], mapping: {}, defaultType: '' };
  await handleFiles(Object.entries(data.files).map(([n, b]) => new File([b64ToBytes(b)], n)));
  forgetHistory();
}
function endPractice() {
  if (!practice) return;
  entries.forEach((e) => { e.rev++; });
  ({ settings, signer, procDate, csv, entries, looseFiles, looseProofs, otherDept, parked, unsaved, savedAs } = practice);
  practice = null; selected = null; startKey = ''; forgetHistory();
  changed();
}
function startOver() {
  if (practice) { endPractice(); return; }
  remember('Remove all entries');
  entries.forEach((e) => { e.rev++; });
  entries = []; looseFiles = []; looseProofs = []; otherDept = 0; parked = []; unsaved = false; savedAs = ''; selected = null;
  csv = { headers: [], rows: [], mapping: {}, defaultType: '' };
  startKey = '';
  render();
  toast('All entries removed', ['Undo', undo]);
}

// ---------------------------------------------------------------------------
// Menus and popovers
// ---------------------------------------------------------------------------
let openPop = null;
function closePop(cancel = false) {
  if (!openPop) return;
  const p = openPop; openPop = null;
  p.el.remove(); p.anchor.classList.remove('open'); p.anchor.setAttribute('aria-expanded', 'false');
  if (!cancel && p.onClose) p.onClose();
}
function popover(anchor, el, { left = false, at = null, onClose = null } = {}) {
  const again = openPop && openPop.anchor === anchor && !at;
  closePop();
  if (again) return;
  document.body.append(el);
  anchor.classList.add('open'); anchor.setAttribute('aria-expanded', 'true');
  const b = anchor.getBoundingClientRect();
  const y = at ? at.y : b.bottom + 6;
  el.style.top = `${Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8))}px`;
  el.style.left = `${Math.max(8, Math.min(at ? at.x : left ? b.left : b.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 8))}px`;
  openPop = { el, anchor, onClose };
  const f = el.querySelector('button:not(:disabled), input'); if (f) f.focus({ preventScroll: true });
}
const MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');
const keys = (k, shift = false) => (MAC ? `${shift ? '⇧' : ''}⌘${k}` : `Ctrl+${shift ? 'Shift+' : ''}${k}`);
/** items: '-' or { t: label, f: action, k: shortcut, off: not available, on: ticked, danger } */
function menu(anchor, items, at = null) {
  const ticks = items.some((x) => x.on !== undefined);
  const m = h('div', { class: `menu${ticks ? ' ticks' : ''}`, role: 'menu' }, items.map((it) => (it === '-' ? h('hr', { role: 'separator' })
    : h('button', { role: it.on === undefined ? 'menuitem' : 'menuitemcheckbox', 'aria-checked': it.on === undefined ? null : String(it.on), disabled: !!it.off, class: it.danger ? 'danger' : '', onclick: () => { closePop(); it.f(); } },
      ticks ? h('span', { class: 'tick' }, it.on ? icon('check') : null) : null, h('span', {}, it.t), it.k ? h('kbd', {}, it.k) : null))));
  m.addEventListener('keydown', (ev) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(ev.key)) return;
    ev.preventDefault(); ev.stopPropagation();
    const bs = [...m.querySelectorAll('button:not(:disabled)')]; const i = bs.indexOf(document.activeElement);
    bs[ev.key === 'Home' ? 0 : ev.key === 'End' ? bs.length - 1 : (i + (ev.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length].focus();
  });
  popover(anchor, m, { at });
}
function entryMenu(e, anchor, at = null) {
  const k = cat(e); const r = e.record; const done = ['review', 'approved'].includes(k);
  menu(anchor, [
    { t: 'Edit data…', f: () => openEdit(e) },
    { t: e.file ? 'Replace PDF…' : 'Add PDF…', f: () => pickFor(e) },
    { t: 'Fill in again', off: !e.file, f: () => { remember(`Fill in ${nameOf(e)} again`); reset(e); changed(); } },
    { t: 'Remove PDF from entry', off: !e.file, f: () => { remember(`Remove PDF of ${nameOf(e)}`); looseFiles.push(e.file); e.file = null; reset(e); changed(); } },
    '-',
    { t: 'Save this PDF', off: !done, f: () => savePdf(e) },
    { t: 'Create email draft', off: !(done || k === 'rejected') || !r.email, f: () => draftFor(e) },
    { t: 'Copy reasons', off: k !== 'rejected', f: () => copyText(e.result.reasons.join('\n')) },
    '-',
    { t: 'Delete entry', danger: true, f: () => removeEntry(e) },
  ], at);
}
function mainMenu(anchor) {
  const u = history[history.length - 1]; const f = future[future.length - 1]; const w = !!working();
  menu(anchor, [
    { t: u ? `Undo ${u.label}` : 'Undo', off: !u, k: keys('Z'), f: undo },
    { t: f ? `Redo ${f.label}` : 'Redo', off: !f, k: keys('Z', true), f: redo },
    '-',
    { t: 'New entry…', off: !setupReady(), f: () => { remember('New entry'); const e = newEntry(); entries.push(e); selected = e; render(); openEdit(e, true); } },
    { t: 'Columns of export…', off: !csv.headers.length, f: openMapping },
    '-',
    { t: 'Include unreviewed PDFs', off: !count('review') && !includeUnreviewed, on: includeUnreviewed, f: () => { includeUnreviewed = !includeUnreviewed; render(); } },
    { t: 'Save results list', off: !w, f: () => download(`results_${today()}.csv`, strToU8(resultsCSV()), 'text/csv') },
    '-',
    { t: 'Anchor reference', f: openAnchors },
    { t: 'Settings…', k: keys(','), f: () => openSettings() },
    '-',
    { t: practice ? 'End practice' : 'Remove all entries', off: !w, danger: !practice, f: startOver },
  ]);
}
// a change that affects every form: ask if approvals would be lost, then fill in again
async function refillWith(fn) { closePop(); if (!(await okToRefill())) return; fn(); entries.forEach(reset); forgetHistory(); changed(); }
/** The tab can stay open overnight. The date of signature follows the calendar until somebody picks one. */
function followCalendar() {
  const now = isoLocal(new Date());
  if (practice || datePicked || procDate === now) return;
  if (!entries.some((e) => e.result)) { procDate = now; render(); return; }
  render();
  toast(`The forms are dated ${fmtDate(procDate)}`, ['Use today', () => refillWith(() => { procDate = now; })]);
}
window.addEventListener('focus', followCalendar);
document.addEventListener('visibilitychange', () => { if (!document.hidden) followCalendar(); });
// who signs, on which date, with which certificate
function signerPopover(anchor) {
  // the browser reports every typed digit as a change, so the date counts when the popover closes (Escape drops it)
  let typed = '';
  const set = (fn) => { const d = typed; typed = ''; return refillWith(() => { fn(); if (d) { procDate = d; datePicked = d !== isoLocal(new Date()); } }); };
  const useDate = () => { if (typed) set(() => {}); };
  const date = h('input', { type: 'date', id: 'procDate', value: procDate, min: '2020-01-01', max: '2099-12-31',
    oninput: (ev) => { const v = ev.target.value; typed = v && v !== procDate && ev.target.validity.valid ? v : ''; },
    onkeydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); closePop(); $('#btnSigner').focus(); } } });
  popover(anchor, h('div', { class: 'pop' },
    h('h3', {}, 'Sign as'),
    h('div', { class: 'rows' }, settings.profiles.map((p, i) => h('button', { class: `rowbtn${i === settings.activeProfile ? ' sel' : ''}`, onclick: () => { if (i === settings.activeProfile) closePop(); else set(() => { settings = { ...settings, activeProfile: i }; saveSettings(); }); } },
      h('span', {}, h('b', {}, p.label || p.name || `Profile ${i + 1}`), h('small', {}, `${p.pp ? 'p.p. ' : ''}${p.name || 'no name yet'}`)), i === settings.activeProfile ? icon('check') : null))),
    h('label', { class: 'line' }, 'Date of signature', date),
    h('div', { class: 'line' }, h('span', {}, 'Certificate', h('small', {}, signer ? signer.info.name : 'not loaded')), h('button', { id: 'btnCert', onclick: () => { closePop(); openCertificates(); } }, signer ? 'Details…' : 'Load…'))), { left: true, onClose: useDate });
}

// ---------------------------------------------------------------------------
// Actions on one entry
// ---------------------------------------------------------------------------
function emptyRecord() { const r = {}; for (const [f] of FIELDS) r[f] = ''; r.requestType = csv.defaultType || ''; return r; }
const newEntry = () => ({ uid: uidCounter++, record: emptyRecord(), file: null, result: null, checked: false, manual: true });
/** Take an unmatched file out of its list. */
function take(f) { const a = looseProofs.includes(f) ? looseProofs : looseFiles; const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); }
function assign(f, e) {
  remember(`Assign ${f.name}`);
  take(f); if (!entries.includes(e)) entries.push(e);
  setFile(e, f);
  toast(`${f.name} belongs to ${nameOf(e)}`, ['Undo', undo]);
}
function setFile(e, file) {
  if (file.type === 'image') { e.proof = file; if (!e.record.screenshot) e.record.screenshot = file.name; } else e.file = file;
  reset(e); selected = e; view = 'auto';
  changed();
}
async function attachTo(e, list) {
  if (!list.length) return;
  remember(`Add ${list.length === 1 ? list[0].name : 'files'}`);
  for (const f of list) setFile(e, { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), type: PROOF_RE.test(f.name) ? 'image' : 'pdf' });
}
function pickFor(e) {
  const inp = h('input', { type: 'file', class: 'vh', accept: 'application/pdf,.pdf,image/png,image/jpeg,.png,.jpg,.jpeg', multiple: true });
  inp.addEventListener('change', () => { const fs = [...inp.files]; inp.remove(); attachTo(e, fs); });
  document.body.append(inp); inp.click();
}
function savePdf(e) { download(outputName(e.record, e.result.phase), e.result.output, 'application/pdf'); }
function draftFor(e) { download(emlName(e), emlDraft(e), 'message/rfc822'); e.drafted = true; render(); toast('Email draft saved. Open it in Outlook, check it and click Send.'); }
function removeEntry(e) {
  const i = entries.indexOf(e); if (i < 0) return;
  remember(`Delete ${nameOf(e)}`);
  entries.splice(i, 1); selected = null; render();
  toast(`${nameOf(e)} deleted`, ['Undo', undo]);
}

// ---------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------
function sheet(title, body, buttons = [], opts = {}) {
  const dlg = h('dialog', { class: `dlg ${opts.cls || ''}`, 'aria-label': title },
    h('div', { class: 'dhead' }, h('h2', {}, title)),
    opts.raw ? body : h('div', { class: 'dbody' }, body),
    h('div', { class: 'dfoot' }, buttons));
  dlg.addEventListener('close', () => { dlg.remove(); if (opts.onclose) opts.onclose(); });
  dlg.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT' && !['checkbox', 'file'].includes(ev.target.type)) { const b = dlg.querySelector('.dfoot .primary'); if (b) { ev.preventDefault(); b.click(); } } });
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

const EDIT_GROUPS = [
  ['Student', ['firstName', 'lastName', 'email', 'studentId', 'homeId', 'homeUni', 'country', 'programme']],
  ['Request', ['requestType', 'department', 'semester', 'acadYear', 'arrival', 'departure', 'expDeparture', 'activityType', 'lastActivity']],
  ['Files and checks', ['fileName', 'screenshot', 'selfCheckCode', 'noAnchors', 'noAnchorsReason', 'status', 'signedPdf']],
  ['Other', ['id', 'comment']],
];
function openEdit(e, isNew = false) {
  const inputs = {};
  const label = Object.fromEntries(FIELDS);
  const lists = { semester: Object.values(SELECT_LABELS.semester), activityType: Object.values(SELECT_LABELS.activityType), lastActivity: Object.values(SELECT_LABELS.lastActivity) };
  const body = h('div', {});
  for (const [g, fields] of EDIT_GROUPS) {
    const grid = h('div', { class: 'egrid' });
    for (const field of fields) {
      let inp;
      if (field === 'requestType') {
        inp = h('select', {}, h('option', { value: '' }, 'Choose'), ['arrival', 'departure', 'both'].map((t) => h('option', { value: t, selected: e.record.requestType === t }, TYPE_LABEL[t])));
      } else if (field === 'department') {
        const cur = deptOf(e.record);
        inp = h('select', {}, h('option', { value: '' }, 'Not given'), Object.entries(DEPARTMENTS).map(([k, l]) => h('option', { value: l, selected: cur === k }, l)),
          cur && !DEPARTMENTS[cur] ? h('option', { value: e.record.department, selected: true }, e.record.department) : null);
      } else if (DATE_FIELDS.includes(field)) {
        inp = h('input', { type: 'date', value: e.record[field] || '', title: e.record.unreadable && e.record.unreadable[field] ? `In the export: ${e.record.unreadable[field]}` : null });
      } else if (lists[field]) {
        const id = `dl-${field}`;
        inp = h('span', {}, h('input', { type: 'text', list: id, value: e.record[field] || '' }), h('datalist', { id }, lists[field].map((v) => h('option', { value: v }))));
        inputs[field] = inp.firstChild;
      } else {
        inp = h('input', { type: 'text', value: e.record[field] || '' });
      }
      if (!inputs[field]) inputs[field] = inp;
      grid.append(h('label', {}, label[field], inp));
    }
    body.append(h('h3', {}, g), grid);
  }
  const save = () => {
    if (!isNew) remember(`Edit ${nameOf(e)}`);
    for (const [f] of FIELDS) if (inputs[f]) e.record[f] = inputs[f].value.trim();
    if (e.record.unreadable) e.record.unreadable = Object.fromEntries(Object.entries(e.record.unreadable).filter(([f]) => !e.record[f]));
    reset(e);
    dlg.close(); changed();
  };
  const dlg = sheet(isNew ? 'New entry' : nameOf(e), body, [
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: save }, 'Save'),
  ], { cls: 'wide', onclose: () => { if (isNew && !e.file && !e.record.lastName && !e.record.firstName) { const i = entries.indexOf(e); if (i >= 0) { entries.splice(i, 1); selected = null; history.pop(); render(); } } } });
}

const ESSENTIAL = ['lastName', 'firstName', 'requestType', 'fileName'];
const missingColumns = () => ESSENTIAL.filter((f) => csv.mapping[f] === undefined && !(f === 'requestType' && csv.defaultType));
function openMapping() {
  const map = { ...csv.mapping }; let def = csv.defaultType;
  const label = Object.fromEntries(FIELDS);
  const miss = missingColumns();
  const line = (l, control, warn) => h('label', { class: `line${warn ? ' warn' : ''}` }, h('span', {}, l), control);
  const body = h('div', {},
    h('p', { class: 'muted' }, miss.length ? `The tool did not find these columns: ${miss.map((f) => label[f]).join(', ')}. Please choose them.` : 'The tool found the columns by their names. Change a line only if something is wrong.'),
    h('div', { class: 'card' }, FIELDS.map(([f, l]) => line(l, h('select', { onchange: (ev) => { if (ev.target.value === '') delete map[f]; else map[f] = +ev.target.value; } },
      h('option', { value: '' }, 'Not in the export'), csv.headers.map((hd, i) => h('option', { value: i, selected: csv.mapping[f] === i }, hd || `Column ${i + 1}`))), miss.includes(f))),
    line('Request type, if the column is missing', h('select', { onchange: (ev) => { def = ev.target.value; } }, h('option', { value: '' }, 'Guess from the dates'), ['arrival', 'departure', 'both'].map((t) => h('option', { value: t, selected: csv.defaultType === t }, TYPE_LABEL[t]))))));
  const dlg = sheet('Columns of the export', body, [
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: async () => { dlg.close(); if (!(await okToRefill())) return; csv.mapping = map; csv.defaultType = def; forgetHistory(); buildEntriesFromCSV(); changed(); } }, 'Use these columns'),
  ]);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
let lastPane = 'uni';
function openSettings(tab = lastPane) {
  const s = JSON.parse(JSON.stringify(settings));
  const line = (label, sub, control, hint = '') => { if (['INPUT', 'SELECT'].includes(control.tagName) && !control.hasAttribute('aria-label')) control.setAttribute('aria-label', label); return h('div', { class: 'line' }, h('span', {}, label, sub ? h('small', {}, sub) : null, hint ? h('small', {}, hint) : null), control); };
  const field = (key, label, sub = '', type = 'text', hint = '') => {
    const inp = h('input', { type, value: s[key] ?? '', 'aria-label': label, class: type === 'number' || sub === 'MM-DD' ? 'short' : '', placeholder: sub === 'MM-DD' ? 'MM-DD' : '' });
    inp.addEventListener('input', () => { s[key] = type === 'number' ? Number(inp.value) : inp.value; });
    return line(label, sub === 'MM-DD' ? '' : sub, inp, hint);
  };
  const toggle = (key, title, desc, invert = false) => h('div', { class: 'line' }, h('span', {}, title, h('small', {}, desc)),
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: invert ? s[key] !== false : !!s[key], onchange: (ev) => { s[key] = ev.target.checked; }, 'aria-label': title }), h('span')));
  const card = (...rows) => h('div', { class: 'card' }, rows);

  const profBox = h('div');
  const renderProfiles = () => {
    profBox.replaceChildren(...s.profiles.map((p, i) => h('div', { class: 'card' },
      line('Shown as', '', h('input', { type: 'text', value: p.label || '', placeholder: 'Team member', oninput: (ev) => { p.label = ev.target.value; } })),
      line('Name', '#SIGNER#', h('input', { type: 'text', value: p.name || '', oninput: (ev) => { p.name = ev.target.value; } })),
      line('Position', '#POSITION#', h('input', { type: 'text', value: p.position || '', oninput: (ev) => { p.position = ev.target.value; } })),
      h('div', { class: 'line' }, h('span', {}, 'Signs on behalf', h('small', {}, 'Writes “p.p.” before the stamp')), h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: p.pp, 'aria-label': 'p.p.', onchange: (ev) => { p.pp = ev.target.checked; } }), h('span'))),
      s.profiles.length > 1 ? h('div', { class: 'line' }, h('span'), h('button', { class: 'link danger', onclick: () => { s.profiles.splice(i, 1); if (s.activeProfile >= s.profiles.length) s.activeProfile = 0; renderProfiles(); } }, 'Remove signer')) : null)),
    h('button', { onclick: () => { s.profiles.push({ label: '', name: s.profiles[0] ? s.profiles[0].name : '', position: s.profiles[0] ? s.profiles[0].position : '', pp: true }); renderProfiles(); } }, 'Add signer'));
  };
  renderProfiles();
  const stampBox = h('div', { class: 'line stampline' });
  const stampInp = h('input', { type: 'file', class: 'vh', accept: 'image/png,image/jpeg' });
  const showStamp = () => stampBox.replaceChildren(
    s.stampDataUrl ? h('img', { class: 'stampprev', src: s.stampDataUrl, alt: 'Stamp' }) : h('span', {}, 'No image yet', h('small', {}, 'PNG with a transparent background. The signature is part of the image.')),
    h('div', { class: 'acts' }, s.stampDataUrl ? h('button', { class: 'link danger', onclick: () => { s.stampDataUrl = ''; showStamp(); } }, 'Remove') : null, h('label', { class: 'btn' }, s.stampDataUrl ? 'Replace…' : 'Choose image…', stampInp)));
  stampInp.addEventListener('change', () => { const f = stampInp.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { s.stampDataUrl = rd.result; showStamp(); }; rd.readAsDataURL(f); });
  showStamp();
  const pw = h('input', { type: 'password', value: s.ownerPassword || '', 'aria-label': 'Owner password', oninput: (ev) => { s.ownerPassword = ev.target.value; } });
  const eye = h('button', { onclick: () => { pw.type = pw.type === 'password' ? 'text' : 'password'; eye.textContent = pw.type === 'password' ? 'Show' : 'Hide'; } }, 'Show');

  const SECTIONS = [
    ['uni', 'University', () => !s.hostUni, () => [
      h('p', { class: 'muted' }, 'The tool writes these values where a form has the anchor.'),
      card(field('hostUni', 'Host university', '#HOSTUNI#'), field('erasmus', 'Erasmus code', '#ERASMUS#'), field('faculty', 'School or department', '#FACULTY#'), field('address', 'Address', '#ADDRESS#'), field('contact', 'Contact email', '#CONTACT#'), field('phone', 'Phone', '#PHONE#'), field('place', 'Place of signature', '#PLACE#'))]],
    ['sign', 'Signers and stamp', () => !s.stampDataUrl || !(s.profiles[0] || {}).name, () => [
      h('h3', {}, 'Stamp with signature'), h('div', { class: 'card' }, stampBox, field('stampWidthMm', 'Width in mm', '', 'number')),
      h('h3', {}, 'Signers'), h('p', { class: 'muted' }, 'Choose who signs at the top of the main window.'), profBox]],
    ['sec', 'Protection', () => false, () => [
      card(toggle('requireSignature', 'Require a digital signature', 'Recommended. Nobody can work without a certificate. PDF readers block changes to a signed PDF, and every change makes the signature invalid.')),
      h('h3', {}, 'Without a certificate'),
      card(toggle('lock', 'Lock the PDFs', 'Everyone can open and print them. Changes need the owner password.', true),
        line('Owner password', '', h('div', { class: 'acts' }, pw, eye), 'You also need it to add the departure part to a locked PDF later.'))]],
    ['checks', 'Checks', () => false, () => [
      card(line('Department', '', h('select', { onchange: (ev) => { s.department = ev.target.value; } }, h('option', { value: '', selected: !s.department }, 'All departments'), Object.entries(DEPARTMENTS).map(([k, l]) => h('option', { value: k, selected: s.department === k }, l))), 'Entries of other departments are hidden.')),
      card(toggle('autoCheck', 'Approve clear cases automatically', 'Only if there is nothing to note. Arrival: the first activity is one of the choices of the web form. Departure: the exam list shows the family name and a last regular exam on the departure date.')),
      h('h3', {}, 'Send back to the student if'),
      card(toggle('requireSelfCheckCode', 'The self-check code is missing or wrong', 'Not checked when the student could not add anchors.'),
        toggle('requireFileNames', 'The file names are wrong', 'Expected: Familyname_Firstname.pdf and Familyname_Firstname_exams.png.'),
        toggle('requireExamProof', 'The exam list is missing', 'Only for a departure or a stay.'))]],
    ['dates', 'Semester dates', () => false, () => [
      card(field('winterStart', 'Winter semester starts', 'MM-DD', 'text', 'Earlier arrival dates go back to the student.'), field('summerStart', 'Summer semester starts', 'MM-DD'), field('earliestDate', 'Earliest arrival for all entries', '', 'date', 'Usually empty.')),
      h('h3', {}, 'Retakes'),
      h('p', { class: 'muted' }, 'A retake is no last academic activity. The retake period starts on the Monday two weeks before the first lecture day and ends on the Saturday of the first lecture week.'),
      h('div', { class: 'card' }, KNOWN_LECTURE_STARTS.map((l) => { const p = retakePeriodFor(l); return h('div', { class: 'line' }, h('span', {}, `Lectures from ${fmtDate(l)}`), h('span', { class: 'muted' }, `${fmtDate(p.from)} to ${fmtDate(p.to)}`)); }),
        field('lectureStarts', 'More lecture starts', '', 'text', 'Add the new dates once a year, for example 11.10.2027, 10.04.2028.')),
      h('h3', {}, 'If the next lecture start is unknown'),
      card(field('winterRetakeFrom', 'Winter retakes from', 'MM-DD', 'text', 'Until 30 April.'), field('summerRetakeFrom', 'Summer retakes from', 'MM-DD', 'text', 'Until 31 October.'))]],
    ['mail', 'Emails', () => false, () => [
      card(toggle('emlDrafts', 'Save email drafts with the PDFs', 'One draft for each student, with the signed PDF or the reasons. Outlook opens it when you double-click the file. You check it and click Send.')),
      h('h3', {}, 'Signature'), h('p', { class: 'muted' }, 'Added below “Kind regards”.'),
      h('textarea', { rows: 4, 'aria-label': 'Signature', oninput: (ev) => { s.mailSignature = ev.target.value; } }, s.mailSignature || '')]],
    ['backup', 'Share with the team', () => false, () => [
      h('p', { class: 'muted' }, 'Export the settings once and give the file to your team. Everyone imports it and is ready. It never contains a certificate.'),
      card(h('div', { class: 'line' }, h('span', {}, 'Settings file', h('small', {}, 'It contains the stamp and the owner password. Store it like a password.')), h('div', { class: 'acts' }, importButton('Import…'), h('button', { onclick: () => download('confirmation-tool-settings.json', strToU8(JSON.stringify(s, null, 1)), 'application/json') }, 'Export'))))]],
    ['about', 'About', () => false, () => [
      card(h('div', { class: 'line' }, h('span', {}, 'Version'), h('span', { class: 'muted' }, TOOL_VERSION)),
        h('div', { class: 'line' }, h('span', {}, 'Your data', h('small', {}, 'The tool works offline and sends nothing. Entries are gone when you close the tab. Only the settings stay in this browser. The certificate is never stored.')))),
      h('p', { class: 'muted small' }, 'Contains: pdf.js (Apache-2.0), pdf-lib fork @cantoo/pdf-lib (MIT), fontkit (MIT), fflate (MIT), @signpdf (MIT), node-forge (BSD-3/GPL-2), Tesseract OCR with tesseract.js and the English model (Apache-2.0), Public Sans and Liberation Sans fonts (SIL OFL 1.1).')]],
  ];
  const nav = h('nav', { class: 'setnav' });
  const content = h('div', { class: 'setbody' });
  const built = {};
  const go = (k) => {
    nav.replaceChildren(...SECTIONS.map(([key, label, todo]) => h('button', { class: key === k ? 'on' : '', 'aria-current': key === k ? 'page' : null, onclick: () => go(key) }, label, todo() ? h('span', { class: 'todo', title: 'Something is missing here' }) : null)));
    if (!built[k]) built[k] = SECTIONS.find(([key]) => key === k)[3]();
    content.replaceChildren(...built[k]); content.scrollTop = 0; lastPane = k;
    const t = document.querySelector('dialog.settings h2'); if (t) t.textContent = SECTIONS.find(([key]) => key === k)[1];
  };
  go(tab);
  const dlg = sheet(SECTIONS.find(([key]) => key === tab)[1], h('div', { class: 'set' }, nav, content), [
    practice ? h('span', { class: 'muted grow' }, 'Practice: changes are not stored.') : null,
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: async () => { if (await applySettings(s, 'Settings saved')) dlg.close(); } }, 'Save'),
  ], { cls: 'settings', raw: true });
  dlg.setAttribute('aria-label', 'Settings');
}

function openCertificates(file = null) {
  const now = new Date();
  const box = h('div');
  const show = () => {
    const i = signer && signer.info;
    const days = i ? Math.round((i.notAfter - now) / 864e5) : 0;
    box.replaceChildren(...(i && !file ? [
      h('div', { class: 'card' },
        h('div', { class: 'line' }, h('span', {}, 'Name'), h('span', { class: 'muted' }, i.name)),
        i.email ? h('div', { class: 'line' }, h('span', {}, 'Email'), h('span', { class: 'muted' }, i.email)) : '',
        h('div', { class: 'line' }, h('span', {}, 'Issued by'), h('span', { class: 'muted' }, i.selfSigned ? 'Self-signed, for tests only' : i.issuer)),
        h('div', { class: 'line' }, h('span', {}, 'Valid until'), h('span', { class: i.notAfter < now || days < 30 ? 'warn-text' : 'muted' }, `${fmtDate(isoLocal(i.notAfter))}${i.notAfter < now ? ', expired' : days < 30 ? `, ${days} days left` : ''}`))),
      h('p', { class: 'muted' }, i.selfSigned ? 'PDF readers do not trust a self-signed certificate. Use it only for tests.' : 'PDF readers show this name on every finished form.'),
    ] : [
      h('p', { class: 'muted' }, 'Every finished PDF gets your digital signature. The tool forgets the certificate and the password when you close this tab.'),
      certForm(() => { file = null; startKey = ''; changed(); dlg.close(); toast(`Signing as ${signer.info.name}`); }, file),
    ]));
  };
  const stop = async () => { if (!(await okToRefill())) return; signer = null; entries.forEach(reset); forgetHistory(); startKey = ''; dlg.close(); changed(); toast('Certificate removed'); };
  const dlg = sheet('Certificate', box, [
    signer && !file ? h('button', { class: 'danger', onclick: stop }, 'Stop using it') : null, h('span', { class: 'grow' }),
    h('button', { onclick: () => dlg.close() }, signer && !file ? 'Done' : 'Cancel'),
  ], { cls: 'small' });
  show();
}

function openAnchors() {
  const groups = {};
  for (const [k, d] of Object.entries(ANCHORS)) (groups[d.group] = groups[d.group] || []).push([k, d]);
  const row = (a, l, copy = true) => h('div', { class: 'line' }, copy ? h('button', { class: 'link', title: 'Copy', onclick: () => copyText(a) }, a) : h('b', {}, a), h('span', { class: 'muted' }, l));
  const dlg = sheet('Anchor reference', h('div', { class: 'anch' },
    h('p', { class: 'muted' }, 'Students type these words into the empty fields of their form. Click a word to copy it.'),
    Object.entries(groups).map(([g, list]) => [h('h3', {}, g), h('div', { class: 'card' }, list.map(([k, d]) => row(`#${k}#`, d.label)))]),
    h('h3', {}, 'Options'),
    h('div', { class: 'card' }, row('#KEY:FILLED#', 'Already filled in. The tool only removes the anchor.', false), row('#KEY:ARR#', 'Belongs to the arrival part.', false), row('#KEY:DEP#', 'Belongs to the departure part. Filled in later.', false)),
    h('h3', {}, 'Also accepted'),
    h('div', { class: 'card' }, Object.entries(ALIASES).map(([a, k]) => row(`#${a}#`, `Same as #${k}#`, false)))), [h('button', { class: 'primary', onclick: () => dlg.close() }, 'Done')]);
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
async function loadCsvFile(f) {
  const raw = new Uint8Array(await f.arrayBuffer());
  const utf16 = raw[0] === 0xff && raw[1] === 0xfe ? 'utf-16le' : raw[0] === 0xfe && raw[1] === 0xff ? 'utf-16be' : '';
  let text = new TextDecoder(utf16 || 'utf-8').decode(raw);
  if (!utf16 && text.includes('\ufffd')) text = new TextDecoder('windows-1252').decode(raw); // not UTF-8
  const p = parseCSV(text);
  csv = { headers: p.headers, rows: p.rows, mapping: guessMapping(p.headers), defaultType: csv.defaultType };
  buildEntriesFromCSV();
}
/** Everything the user drops or chooses: export, PDFs, screenshots, settings file, certificate. */
async function handleFiles(files) {
  const zips = files.filter((f) => /\.zip$/i.test(f.name));
  if (zips.length) { files = files.filter((f) => !zips.includes(f)); for (const z of zips) files.push(...await fromZip(z)); if (!files.length) return; }
  const by = (re) => files.filter((f) => re.test(f.name));
  const json = by(/\.json$/i); const cert = by(/\.(p12|pfx)$/i); const csvs = by(/\.(csv|txt)$/i);
  const rest = files.filter((f) => ![...json, ...cert, ...csvs].includes(f));
  if (csvs.length || rest.length) { if (csvs.length && !(await okToRefill())) return; remember(files.length === 1 ? `Add ${files[0].name}` : 'Add files'); }
  if (json.length) await importSettings(json[0]);
  if (csvs.length && !practice && !datePicked) procDate = isoLocal(new Date()); // everything is filled in again anyway
  if (csvs.length) await loadCsvFile(csvs[0]);
  if (csvs.length > 1) toast('Only one export at a time. The tool uses the first one.');
  if (rest.length) await addPdfFiles(rest);
  changed();
  if (cert.length) openCertificates(cert[0]);
  if (csvs.length && missingColumns().length) openMapping();
}
// The list can be hidden. On a narrow window or with a large zoom it lies over the form and starts hidden.
const compact = window.matchMedia('(max-width: 860px)');
let sideOpen = true;
function layout() {
  document.body.classList.toggle('noside', !sideOpen);
  const b = $('#btnSide'); b.setAttribute('aria-expanded', String(sideOpen)); b.title = sideOpen ? 'Hide list' : 'Show list';
  if (working()) renderDetail();
}
/** Files of a drop. A folder (for example an unpacked ZIP) gives all files in it. */
async function droppedFiles(dt) {
  const plain = [...(dt?.files || [])]; const items = [...(dt?.items || [])].filter((x) => x.kind === 'file');
  // both are only valid during the event. Edge and Chrome read folders of a local page only with the first one, Firefox with the second
  const handles = items.map((x) => (x.getAsFileSystemHandle ? x.getAsFileSystemHandle().catch(() => null) : null));
  const roots = items.map((x) => (x.webkitGetAsEntry ? x.webkitGetAsEntry() : null));
  if (!roots.some((x) => x && x.isDirectory)) return plain;
  const out = []; const add = (f) => { if (f && !/^(\.|~\$|thumbs\.db|desktop\.ini)/i.test(f.name)) out.push(f); };
  const byHandle = async (d) => { if (d.kind === 'file') add(await d.getFile()); else for await (const x of d.values()) await byHandle(x); };
  const byEntry = async (en) => {
    if (en.isFile) { add(await new Promise((ok) => { en.file(ok, () => ok(null)); })); return; }
    const rd = en.createReader();
    for (;;) { const part = await new Promise((ok) => { rd.readEntries(ok, () => ok([])); }); if (!part.length) break; for (const x of part) await byEntry(x); }
  };
  for (let i = 0; i < items.length; i++) {
    const d = await handles[i];
    try { if (d) await byHandle(d); else if (roots[i]) await byEntry(roots[i]); } catch (err) { console.warn(err); }
  }
  if (!out.length) toast('This folder cannot be read. Open it, select all files and drop them here.', null, 8000);
  return out;
}
function endDrag() { depth = 0; document.body.classList.remove('dragging'); }
let depth = 0;

window.addEventListener('DOMContentLoaded', () => {
  $('#btnSide').addEventListener('click', () => { sideOpen = !sideOpen; layout(); });
  const fit = () => { sideOpen = !compact.matches; layout(); };
  compact.addEventListener('change', fit); fit();
  $('#btnMenu').addEventListener('click', (ev) => mainMenu(ev.currentTarget));
  $('#btnAdd').addEventListener('click', () => $('#inAll').click());
  $('#btnZip').addEventListener('click', exportZip);
  $('#btnSigner').addEventListener('click', (ev) => signerPopover(ev.currentTarget));
  $('#btnEndPractice').addEventListener('click', endPractice);
  $('#search').addEventListener('input', (ev) => { query = ev.target.value.trim(); renderList(); });
  $('#inAll').addEventListener('change', async (ev) => { const fs = [...ev.target.files]; ev.target.value = ''; await handleFiles(fs); });
  // drop files anywhere on the page
  window.addEventListener('dragenter', (ev) => { if ([...(ev.dataTransfer?.types || [])].includes('Files')) { depth++; document.body.classList.add('dragging'); } });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) endDrag(); });
  window.addEventListener('dragover', (ev) => { if (!dragItem) ev.preventDefault(); });
  window.addEventListener('drop', async (ev) => {
    ev.preventDefault(); endDrag();
    if (dragItem) { dragItem = null; return; }
    if (document.querySelector('dialog[open]')) return;
    const fs = await droppedFiles(ev.dataTransfer); if (!fs.length) return;
    // one PDF dropped while an entry without PDF is open belongs to this entry
    if (fs.length === 1 && isEntry(selected) && cat(selected) === 'missing' && /\.pdf$/i.test(fs[0].name)) attachTo(selected, fs); else handleFiles(fs);
  });
  document.addEventListener('mousedown', (ev) => { if (openPop && !openPop.el.contains(ev.target) && !openPop.anchor.contains(ev.target)) closePop(); });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { if (openPop) { const a = openPop.anchor; closePop(true); a.focus(); } else if (ev.target === $('#search')) { $('#search').value = ''; query = ''; render(); reveal(true); } return; }
    if (openPop || document.querySelector('dialog[open]')) return;
    const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(ev.target.tagName);
    const cmd = ev.metaKey || ev.ctrlKey; const key = ev.key.toLowerCase();
    if (cmd && key === ',') { ev.preventDefault(); openSettings(); return; }
    if (cmd && !typing && (key === 'z' || key === 'y')) { ev.preventDefault(); if (key === 'y' || ev.shiftKey) redo(); else undo(); return; }
    if (!working()) return;
    if (cmd && ev.key.toLowerCase() === 'f') { ev.preventDefault(); $('#search').focus(); $('#search').select(); return; }
    if (typing && !(ev.target.id === 'search' && ['ArrowDown', 'ArrowUp'].includes(ev.key))) return;
    if (cmd || ev.altKey) return;
    if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && !ev.target.closest('#pages, .ibody')) { ev.preventDefault(); step(ev.key === 'ArrowDown' ? 1 : -1); }
    else if (ev.key === 'Enter' && !ev.repeat && !(ev.target.tagName === 'BUTTON' && ev.target.id !== 'btnApprove' && !ev.target.matches('.row.on')) && ev.target.tagName !== 'SUMMARY') {
      ev.preventDefault();
      // Enter counts only when the person can see the form of this entry
      if (selected && shown.uid === selected.uid && performance.now() - shown.at > 350) approve();
    }
  });
  let rz = 0;
  window.addEventListener('resize', () => { closePop(); clearTimeout(rz); rz = setTimeout(() => { if (working()) renderDetail(); }, 150); });
  window.addEventListener('beforeunload', (ev) => { if (unsaved && !practice) { ev.preventDefault(); ev.returnValue = ''; } });
  render();
});

// for tests
window.__tool = {
  get entries() { return entries; }, get settings() { return settings; }, set settings(v) { settings = v; entries.forEach(reset); startKey = ''; changed(); },
  get idle() { return !running && !entries.some((e) => e.file && !e.result && setupReady()); }, get selected() { return selected; }, set date(d) { procDate = d; datePicked = true; entries.forEach(reset); changed(); }, cat, select, get practice() { return !!practice; },
};
