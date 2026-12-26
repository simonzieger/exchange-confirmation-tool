// UI of the Confirmation Tool. Everything runs locally in the browser.
import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { zipSync, strToU8 } from 'fflate';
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
  setTimeout(() => { t.remove(); if (toastEl === t) toastEl = null; }, action ? Math.max(ms, 6000) : ms);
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
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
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
  for (const f of DATE_FIELDS) r[f] = parseDate(r[f]);
  r.requestType = normalizeRequestType(r.requestType) || csv.defaultType || '';
  // short IDs of select fields (web form export) -> readable labels
  for (const [f, map] of Object.entries(SELECT_LABELS)) if (map[String(r[f]).toLowerCase()]) r[f] = map[String(r[f]).toLowerCase()];
  if (/^\d{4}$/.test(r.acadYear)) r.acadYear = `${r.acadYear}/${String((Number(r.acadYear) + 1) % 100).padStart(2, '0')}`;
  return r;
}

// Department filter: with a department in the settings, each team sees only its own entries
let otherDept = 0;
const deptOf = (r) => { const t = String(r.department || '').trim().toLowerCase(); for (const [k, l] of Object.entries(DEPARTMENTS)) if (t === k || t === l.toLowerCase()) return k; return t; };
function buildEntriesFromCSV() {
  const byHand = entries.filter((e) => e.manual);
  const fromCsv = entries.filter((e) => !e.manual);
  const keepFiles = fromCsv.filter((e) => e.file).map((e) => e.file);
  const all = csv.rows.map((row) => ({ uid: uidCounter++, record: rowToRecord(row), file: null, result: null, checked: false }));
  const mine = settings.department ? all.filter((e) => !e.record.department || deptOf(e.record) === settings.department) : all;
  otherDept = all.length - mine.length;
  const keepProofs = looseProofs.concat(fromCsv.filter((e) => e.proof).map((e) => e.proof));
  entries = mine.concat(byHand);
  looseFiles = looseFiles.concat(keepFiles);
  looseProofs = [];
  autoAssign();
  for (const f of keepProofs) assignProof(f);
  selected = null;
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------
const normName = (s) => String(s || '').toLowerCase().split(/[\\/]/).pop().replace(/\s+/g, ' ').trim();
function autoAssign() {
  const still = [];
  for (const f of looseFiles) {
    const n = normName(f.name);
    const hits = entries.filter((e) => !e.file && e.record.fileName && (normName(e.record.fileName) === n || normName(e.record.fileName).includes(n) || n.includes(normName(e.record.fileName))));
    if (hits.length === 1) { hits[0].file = f; hits[0].result = null; continue; }
    // fallback: the student's family name in the file name (e.g. Rossi_Giulia_Arrival.pdf)
    const pool = hits.length ? hits : entries.filter((e) => !e.file);
    const plain = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const byName = pool.filter((e) => plain(e.record.lastName).length >= 3 && plain(n).includes(plain(e.record.lastName)));
    if (byName.length === 1) { byName[0].file = f; byName[0].result = null; } else still.push(f);
  }
  looseFiles = still;
}
async function addPdfFiles(fileList) {
  for (const f of fileList) {
    const isImg = PROOF_RE.test(f.name);
    if (!/\.pdf$/i.test(f.name) && !isImg) { toast(`${f.name}: only PDF, PNG or JPG files`); continue; }
    const file = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), type: isImg ? 'image' : 'pdf' };
    // exam list screenshot? matched by the file name in the "screenshot" column
    if (assignProof(file, !isImg)) continue;
    looseFiles.push(file);
  }
  autoAssign();
}
// exam list screenshot: matched by the file name in the "screenshot" column, then by the family name (images only)
function assignProof(file, pdfOnlyByColumn = false) {
  const n = normName(file.name);
  const proofHits = entries.filter((e) => !e.proof && e.record.screenshot && (normName(e.record.screenshot) === n || normName(e.record.screenshot).includes(n) || n.includes(normName(e.record.screenshot))));
  const attach = (e) => { e.proof = file; reset(e); };
  if (proofHits.length === 1) { attach(proofHits[0]); return true; }
  if (pdfOnlyByColumn) return false;
  const plain = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const byName = entries.filter((e) => !e.proof && plain(e.record.lastName).length >= 3 && plain(n).includes(plain(e.record.lastName)));
  if (byName.length === 1) attach(byName[0]); else looseProofs.push(file);
  return true;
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
    res = { status: 'error', reasons: [], warnings: [], staffErrors: ['Unexpected error: ' + err.message], marks: [] };
  }
  if (stale()) return;
  const check = await runAutoCheck(e, res);
  if (stale()) return;
  Object.assign(e, { result: res, exam: check.exam, auto: check.auto, checked: check.approve, autoChecked: check.approve });
  if (check.approve) unsaved = true;
}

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
  let n = 0;
  for (const e of entries) {
    if (!e.result || !READY.includes(e.result.status) || !e.result.output) continue;
    if (onlyChecked && !e.checked) continue;
    let name = outputName(e.record, e.result.phase);
    while (files[name]) name = name.replace(/\.pdf$/, '_2.pdf');
    files[name] = e.result.output; n++;
  }
  if (!n && !(settings.emlDrafts && entries.some((e) => cat(e) === 'rejected'))) { toast('Nothing to save yet. Approve a form first.'); return; }
  if (settings.emlDrafts) {
    for (const e of entries) {
      if (!e.result || !e.record.email) continue;
      const ready = READY.includes(e.result.status) && e.result.output && (!onlyChecked || e.checked);
      if (!ready && e.result.status !== 'rejected') continue;
      let name = 'email-drafts/' + emlName(e);
      while (files[name]) name = name.replace(/\.eml$/, '_2.eml');
      files[name] = strToU8(emlDraft(e));
    }
  }
  files['results.csv'] = strToU8(resultsCSV());
  savedAs = `${practice ? 'practice_' : ''}confirmations_${today()}.zip`;
  download(savedAs, zipSync(files, { level: 6 }), 'application/zip');
  unsaved = false;
  if (entries.some((e) => cat(e) === 'review')) toast(`Saved ${n} PDF${n === 1 ? '' : 's'} as ${savedAs}`); else selected = null;
  render();
}
function resultsCSV() {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Entry ID', 'Family name', 'First name', 'Request type', 'Input file', 'Status', 'Phase', 'Approved', 'Output file', 'Reasons (for the student)', 'Warnings / staff notes'].map(esc).join(';')];
  for (const e of entries) {
    const r = e.result || {};
    lines.push([e.record.id, e.record.lastName, e.record.firstName, e.record.requestType, e.file?.name, r.status || 'not processed', r.phase,
      e.checked ? (e.autoChecked ? 'automatically' : 'yes') : 'no', r.output ? outputName(e.record, r.phase) : '', (r.reasons || []).join(' | '), [...(r.staffErrors || []), ...(r.warnings || [])].join(' | ')].map(esc).join(';'));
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
    ? 'please find attached your form with the signed arrival part.\n\nAfter your last academic activity, please edit your entry on the web form page: enter your departure date, add the screenshot of your exam list and upload exactly this PDF again, without changes. We then sign the departure part.'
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
    `To: ${rec.email || ''}`, `Subject: ${mimeWord(subject)}`, 'X-Unsent: 1', 'MIME-Version: 1.0',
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
const working = () => (entries.length || looseFiles.length || looseProofs.length) && setupReady();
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
function renderList() {
  const box = $('#list');
  const top = box.scrollTop;
  const kids = [];
  for (const [k, label] of GROUPS) {
    const items = itemsOf(k);
    if (!items.length) continue;
    const shut = closed.has(k) && !query;
    kids.push(h('button', { class: `ghead${shut ? ' shut' : ''}`, 'aria-expanded': String(!shut), tabindex: '-1', onclick: () => { if (closed.has(k)) closed.delete(k); else closed.add(k); renderList(); } },
      h('span', {}, label), h('span', { class: 'cnt' }, String(items.length)), icon('down')));
    if (shut) continue;
    for (const it of items) {
      const on = it === selected;
      const mark = k === 'review' ? h('span', { class: 'dot' }) : k === 'busy' ? h('span', { class: 'spin' }) : h('span', { class: 'mk' }, icon(it.type === 'image' ? 'image' : MARK[k]));
      const row = h('div', { class: `row k-${k}${on ? ' on' : ''}`, role: 'option', id: `row-${isEntry(it) ? it.uid : 'f' + [...looseFiles, ...looseProofs].indexOf(it)}`, 'aria-selected': String(on), onclick: () => { select(it); box.focus({ preventScroll: true }); } },
        mark,
        h('span', { class: 'rt' }, h('span', { class: 'nm' }, isEntry(it) ? nameOf(it) : it.name), h('span', { class: 'sb' }, isEntry(it) ? rowDetail(it, k) : (it.type === 'image' ? 'Exam list' : 'Form'))));
      if (isEntry(it)) {
        row.addEventListener('dragover', (ev) => { ev.preventDefault(); row.classList.add('target'); });
        row.addEventListener('dragleave', () => row.classList.remove('target'));
        row.addEventListener('drop', (ev) => { const fs = [...(ev.dataTransfer?.files || [])].filter((f) => /\.pdf$/i.test(f.name) || PROOF_RE.test(f.name)); if (!fs.length || ev.dataTransfer.files.length > 2) return; ev.preventDefault(); ev.stopPropagation(); endDrag(); attachTo(it, fs); });
      }
      kids.push(row);
    }
  }
  if (!kids.length) kids.push(h('div', { class: 'none' }, query ? `Nothing found for “${query}”.` : 'No entries.'));
  if (otherDept && !query) kids.push(h('div', { class: 'none small' }, `${plural(otherDept, 'entry', 'entries')} of other departments hidden.`));
  box.replaceChildren(...kids);
  box.scrollTop = top;
  const sel = box.querySelector('.row.on');
  box.setAttribute('aria-activedescendant', sel ? sel.id : '');
  // signer at the bottom of the list
  const prof = settings.profiles[settings.activeProfile] || {};
  const label = prof.label || prof.name || 'Signer';
  $('#signerName').textContent = prof.pp && !/p\.p\./.test(label) ? `${label} (p.p.)` : label;
  $('#signerSub').textContent = `${procDate === isoLocal(new Date()) ? 'Today,' : 'Dated'} ${fmtDate(procDate)}${signer ? '' : ', no certificate'}`;
}
function select(it) {
  selected = it; view = 'auto'; zoom = 0;
  render();
  const el = $('#list .row.on'); if (el) el.scrollIntoView({ block: 'nearest' });
}
function step(d) {
  const p = visible(); if (!p.length) return;
  const i = p.indexOf(selected);
  select(p[i < 0 ? 0 : Math.max(0, Math.min(p.length - 1, i + d))]);
}

// --- approve ---------------------------------------------------------------
let lastApproved = null;
function approve() {
  const e = selected;
  if (!isEntry(e) || cat(e) !== 'review') return;
  const list = itemsOf('review'); const i = list.indexOf(e);
  e.checked = true; e.autoChecked = false; unsaved = true; lastApproved = e;
  const next = list[i + 1] || list[i - 1] || entries.find((x) => cat(x) === 'review') || null;
  selected = next; view = 'auto'; zoom = 0;
  render();
  const el = $('#list .row.on'); if (el) el.scrollIntoView({ block: 'nearest' });
  toast(`${nameOf(e)} approved`, ['Undo', () => unapprove(e)]);
}
function unapprove(e) {
  if (!entries.includes(e)) return;
  e.checked = false; e.autoChecked = false; if (lastApproved === e) lastApproved = null;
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
      const list = itemsOf('review'); const i = list.indexOf(e);
      e.before = e.result; e.rev++; e.checked = false;
      e.result = { ...e.result, status: 'rejected', reasons, warnings: [], output: null };
      dlg.close();
      select(list[i + 1] || list[i - 1] || e);
      toast(`${nameOf(e)} goes back to the student`, ['Show', () => select(e)]);
    } }, 'Send back')]);
  box.focus();
}

// --- detail: document in the middle, check on the right ----------------------
let view = 'auto'; // filled | original | exam
let zoom = 0; // 0 = fit width
let hideInspector = false;
const viewsOf = (e) => [READY.includes(e.result && e.result.status) && e.result.output && ['filled', 'Filled in'], e.file && ['original', 'Original'], e.proof && ['exam', 'Exam list']].filter(Boolean);
function renderDetail() {
  const doc = $('#doc'); const insp = $('#insp');
  const e = selected;
  if (!e) { doc.className = 'plain'; insp.hidden = true; pageKey = ''; $('#docbar').replaceChildren(); $('#pages').replaceChildren(overview()); return; }
  if (!isEntry(e)) { renderLoose(e); return; }
  const k = cat(e);
  const views = viewsOf(e);
  let v = view;
  if (v === 'auto' || !views.some(([x]) => x === v)) v = views.length ? views[0][0] : '';
  doc.className = '';
  $('#docbar').replaceChildren(
    h('div', { class: 'dt' }, h('h2', {}, nameOf(e)), h('p', {}, [TYPE_LABEL[e.record.requestType], e.record.homeUni].filter(Boolean).join(', '))),
    ...(views.length > 1 ? [h('div', { class: 'seg', role: 'tablist' }, views.map(([x, l]) => h('button', { role: 'tab', 'aria-selected': String(x === v), class: x === v ? 'on' : '', onclick: () => { view = x; zoom = 0; renderDetail(); } }, l)))] : []),
    h('div', { class: 'tools' },
      v ? [h('button', { class: 'ib', title: 'Smaller', 'aria-label': 'Smaller', onclick: () => setZoom(-1) }, icon('minus')), h('button', { class: 'ib', title: 'Larger', 'aria-label': 'Larger', onclick: () => setZoom(1) }, icon('plus'))] : null,
      h('button', { class: 'ib', id: 'btnMore', title: 'More', 'aria-label': 'More actions for this entry', onclick: (ev) => entryMenu(e, ev.currentTarget) }, icon('more')),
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
  return h('div', { class: 'ask' },
    h('button', { class: 'dz', onclick: () => pickFor(e) }, icon('drop'), h('b', {}, `Add the PDF of ${nameOf(e)}`), h('span', {}, e.record.fileName ? `The export names it ${e.record.fileName}` : 'Drop it here or click to choose it')),
    looseFiles.length ? h('div', { class: 'grp' }, h('h3', {}, 'Is it one of these?'), h('div', { class: 'rows' }, looseFiles.map((f) => h('button', { class: 'rowbtn', onclick: () => { looseFiles.splice(looseFiles.indexOf(f), 1); setFile(e, f); } }, icon('file'), f.name)))) : null,
    h('div', { class: 'center' }, h('button', { class: 'link', onclick: () => openEdit(e) }, 'Edit data'), h('button', { class: 'link danger', onclick: () => removeEntry(e) }, 'Delete entry')));
}

function renderLoose(f) {
  $('#doc').className = '';
  $('#docbar').replaceChildren(h('div', { class: 'dt' }, h('h2', {}, f.name), h('p', {}, 'Not matched to an entry')));
  const img = f.type === 'image';
  const pool = entries.filter((e) => (img ? !e.proof : !e.file));
  const drop = () => { const a = img ? looseProofs : looseFiles; a.splice(a.indexOf(f), 1); };
  const insp = $('#insp'); insp.hidden = false;
  insp.replaceChildren(h('div', { class: 'ibody' },
    h('div', { class: 'verdict v-warn' }, h('h3', {}, 'Whose file is this?'), h('p', {}, 'Look at the name in the document and choose the student.')),
    pool.length ? h('div', { class: 'rows' }, pool.map((e) => h('button', { class: 'rowbtn', onclick: () => { drop(); setFile(e, f); } }, h('span', {}, h('b', {}, nameOf(e)), h('small', {}, TYPE_LABEL[e.record.requestType] || ''))))) : h('p', { class: 'muted' }, 'Every entry already has a file.')),
  h('div', { class: 'ifoot one' },
    img ? null : h('button', { onclick: () => { drop(); const e = newEntry(); entries.push(e); setFile(e, f); openEdit(e); } }, 'New entry with this PDF'),
    h('button', { class: 'danger', onclick: () => { drop(); selected = null; render(); } }, 'Remove file')));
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
  const edit = () => h('button', { onclick: () => openEdit(e) }, 'Edit data');

  if (k === 'busy') body.append(h('div', { class: 'verdict' }, h('h3', {}, h('span', { class: 'spin' }), res && res.note ? res.note : 'Filling in the form')));
  if (k === 'review') {
    body.append(notes.length ? verdict('warn', 'Please look at this', list(notes)) : verdict('ok', 'No problems found', h('p', {}, 'Check the yellow values, the stamp and that no field is empty.')));
    foot.append(h('button', { class: 'primary big', id: 'btnApprove', onclick: approve }, 'Approve', h('kbd', {}, '↩')), h('button', { onclick: () => sendBack(e) }, 'Send back'), edit());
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
      e.before ? h('button', { onclick: () => { e.result = e.before; e.before = null; e.rev++; e.drafted = false; select(e); } }, 'Undo send back') : edit());
  }
  if (k === 'staff') {
    body.append(verdict('warn', res.status === 'manual' ? 'Please fill in this form by hand' : 'The tool cannot finish this form', list(notes)));
    foot.append(h('button', { class: 'big', onclick: () => download(e.file.name, e.file.bytes, 'application/pdf') }, icon('download'), 'Save the original PDF'), h('button', { onclick: () => { reset(e); changed(); } }, 'Fill in again'), edit());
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
  if (running) return h('div', { class: 'ask center' }, h('span', { class: 'spin big' }), h('h2', {}, 'Filling in the forms'), h('p', { class: 'muted' }, 'You can start to review as soon as the first form is ready.'));
  const n = count('approved'); const review = count('review'); const back = count('rejected');
  const lines = [['approved', 'approved'], ['review', 'to review'], ['staff', 'need your help'], ['loose', 'files without an entry'], ['missing', 'without a PDF'], ['rejected', 'back to the student']].filter(([k]) => count(k));
  const allDone = !review && (n || back);
  return h('div', { class: 'ask center' },
    allDone ? h('span', { class: 'bigcheck' }, icon('check')) : null,
    h('h2', {}, savedAs && !unsaved && allDone ? 'Saved' : allDone ? 'All reviewed' : review ? `${plural(review, 'form')} to review` : 'Nothing to review yet'),
    h('p', { class: 'muted' }, savedAs && !unsaved && allDone ? `The file is ${savedAs} in your downloads. Next, add each PDF to its entry in the web form.`
      : allDone ? 'Save the finished PDFs now. The results list is included.' : review ? 'Choose a form on the left.' : 'Drop the missing PDFs anywhere on this page.'),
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
  const show = () => { if (stop()) return; box.replaceChildren(stack); if (!same) box.scrollTop = 0; if (shown.uid !== e.uid) shown = { uid: e.uid, at: performance.now() }; };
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
      h('div', { class: 'acts' }, importButton('Import settings file', 'primary big')),
      h('div', { class: 'grp' }, h('h3', {}, 'Or enter the data yourself'), h('div', { class: 'rows' }, basics.map((x) => h('button', { class: `rowbtn${x.ok ? ' done' : ''}`, onclick: () => openSettings(x.tab) },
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
      h('p', { class: 'lead' }, 'The export of the web form, the PDFs and the exam lists, all together.'),
      h('button', { class: 'dz huge', id: 'dzAll', onclick: () => $('#inAll').click() }, icon('drop'), h('b', {}, 'Choose files'), h('span', {}, 'or drop them anywhere on this page')),
      h('p', { class: 'lead sm' }, 'The tool fills in, stamps and signs every form. You check the result and save the PDFs.'),
      tryIt, privacy));
  }
}

function certForm(done, preset = null) {
  let file = preset;
  const inp = h('input', { type: 'file', accept: '.p12,.pfx,application/x-pkcs12', class: 'vh', tabindex: '-1' });
  const lbl = h('span', {}, file ? file.name : 'Choose certificate');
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
      entries.forEach(reset);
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
function ask(title, text, action, danger = false) {
  return new Promise((resolve) => {
    let ok = false;
    const dlg = h('dialog', { class: 'alert' }, h('h2', {}, title), h('p', {}, text),
      h('div', { class: 'acts' }, h('button', { onclick: () => dlg.close() }, 'Cancel'), h('button', { class: danger ? 'primary red' : 'primary', autofocus: true, onclick: () => { ok = true; dlg.close(); } }, action)));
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
  practice = { settings, signer, procDate, csv, entries, looseFiles, looseProofs, otherDept, unsaved, savedAs };
  settings = { ...DEFAULT_SETTINGS, ...data.config.settings };
  signer = null; procDate = data.config.date; entries = []; looseFiles = []; looseProofs = []; otherDept = 0; unsaved = false; savedAs = ''; selected = null; query = ''; $('#search').value = '';
  csv = { headers: [], rows: [], mapping: {}, defaultType: '' };
  await handleFiles(Object.entries(data.files).map(([n, b]) => new File([b64ToBytes(b)], n)));
}
function endPractice() {
  if (!practice) return;
  entries.forEach((e) => { e.rev++; });
  ({ settings, signer, procDate, csv, entries, looseFiles, looseProofs, otherDept, unsaved, savedAs } = practice);
  practice = null; selected = null; startKey = '';
  changed();
}
async function startOver() {
  if (unsaved && !(await ask('Remove all entries?', 'Some approved PDFs are not saved yet. They are lost if you continue.', 'Remove all', true))) return;
  if (practice) { endPractice(); return; }
  entries.forEach((e) => { e.rev++; });
  entries = []; looseFiles = []; looseProofs = []; otherDept = 0; unsaved = false; savedAs = ''; selected = null; lastApproved = null;
  csv = { headers: [], rows: [], mapping: {}, defaultType: '' };
  startKey = '';
  render();
}

// ---------------------------------------------------------------------------
// Menus and popovers
// ---------------------------------------------------------------------------
let openPop = null;
function closePop() { if (openPop) { const p = openPop; openPop = null; p.el.remove(); p.anchor.classList.remove('open'); p.anchor.setAttribute('aria-expanded', 'false'); } }
function popover(anchor, el, { up = false, left = false } = {}) {
  const again = openPop && openPop.anchor === anchor;
  closePop();
  if (again) return;
  document.body.append(el);
  anchor.classList.add('open'); anchor.setAttribute('aria-expanded', 'true');
  const b = anchor.getBoundingClientRect();
  const y = up ? b.top - el.offsetHeight - 6 : b.bottom + 6;
  el.style.top = `${Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8))}px`;
  el.style.left = `${Math.max(8, Math.min(left ? b.left : b.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 8))}px`;
  openPop = { el, anchor };
  const f = el.querySelector('button, input'); if (f) f.focus({ preventScroll: true });
}
function menu(anchor, items) {
  const m = h('div', { class: 'menu', role: 'menu' }, items.filter(Boolean).map((it) => (it === '-' ? h('hr') : h('button', { role: 'menuitem', class: it[3] || '', onclick: () => { closePop(); it[2](); } }, icon(it[0]), it[1]))));
  m.addEventListener('keydown', (ev) => {
    if (!['ArrowDown', 'ArrowUp'].includes(ev.key)) return;
    ev.preventDefault(); ev.stopPropagation();
    const bs = [...m.querySelectorAll('button')]; const i = bs.indexOf(document.activeElement);
    bs[(i + (ev.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length].focus();
  });
  popover(anchor, m);
}
function entryMenu(e, anchor) {
  const k = cat(e); const r = e.record;
  menu(anchor, [
    ['edit', 'Edit data', () => openEdit(e)],
    ['file', e.file ? 'Replace the PDF' : 'Add the PDF', () => pickFor(e)],
    e.file && ['redo', 'Fill in again', () => { reset(e); changed(); }],
    e.file && ['x', 'Remove the PDF from this entry', () => { looseFiles.push(e.file); e.file = null; reset(e); changed(); }],
    '-',
    ['review', 'approved'].includes(k) && ['download', 'Save this PDF', () => savePdf(e)],
    ['review', 'approved', 'rejected'].includes(k) && r.email && ['mail', 'Create email draft', () => draftFor(e)],
    k === 'rejected' && ['copy', 'Copy the reasons', () => copyText(e.result.reasons.join('\n'))],
    ['trash', 'Delete entry', () => removeEntry(e), 'danger'],
  ]);
}
function mainMenu(anchor) {
  menu(anchor, [
    ['plus', 'New entry by hand', () => { const e = newEntry(); entries.push(e); selected = e; render(); openEdit(e, true); }],
    csv.headers.length && ['table', 'Columns of the export', openMapping],
    ['hash', 'Anchor reference', openAnchors],
    working() && '-',
    working() && ['download', 'Save the results list', () => download(`results_${today()}.csv`, strToU8(resultsCSV()), 'text/csv')],
    count('review') && [includeUnreviewed ? 'check' : 'file', includeUnreviewed ? 'Unreviewed PDFs are included' : 'Include unreviewed PDFs when saving', () => { includeUnreviewed = !includeUnreviewed; render(); }],
    working() && '-',
    working() && ['trash', 'Remove all entries', startOver, 'danger'],
  ]);
}
// who signs, on which date, with which certificate
function signerPopover(anchor) {
  const set = async (fn) => { closePop(); if (!(await okToRefill())) return; fn(); entries.forEach(reset); changed(); };
  const date = h('input', { type: 'date', id: 'procDate', value: procDate, onchange: (ev) => { const v = ev.target.value; if (v) set(() => { procDate = v; }); } });
  popover(anchor, h('div', { class: 'pop' },
    h('h3', {}, 'Sign as'),
    h('div', { class: 'rows' }, settings.profiles.map((p, i) => h('button', { class: `rowbtn${i === settings.activeProfile ? ' sel' : ''}`, onclick: () => { if (i === settings.activeProfile) closePop(); else set(() => { settings = { ...settings, activeProfile: i }; saveSettings(); }); } },
      h('span', {}, h('b', {}, p.label || p.name || `Profile ${i + 1}`), h('small', {}, `${p.pp ? 'p.p. ' : ''}${p.name || 'no name yet'}`)), i === settings.activeProfile ? icon('check') : null))),
    h('label', { class: 'line' }, 'Date of signature', date),
    h('div', { class: 'line' }, h('span', {}, 'Certificate', h('small', {}, signer ? signer.info.name : 'not loaded')), h('button', { id: 'btnCert', onclick: () => { closePop(); openCertificates(); } }, signer ? 'Details' : 'Load'))), { up: true, left: true });
}

// ---------------------------------------------------------------------------
// Actions on one entry
// ---------------------------------------------------------------------------
function emptyRecord() { const r = {}; for (const [f] of FIELDS) r[f] = ''; r.requestType = csv.defaultType || ''; return r; }
const newEntry = () => ({ uid: uidCounter++, record: emptyRecord(), file: null, result: null, checked: false, manual: true });
function setFile(e, file) {
  if (file.type === 'image') { e.proof = file; if (!e.record.screenshot) e.record.screenshot = file.name; } else e.file = file;
  reset(e); selected = e; view = 'auto';
  changed();
}
async function attachTo(e, list) {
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
  entries.splice(i, 1); selected = null; render();
  toast(`${nameOf(e)} deleted`, ['Undo', () => { entries.splice(i, 0, e); select(e); }]);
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
        inp = h('input', { type: 'date', value: e.record[field] || '' });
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
    for (const [f] of FIELDS) if (inputs[f]) e.record[f] = inputs[f].value.trim();
    reset(e);
    dlg.close(); changed();
  };
  const dlg = sheet(isNew ? 'New entry' : nameOf(e), body, [
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: save }, 'Save'),
  ], { cls: 'wide', onclose: () => { if (isNew && !e.file && !e.record.lastName && !e.record.firstName) { const i = entries.indexOf(e); if (i >= 0) { entries.splice(i, 1); selected = null; render(); } } } });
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
    h('button', { class: 'primary', onclick: async () => { dlg.close(); if (!(await okToRefill())) return; csv.mapping = map; csv.defaultType = def; buildEntriesFromCSV(); changed(); } }, 'Use these columns'),
  ]);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function openSettings(tab = 'uni') {
  const s = JSON.parse(JSON.stringify(settings));
  const line = (label, sub, control, hint = '') => h('div', { class: 'line' }, h('span', {}, label, sub ? h('small', {}, sub) : null, hint ? h('small', {}, hint) : null), control);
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
    h('div', { class: 'acts' }, s.stampDataUrl ? h('button', { class: 'link danger', onclick: () => { s.stampDataUrl = ''; showStamp(); } }, 'Remove') : null, h('label', { class: 'btn' }, s.stampDataUrl ? 'Replace' : 'Choose image', stampInp)));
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
      h('h3', {}, 'Signers'), h('p', { class: 'muted' }, 'Choose who signs at the bottom left of the main window.'), profBox]],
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
      card(h('div', { class: 'line' }, h('span', {}, 'Settings file', h('small', {}, 'It contains the stamp and the owner password. Store it like a password.')), h('div', { class: 'acts' }, importButton('Import'), h('button', { onclick: () => download('confirmation-tool-settings.json', strToU8(JSON.stringify(s, null, 1)), 'application/json') }, 'Export'))))]],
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
    content.replaceChildren(...built[k]); content.scrollTop = 0;
  };
  go(tab);
  const dlg = sheet('Settings', h('div', { class: 'set' }, nav, content), [
    practice ? h('span', { class: 'muted grow' }, 'Practice: changes are not stored.') : null,
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: async () => { if (await applySettings(s, 'Settings saved')) dlg.close(); } }, 'Save'),
  ], { cls: 'settings', raw: true });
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
  const stop = async () => { if (!(await okToRefill())) return; signer = null; entries.forEach(reset); startKey = ''; dlg.close(); changed(); toast('Certificate removed'); };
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
  let text = await f.text();
  if (text.includes('\ufffd')) text = new TextDecoder('windows-1252').decode(new Uint8Array(await f.arrayBuffer())); // not UTF-8
  const p = parseCSV(text);
  csv = { headers: p.headers, rows: p.rows, mapping: guessMapping(p.headers), defaultType: csv.defaultType };
  buildEntriesFromCSV();
}
/** Everything the user drops or chooses: export, PDFs, screenshots, settings file, certificate. */
async function handleFiles(files) {
  const by = (re) => files.filter((f) => re.test(f.name));
  const json = by(/\.json$/i); const cert = by(/\.(p12|pfx)$/i); const csvs = by(/\.(csv|txt)$/i);
  const rest = files.filter((f) => ![...json, ...cert, ...csvs].includes(f));
  if (json.length) await importSettings(json[0]);
  if (csvs.length) { if (!(await okToRefill())) return; await loadCsvFile(csvs[0]); }
  if (csvs.length > 1) toast('Only one export at a time. The tool uses the first one.');
  if (rest.length) await addPdfFiles(rest);
  changed();
  if (cert.length) openCertificates(cert[0]);
  if (csvs.length && missingColumns().length) openMapping();
}
function endDrag() { depth = 0; document.body.classList.remove('dragging'); }
let depth = 0;

window.addEventListener('DOMContentLoaded', () => {
  $('#btnSettings').addEventListener('click', () => openSettings());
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
  window.addEventListener('dragover', (ev) => ev.preventDefault());
  window.addEventListener('drop', (ev) => {
    ev.preventDefault(); endDrag();
    if (document.querySelector('dialog[open]')) return;
    const fs = [...(ev.dataTransfer?.files || [])]; if (!fs.length) return;
    // one PDF dropped while an entry without PDF is open belongs to this entry
    if (fs.length === 1 && isEntry(selected) && cat(selected) === 'missing' && /\.pdf$/i.test(fs[0].name)) attachTo(selected, fs); else handleFiles(fs);
  });
  document.addEventListener('mousedown', (ev) => { if (openPop && !openPop.el.contains(ev.target) && !openPop.anchor.contains(ev.target)) closePop(); });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { if (openPop) { const a = openPop.anchor; closePop(); a.focus(); } else if (ev.target === $('#search')) { $('#search').value = ''; query = ''; $('#list').focus(); render(); } return; }
    if (openPop || document.querySelector('dialog[open]') || !working()) return;
    const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(ev.target.tagName);
    const cmd = ev.metaKey || ev.ctrlKey;
    if (cmd && ev.key.toLowerCase() === 'f') { ev.preventDefault(); $('#search').focus(); $('#search').select(); return; }
    if (typing && !(ev.target.id === 'search' && ['ArrowDown', 'ArrowUp'].includes(ev.key))) return;
    if (cmd && ev.key.toLowerCase() === 'z' && lastApproved) { ev.preventDefault(); unapprove(lastApproved); return; }
    if (cmd || ev.altKey) return;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); step(ev.key === 'ArrowDown' ? 1 : -1); $('#list').focus({ preventScroll: true }); }
    else if (ev.key === 'Enter' && !ev.repeat && !(ev.target.tagName === 'BUTTON' && ev.target.id !== 'btnApprove') && ev.target.tagName !== 'SUMMARY') {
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
  get idle() { return !running && !entries.some((e) => e.file && !e.result && setupReady()); }, get selected() { return selected; }, set date(d) { procDate = d; entries.forEach(reset); changed(); }, cat, select, get practice() { return !!practice; },
};
