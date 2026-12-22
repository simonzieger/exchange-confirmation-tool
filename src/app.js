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
let csvFileName = '';
let filesSeen = 0;
let filter = 'all';
let query = '';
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
function toast(msg, action = null, ms = 2800) {
  if (toastEl) toastEl.remove();
  const t = h('div', { class: 'toast', role: 'status' }, msg,
    action ? h('button', { class: 'link', style: 'color:#9cc8ff;font-weight:600', onclick: () => { t.remove(); action[1](); } }, action[0]) : null);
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
  const keepFiles = entries.filter((e) => e.file).map((e) => e.file);
  const all = csv.rows.map((row) => ({ uid: uidCounter++, record: rowToRecord(row), file: null, result: null, checked: false }));
  const mine = settings.department ? all.filter((e) => !e.record.department || deptOf(e.record) === settings.department) : all;
  otherDept = all.length - mine.length;
  if (otherDept) toast(`${otherDept} entr${otherDept === 1 ? 'y' : 'ies'} of other departments hidden (see Settings, Checks)`);
  const keepProofs = looseProofs.concat(entries.filter((e) => e.proof).map((e) => e.proof));
  entries = mine;
  looseFiles = looseFiles.concat(keepFiles);
  looseProofs = [];
  autoAssign();
  for (const f of keepProofs) assignProof(f);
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
    filesSeen++;
    if (assignProof(file, !isImg)) continue;
    looseFiles.push(file);
  }
  autoAssign();
  render();
}
// exam list screenshot: matched by the file name in the "screenshot" column, then by the family name (images only)
function assignProof(file, pdfOnlyByColumn = false) {
  const n = normName(file.name);
  const proofHits = entries.filter((e) => !e.proof && e.record.screenshot && (normName(e.record.screenshot) === n || normName(e.record.screenshot).includes(n) || n.includes(normName(e.record.screenshot))));
  if (proofHits.length === 1) { proofHits[0].proof = file; return true; }
  if (pdfOnlyByColumn) return false;
  const plain = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const byName = entries.filter((e) => !e.proof && plain(e.record.lastName).length >= 3 && plain(n).includes(plain(e.record.lastName)));
  if (byName.length === 1) byName[0].proof = file; else looseProofs.push(file);
  return true;
}

// ---------------------------------------------------------------------------
// Processing
// ---------------------------------------------------------------------------
const today = () => $('#procDate').value || isoLocal(new Date());

async function processEntry(e) {
  if (!e.file) return;
  e.result = { status: 'busy' };
  renderTable();
  try {
    e.result = await processDocument(e.file.bytes, e.record, settings, { pdfjsLib, fontkit, fontBytes: FONT_BYTES, measure, today: today(), signer, signTime: new Date(), fileName: e.file.name });
  } catch (err) {
    console.error(err);
    e.result = { status: 'error', reasons: [], warnings: [], staffErrors: ['Unexpected error: ' + err.message], marks: [] };
  }
  e.checked = false; e.autoChecked = false;
  await runAutoCheck(e);
  renderTable();
}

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
const isDeparturePart = (e) => e.result && (e.result.phase === 'departure-done' || (e.result.phase === 'done' && ['departure', 'both'].includes(e.record.requestType)));
async function runAutoCheck(e) {
  e.exam = null; e.auto = null;
  const res = e.result;
  if (!res || !res.output) return;
  if (isDeparturePart(e) && e.proof) {
    if (!ocrAvailable()) e.exam = { verified: false, notes: ['This build has no text recognition for the exam list.'] };
    else {
      try {
        e.result = { ...res, busyNote: 'Reading the exam list …' };
        renderTable();
        const text = await examListText(e.proof);
        e.exam = { ...verifyExamList(text, e.record, today(), settings), text };
      } catch (err) {
        console.error(err);
        e.exam = { verified: false, notes: ['The exam list could not be read: ' + err.message] };
      }
      e.result = res;
    }
  }
  e.auto = autoCheck(e.record, res, e.exam);
  if (settings.autoCheck && e.auto.auto) { e.checked = true; e.autoChecked = true; }
}

async function processAll() {
  const btn = $('#btnProcess');
  const todo = entries.filter((e) => e.file);
  if (!todo.length) { toast(entries.length ? 'No PDFs assigned yet. Drop the PDFs into the box above.' : 'Load the CSV export and the PDFs first.'); return; }
  btn.disabled = true;
  let k = 0;
  for (const e of todo) {
    k++;
    $('#progress').replaceChildren(h('div', { class: 'bar' }, h('i', { style: `width:${Math.round(((k - 1) / todo.length) * 100)}%` })), h('span', {}, `${k} of ${todo.length}: ${e.record.lastName || e.file.name}`));
    await processEntry(e);
  }
  btn.disabled = false;
  $('#progress').replaceChildren();
  const rev = entries.filter((e) => cat(e) === 'review');
  const auto = entries.filter((e) => e.autoChecked).length;
  const msg = `${todo.length} document${todo.length === 1 ? '' : 's'} processed${auto ? `, ${auto} checked automatically` : ''}${rev.length ? `, ${rev.length} to review` : ''}.`;
  toast(msg, rev.length ? ['Start review', () => openPreview(rev[0])] : null);
}

const READY = ['ok', 'warning'];
function zipReady() {
  const onlyChecked = $('#onlyChecked').checked;
  const files = {};
  let n = 0;
  for (const e of entries) {
    if (!e.result || !READY.includes(e.result.status) || !e.result.output) continue;
    if (onlyChecked && !e.checked) continue;
    let name = outputName(e.record, e.result.phase);
    while (files[name]) name = name.replace(/\.pdf$/, '_2.pdf');
    files[name] = e.result.output; n++;
  }
  if (!n) { toast(onlyChecked ? 'No checked documents yet' : 'No finished documents yet'); return; }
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
  download(`confirmations_${today()}.zip`, zipSync(files, { level: 6 }), 'application/zip');
}
function resultsCSV() {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Entry ID', 'Family name', 'First name', 'Request type', 'Input file', 'Status', 'Phase', 'Checked', 'Output file', 'Reasons (for the student)', 'Warnings / staff notes'].map(esc).join(';')];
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
  check: '<path d="m5 12 5 5 9-10"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  play: '<path d="m6 4 14 8-14 8z"/>',
  redo: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  table: '<path d="M4 4h16v16H4zM4 10h16M10 4v16"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
};
const icon = (name) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'i'); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = ICONS[name] || ''; return s; };

// ---------------------------------------------------------------------------
// Entry state for filters
// ---------------------------------------------------------------------------
function cat(e) {
  if (!e.file || !e.result || e.result.status === 'busy') return 'todo';
  const s = e.result.status;
  if (s === 'rejected') return 'rejected';
  if (s === 'error' || s === 'manual') return 'staff';
  if (READY.includes(s) && e.result.output) return e.checked ? 'checked' : 'review';
  return 'todo';
}
const FILTERS = [['all', 'All'], ['review', 'To review'], ['checked', 'Checked'], ['rejected', 'Rejected'], ['staff', 'Staff action'], ['todo', 'Not processed']];
const matches = (e) => {
  if (!query) return true;
  const r = e.record;
  return [r.lastName, r.firstName, r.id, r.homeUni, r.email, r.studentId, e.file && e.file.name].join(' ').toLowerCase().includes(query.toLowerCase());
};
const visible = () => entries.filter((e) => (filter === 'all' || cat(e) === filter) && matches(e));
const TYPE_LABEL = { arrival: 'Arrival', departure: 'Departure / stay', both: 'Arrival + departure' };
const needsProof = (r) => r.requestType === 'departure' || (r.requestType === 'both' && !!r.departure);
const needsProofNow = (e) => needsProof(e.record) && !(e.result && e.result.phase === 'arrival-done');

// ---------------------------------------------------------------------------
// Rendering: main table
// ---------------------------------------------------------------------------
const STATUS = {
  ok: ['Ready', 'st-ok'], warning: ['Ready – see notes', 'st-warn'], rejected: ['Rejected', 'st-bad'],
  error: ['Staff action needed', 'st-err'], manual: ['By hand – no anchors', 'st-err'],
};
function statusBadge(e) {
  if (!e.file) return h('span', { class: 'badge st-none' }, 'No PDF');
  if (!e.result) return h('span', { class: 'badge st-none' }, 'Not processed');
  if (e.result.status === 'busy' || e.result.busyNote) return h('span', { class: 'badge st-busy' }, h('span', { class: 'spin' }), e.result.busyNote || 'Working …');
  let [txt, cls] = STATUS[e.result.status] || ['?', ''];
  if (READY.includes(e.result.status) && e.result.phase === 'arrival-done') { txt = 'Arrival part done'; cls = 'st-part'; }
  return h('span', { class: `badge ${cls}` }, txt);
}

function messages(e, limit = 2) {
  const res = e.result;
  if (!res || res.status === 'busy') return null;
  const all = [
    ...(res.reasons || []).map((x) => ['m-bad', x]),
    ...(res.staffErrors || []).map((x) => ['m-err', x]),
    ...(res.warnings || []).map((x) => ['m-warn', x]),
  ];
  if (!all.length) return null;
  const box = h('div', { class: 'msgs' });
  const shown = e._open ? all : all.slice(0, limit);
  shown.forEach(([c, x]) => box.append(h('div', { class: c }, x)));
  if (all.length > limit) box.append(h('button', { class: 'link more', onclick: () => { e._open = !e._open; renderTable(); } }, e._open ? 'Show less' : `+ ${all.length - limit} more`));
  return box;
}

function renderTable() {
  const tb = $('#entries tbody');
  tb.replaceChildren();
  const rows = visible();
  if (!entries.length) {
    tb.append(h('tr', {}, h('td', { colspan: 5, class: 'empty' },
      h('div', { style: 'font-size:17px;color:var(--ink);font-weight:700' }, 'No entries yet'),
      h('div', { class: 'steps3' },
        h('div', {}, h('span', { class: 'n' }, '1'), h('b', {}, 'Export the web form'), 'In BayernCollab: export the entries as CSV.'),
        h('div', {}, h('span', { class: 'n' }, '2'), h('b', {}, 'Drop everything above'), 'The CSV and all PDFs and screenshots, in one go.'),
        h('div', {}, h('span', { class: 'n' }, '3'), h('b', {}, 'Check, review, download'), 'The tool fills and signs. You review and download the ZIP.')))));
  } else if (!rows.length) {
    tb.append(h('tr', {}, h('td', { colspan: 5, class: 'empty' }, query ? `No entry matches "${query}".` : 'No entries in this list.', ' ', h('button', { class: 'link', onclick: () => { filter = 'all'; query = ''; $('#search').value = ''; renderTable(); } }, 'Show all'))));
  }
  for (const e of rows) {
    const r = e.record;
    const res = e.result;
    const c = cat(e);
    const dates = [r.arrival && `Arrival ${fmtDate(r.arrival)}`, r.departure && `Departure ${fmtDate(r.departure)}`].filter(Boolean).map((x) => h('div', {}, x));
    // files
    const files = h('div', { class: 'files' });
    if (e.file) files.append(h('div', { class: 'fileline' }, icon('file'), h('span', {}, e.file.name), h('button', { class: 'link', title: 'Remove this PDF from the entry', onclick: () => { looseFiles.push(e.file); e.file = null; e.result = null; render(); } }, '✕')));
    else if (looseFiles.length) files.append(h('select', { onchange: (ev) => { const f = looseFiles.splice(+ev.target.value, 1)[0]; e.file = f; e.result = null; render(); } }, h('option', { value: '' }, 'Assign PDF …'), looseFiles.map((f, k) => h('option', { value: k }, f.name))));
    else files.append(h('div', { class: 'fileline miss' }, icon('file'), r.fileName ? `missing: ${r.fileName}` : 'no PDF'));
    if (needsProofNow(e)) files.append(e.proof ? h('div', { class: 'fileline' }, icon('image'), h('span', {}, e.proof.name)) : h('div', { class: 'fileline miss' }, icon('image'), 'exam list missing'));
    // status
    const status = h('div', {}, statusBadge(e));
    if (res && res.signed) status.append(h('div', { class: 'sline ok-text' }, icon('pen'), 'digitally signed'));
    if (e.checked) status.append(h('div', { class: 'sline ok-text', title: e.autoChecked && e.auto ? e.auto.why.join('\n') : '' }, icon(e.autoChecked ? 'spark' : 'check'), e.autoChecked ? 'checked automatically' : 'checked by you'));
    else if (settings.autoCheck && e.auto && !e.auto.auto && res && res.status === 'ok' && e.auto.missing.length) status.append(h('div', { class: 'sline warn-text', title: e.auto.missing.join('\n') }, icon('eye'), 'Check by hand: ' + e.auto.missing[0]));
    const ms = messages(e); if (ms) status.append(ms);
    // actions
    let main = null;
    if (!e.file) main = h('button', { title: 'Choose the PDF of this student', onclick: () => pickPdfFor(e) }, icon('upload'), 'Add PDF');
    else if (!res) main = h('button', { onclick: () => processEntry(e) }, icon('play'), 'Run');
    else if (c === 'review') main = h('button', { class: 'primary', onclick: () => openPreview(e) }, icon('eye'), 'Review');
    else if (c === 'checked') main = h('button', { onclick: () => openPreview(e) }, icon('eye'), 'Review');
    else if (c === 'rejected' && r.email) main = h('button', { title: 'Email draft for Outlook with the reasons: double-click the file, check it, click Send', onclick: () => download(emlName(e), emlDraft(e), 'message/rfc822') }, icon('mail'), 'Email draft');
    else if (c === 'rejected') main = h('button', { onclick: () => copyText(rejectionMail(e)) }, icon('copy'), 'Copy email');
    else main = h('button', { onclick: () => openPreview(e) }, icon('eye'), 'View PDF');
    const moreBtn = h('button', { class: 'icon ghost', title: 'More actions', 'aria-label': 'More actions', onclick: (ev) => rowMenu(e, ev.currentTarget) }, icon('more'));
    tb.append(h('tr', { class: `s-${c}${e.checked ? ' checked' : ''}` },
      h('td', { class: 'stu' }, h('b', {}, `${r.lastName || '?'}, ${r.firstName || ''}`), h('div', { class: 'sub' }, r.homeUni || ''), r.id ? h('div', { class: 'sub' }, `Entry ${r.id}`) : null),
      h('td', {}, h('div', { class: 'req' }, TYPE_LABEL[r.requestType] || h('span', { class: 'warn-text' }, 'Request type unknown')), dates.length ? h('div', { class: 'dates' }, dates) : null),
      h('td', {}, files),
      h('td', {}, status),
      h('td', { class: 'act' }, h('div', { class: 'acts' }, main, moreBtn)),
    ));
  }
  renderFilters();
  renderSummary();
}

function renderFilters() {
  const n = { all: entries.length };
  for (const e of entries) n[cat(e)] = (n[cat(e)] || 0) + 1;
  $('#filters').replaceChildren(...FILTERS.map(([k, l]) => h('button', {
    class: `${filter === k ? 'on' : ''}${k === 'review' && n.review ? ' att' : ''}`,
    onclick: () => { filter = k; renderTable(); },
  }, l, h('span', { class: 'n' }, String(n[k] || 0)))));
  const withFile = entries.filter((e) => e.file).length;
  $('#btnProcessText').textContent = withFile ? `Check and fill all (${withFile})` : 'Check and fill all';
}

function renderSummary() {
  const checked = entries.filter((e) => e.checked && e.result && e.result.output).length;
  const auto = entries.filter((e) => e.autoChecked).length;
  const rej = entries.filter((e) => cat(e) === 'rejected').length;
  const review = entries.filter((e) => cat(e) === 'review').length;
  const s = $('#summary');
  s.replaceChildren(
    settings.department ? h('span', {}, h('b', {}, DEPARTMENTS[settings.department])) : '',
    h('span', {}, h('b', {}, String(entries.length)), ` entr${entries.length === 1 ? 'y' : 'ies'}${otherDept ? ` (${otherDept} of other departments hidden)` : ''}`),
    h('span', {}, h('b', {}, String(checked)), ` checked${auto ? ` (${auto} automatically)` : ''}`),
    h('span', {}, h('b', {}, String(review)), ' to review'),
    h('span', {}, h('b', {}, String(rej)), ' rejected'));
  const onlyChecked = $('#onlyChecked').checked;
  const n = entries.filter((e) => e.result && READY.includes(e.result.status) && e.result.output && (!onlyChecked || e.checked)).length;
  $('#btnZipText').textContent = n ? `Download ${n} PDF${n === 1 ? '' : 's'} (ZIP)` : 'Download finished PDFs (ZIP)';
}

// attach a PDF (or exam list) to one entry by hand
function pickPdfFor(e) {
  const inp = h('input', { type: 'file', accept: 'application/pdf,.pdf,image/png,image/jpeg,.png,.jpg,.jpeg', multiple: true, style: 'display:none' });
  inp.addEventListener('change', async () => {
    for (const f of inp.files) {
      const isImg = PROOF_RE.test(f.name);
      const file = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), type: isImg ? 'image' : 'pdf' };
      filesSeen++;
      if (isImg) e.proof = file; else { e.file = file; e.result = null; }
    }
    inp.remove(); render();
    if (e.file) processEntry(e);
  });
  document.body.append(inp); inp.click();
}
let openMenu = null;
function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }
function rowMenu(e, anchor) {
  closeMenu();
  const res = e.result; const r = e.record;
  const item = (ic, label, fn, cls = '') => h('button', { class: cls, onclick: () => { closeMenu(); fn(); } }, icon(ic), label);
  const items = [
    e.file && item('eye', res && res.output ? 'Review' : 'View PDF', () => openPreview(e)),
    item('edit', 'Edit data', () => openEdit(e)),
    e.file && item('redo', res ? 'Run again' : 'Run', () => processEntry(e)),
    res && res.output && item('download', 'Download PDF', () => download(outputName(r, res.phase), res.output, 'application/pdf')),
    res && res.output && (e.checked ? item('undo', 'Mark as not checked', () => { e.checked = false; e.autoChecked = false; renderTable(); }) : item('check', 'Mark as checked', () => { e.checked = true; renderTable(); })),
    res && (res.status === 'rejected' || (READY.includes(res.status) && res.output)) && r.email && item('mail', 'Outlook email draft', () => download(emlName(e), emlDraft(e), 'message/rfc822')),
    res && res.status === 'rejected' && item('copy', 'Copy email text', () => copyText(rejectionMail(e))),
    res && res.status === 'rejected' && item('copy', 'Copy reasons', () => copyText(res.reasons.join('\n'))),
    h('hr'),
    item('trash', 'Delete entry', () => {
      const i = entries.indexOf(e); if (i < 0) return;
      entries.splice(i, 1); render();
      toast(`Entry ${r.lastName || ''} deleted`, ['Undo', () => { entries.splice(i, 0, e); render(); }]);
    }, 'danger'),
  ].filter(Boolean);
  const m = h('div', { class: 'menu', role: 'menu' }, items);
  document.body.append(m);
  const b = anchor.getBoundingClientRect();
  const top = Math.min(b.bottom + 4, window.innerHeight - m.offsetHeight - 8);
  m.style.top = `${Math.max(8, top)}px`;
  m.style.left = `${Math.max(8, b.right - m.offsetWidth)}px`;
  openMenu = m;
  setTimeout(() => document.addEventListener('click', closeMenu, { once: true }), 0);
}

function renderLoose() {
  const box = $('#loose');
  box.replaceChildren();
  if (looseFiles.length) {
    box.append(h('div', { class: 'loose-title' }, icon('alert'), `${looseFiles.length} PDF${looseFiles.length === 1 ? '' : 's'} not matched to an entry`));
    looseFiles.forEach((f, k) => {
      box.append(h('div', { class: 'loose-item' },
        h('span', { class: 'fileline file' }, icon('file'), f.name),
        entries.some((e) => !e.file) ? h('select', { onchange: (ev) => { const e = entries.find((x) => x.uid === +ev.target.value); if (!e) return; e.file = looseFiles.splice(k, 1)[0]; e.result = null; render(); } },
          h('option', { value: '' }, 'Assign to …'), entries.filter((e) => !e.file).map((e) => h('option', { value: e.uid }, `${e.record.lastName}, ${e.record.firstName}${e.record.fileName ? ' – ' + e.record.fileName : ''}`))) : null,
        h('button', { onclick: () => { const e = { uid: uidCounter++, record: emptyRecord(), file: looseFiles.splice(k, 1)[0], result: null, checked: false }; entries.push(e); render(); openEdit(e); } }, 'New entry with this PDF'),
        h('button', { class: 'link danger', onclick: () => { looseFiles.splice(k, 1); render(); } }, 'Remove'),
      ));
    });
  }
  if (looseProofs.length) {
    box.append(h('div', { class: 'loose-title' }, icon('alert'), `${looseProofs.length} exam list screenshot${looseProofs.length === 1 ? '' : 's'} not matched`));
    looseProofs.forEach((f, k) => {
      box.append(h('div', { class: 'loose-item' }, h('span', { class: 'fileline file' }, icon('image'), f.name),
        h('select', { onchange: (ev) => { const e = entries.find((x) => x.uid === +ev.target.value); if (!e) return; e.proof = looseProofs.splice(k, 1)[0]; render(); runAutoCheck(e).then(renderTable); } },
          h('option', { value: '' }, 'Exam list of …'), entries.map((e) => h('option', { value: e.uid }, `${e.record.lastName}, ${e.record.firstName}`))),
        h('button', { class: 'link danger', onclick: () => { looseProofs.splice(k, 1); render(); } }, 'Remove')));
    });
  }
}
function emptyRecord() { const r = {}; for (const [f] of FIELDS) r[f] = ''; r.requestType = csv.defaultType || ''; return r; }

const ESSENTIAL = ['lastName', 'firstName', 'requestType', 'fileName'];
function renderMapping() {
  const box = $('#mapping');
  const det = $('#mapDetails');
  box.replaceChildren();
  if (!csv.headers.length) { det.hidden = true; return; }
  det.hidden = false;
  const found = FIELDS.filter(([f]) => csv.mapping[f] !== undefined).length;
  const missEss = ESSENTIAL.filter((f) => csv.mapping[f] === undefined && !(f === 'requestType' && csv.defaultType));
  $('#mapSummary').textContent = missEss.length
    ? `Column mapping: please check – not found: ${missEss.map((f) => FIELDS.find(([k]) => k === f)[1]).join(', ')}`
    : `Column mapping: ${found} of ${FIELDS.length} columns found automatically (change)`;
  $('#mapSummary').style.color = missEss.length ? 'var(--warn)' : '';
  if (missEss.length) det.open = true;
  const grid = h('div', { class: 'mapgrid' });
  for (const [field, label] of FIELDS) {
    const miss = csv.mapping[field] === undefined;
    grid.append(h('div', { class: miss && ESSENTIAL.includes(field) ? 'miss' : '' }, h('label', {}, label), h('select', {
      onchange: (ev) => { const v = ev.target.value; if (v === '') delete csv.mapping[field]; else csv.mapping[field] = +v; buildEntriesFromCSV(); render(); },
    }, h('option', { value: '' }, '— not in export —'), csv.headers.map((hd, i) => h('option', { value: i, selected: csv.mapping[field] === i }, hd || `(column ${i + 1})`)))));
  }
  grid.append(h('div', {}, h('label', {}, 'Request type if missing'), h('select', { onchange: (ev) => { csv.defaultType = ev.target.value; buildEntriesFromCSV(); render(); } },
    h('option', { value: '' }, 'guess from dates'), ['arrival', 'departure', 'both'].map((t) => h('option', { value: t, selected: csv.defaultType === t }, TYPE_LABEL[t])))));
  box.append(grid);
}

function renderLoaded() {
  const box = $('#loaded');
  box.replaceChildren();
  if (csv.headers.length) {
    box.append(h('div', { class: 'li' }, icon('table'), h('div', {}, h('b', {}, csvFileName || 'CSV export'),
      `${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} from ${csv.rows.length} row${csv.rows.length === 1 ? '' : 's'}${otherDept ? `, ${otherDept} of other departments hidden` : ''}`)));
  }
  if (filesSeen) {
    const forms = entries.filter((e) => e.file).length;
    const proofs = entries.filter((e) => e.proof).length;
    const loose = looseFiles.length + looseProofs.length;
    box.append(h('div', { class: `li${loose ? ' warn' : ''}` }, icon(loose ? 'alert' : 'check'), h('div', {}, h('b', {}, `${filesSeen} file${filesSeen === 1 ? '' : 's'} loaded`),
      `${forms} form${forms === 1 ? '' : 's'} and ${proofs} exam list${proofs === 1 ? '' : 's'} matched${loose ? `, ${loose} not matched (see below)` : ''}`)));
  }
  $('#dzAll').classList.toggle('compact', !!(csv.headers.length || filesSeen));
  $('#dzText').textContent = csv.headers.length || filesSeen ? 'Drop more files here' : 'Drop the web form export (CSV) and all PDFs and screenshots here';
}

// setup checklist instead of a red warning line
function setupItems() {
  const prof = settings.profiles[settings.activeProfile] || {};
  const items = [
    { ok: !!settings.hostUni, t: 'University data', d: settings.hostUni || 'Name, address, Erasmus code …', act: ['Add', () => openSettings('uni')] },
    { ok: !!prof.name, t: 'Signer', d: prof.name ? `${prof.name}${prof.pp ? ' (p.p.)' : ''}` : 'Who signs the confirmations', act: ['Add', () => openSettings('sign')] },
    { ok: !!settings.stampDataUrl, t: 'Stamp with signature', d: settings.stampDataUrl ? 'Image loaded' : 'PNG image of stamp and signature', act: ['Add', () => openSettings('sign')] },
  ];
  if (signer) items.push({ ok: true, t: 'Certificate', d: signer.info.name });
  else if (settings.requireSignature) items.push({ ok: false, t: 'Certificate', d: 'Needed each time you open the tool. It is never stored.', act: ['Load certificate', openCertificates] });
  else if (settings.lock !== false && settings.ownerPassword) items.push({ ok: true, t: 'Protection', d: 'PDFs are locked with the owner password' });
  else items.push({ ok: false, t: 'Protection', d: 'Load a certificate, or set an owner password', act: ['Load certificate', openCertificates] });
  return items;
}
function renderSetup() {
  const box = $('#setup');
  box.replaceChildren();
  box.className = '';
  const items = setupItems();
  if (items.every((x) => x.ok)) return;
  const onlyCert = items.filter((x) => !x.ok).every((x) => x.t === 'Certificate');
  box.className = 'panel setup';
  box.append(
    h('h2', {}, onlyCert ? 'Load your certificate' : 'Set up before you start'),
    h('p', { class: 'lead' }, onlyCert ? 'The finished PDFs get your digital signature. For your safety the tool never stores the certificate, so load it again each time you open the tool.' : 'If your team has a settings file, for example cit-informatics-settings.json, import it. It fills in almost everything.'),
    h('div', { class: 'checklist' }, items.map((x) => h('div', { class: `ck ${x.ok ? 'done' : 'todo'}` },
      h('span', { class: 'mark' }, x.ok ? icon('check') : null),
      h('b', {}, x.t), h('div', { class: 'd' }, x.d),
      h('div', {}, !x.ok && x.act ? h('button', { class: x.t === 'Certificate' ? 'primary' : '', onclick: x.act[1] }, x.act[0]) : null)))),
    onlyCert ? null : h('div', { class: 'row' }, importButton('Import settings file', true), h('span', { class: 'small muted' }, 'or fill in the settings by hand.')),
  );
}
function importButton(label, primary = false) {
  return h('label', { class: `btn${primary ? ' primary' : ''}` }, icon('upload'), label, h('input', { type: 'file', accept: '.json,application/json', style: 'display:none', onchange: async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    try {
      const imp = JSON.parse(await f.text());
      settings = { ...DEFAULT_SETTINGS, ...imp }; saveSettings();
      document.querySelectorAll('dialog.settings').forEach((d) => d.close());
      if (csv.headers.length) buildEntriesFromCSV();
      render(); toast(`Settings imported from ${f.name}`);
    } catch (err) { toast('This is not a valid settings file'); }
    ev.target.value = '';
  } }));
}

function renderHeader() {
  const sel = $('#profileSel');
  sel.replaceChildren(...settings.profiles.map((p, i) => h('option', { value: i, selected: i === settings.activeProfile }, `${p.label || p.name || 'Profile ' + (i + 1)}${p.pp && !/p\.p\./.test(p.label || '') ? ' (p.p.)' : ''}`)));
  const sig = $('#sigState');
  sig.replaceChildren();
  if (signer) {
    const exp = signer.info.notAfter < new Date();
    sig.className = exp ? 'state bad' : 'state ok';
    sig.append(h('span', { class: 'dot' }), exp ? `Certificate expired: ${signer.info.name}` : `Signed as ${signer.info.name}`);
  } else if (settings.requireSignature) {
    sig.className = 'state warn';
    sig.append(h('span', { class: 'dot' }), 'No certificate loaded');
  } else {
    sig.className = 'state';
    sig.append(h('span', { class: 'dot' }), 'No certificate');
    sig.title = 'No certificate: PDFs are only locked with the owner password';
  }
}

function render() { renderHeader(); renderSetup(); renderLoaded(); renderMapping(); renderLoose(); renderTable(); }

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------
function dialog(title, body, buttons = [], opts = {}) {
  const dlg = h('dialog', { class: `dlg ${opts.cls || ''}` },
    h('div', { class: 'dlg-head' }, h('h2', {}, title), opts.head || null, h('button', { class: 'icon ghost x', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => dlg.close() }, icon('x'))),
    opts.raw ? body : h('div', { class: 'dlg-body' }, body),
    buttons.length ? h('div', { class: 'dlg-foot' }, buttons) : null);
  dlg.addEventListener('close', () => { dlg.remove(); if (opts.onclose) opts.onclose(); });
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

const EDIT_GROUPS = [
  ['Student', ['lastName', 'firstName', 'email', 'studentId', 'homeId', 'homeUni', 'country', 'programme']],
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
        inp = h('select', {}, h('option', { value: '' }, '—'), ['arrival', 'departure', 'both'].map((t) => h('option', { value: t, selected: e.record.requestType === t }, TYPE_LABEL[t])));
      } else if (field === 'department') {
        const cur = deptOf(e.record);
        inp = h('select', {}, h('option', { value: '' }, '—'), Object.entries(DEPARTMENTS).map(([k, l]) => h('option', { value: l, selected: cur === k }, l)),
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
    e.result = null; e.checked = false; e.autoChecked = false;
    dlg.close(); render();
    if (e.file) processEntry(e);
  };
  const dlg = dialog(`Edit data – ${e.record.lastName || 'new entry'}`, body, [
    h('button', { class: 'primary', onclick: save }, icon('check'), e.file ? 'Save and run again' : 'Save'),
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
  ], { cls: 'wide', onclose: () => { if (isNew && !e.file && !e.record.lastName && !e.record.firstName) { const i = entries.indexOf(e); if (i >= 0) { entries.splice(i, 1); render(); } } } });
}

// ---------------------------------------------------------------------------
// Review: one document after the other
// ---------------------------------------------------------------------------
function openPreview(start) {
  let cur = start;
  let showOut = true;
  let token = 0;
  const pdfcol = h('div', { class: 'pdfcol' });
  const side = h('div', { class: 'side' });
  const seg = h('div', { class: 'seg' });
  const counter = h('span', { class: 'counter' });
  const btnOk = h('button', { class: 'primary', onclick: () => checkedNext() }, icon('check'), 'Checked – correct', h('span', { class: 'kbd' }, 'Enter'));
  const btnPrev = h('button', { title: 'Previous (←)', onclick: () => step(-1) }, icon('left'), 'Previous');
  const btnNext = h('button', { title: 'Next (→)', onclick: () => step(1) }, 'Next', icon('right'));
  const btnDl = h('button', { onclick: () => download(outputName(cur.record, cur.result.phase), cur.result.output, 'application/pdf') }, icon('download'), 'Download PDF');
  const btnEdit = h('button', { onclick: () => { const e = cur; dlg.close(); openEdit(e); } }, icon('edit'), 'Edit data');
  const lastInfo = h('span', { class: 'small muted' });
  const dlg = dialog('Review', h('div', { class: 'rv' }, pdfcol, side),
    [btnOk, btnPrev, btnNext, lastInfo, h('span', { class: 'grow' }), btnEdit, btnDl, h('button', { onclick: () => dlg.close() }, 'Close')],
    { cls: 'full', raw: true, head: h('div', { style: 'display:flex;gap:14px;align-items:center;margin-left:14px' }, seg, counter), onclose: () => { document.removeEventListener('keydown', onKey, true); renderTable(); } });
  const title = dlg.querySelector('.dlg-head h2');

  const pool = () => visible().filter((e) => e.file);
  function step(d) {
    const p = pool(); if (!p.length) return;
    let i = p.indexOf(cur); if (i < 0) i = 0;
    cur = p[(i + d + p.length) % p.length]; showOut = true; show();
  }
  function checkedNext() {
    if (!(cur.result && cur.result.output)) return;
    const done = cur;
    cur.checked = true;
    // safety net against an accidental Enter
    lastInfo.replaceChildren(`${done.record.lastName || ''} marked as checked. `, h('button', { class: 'link', onclick: () => { done.checked = false; done.autoChecked = false; cur = done; lastInfo.replaceChildren(); renderTable(); show(); } }, 'Undo'));
    renderTable();
    const p = pool();
    const i = p.indexOf(cur);
    const next = [...p.slice(i + 1), ...p.slice(0, Math.max(i, 0))].find((e) => cat(e) === 'review');
    if (next) { cur = next; showOut = true; show(); } else { dlg.close(); toast(`✓ ${done.record.lastName || ''} checked. Nothing left to review – you can download the ZIP.`, ['Undo', () => { done.checked = false; done.autoChecked = false; renderTable(); }]); }
  }
  function onKey(ev) {
    if (!dlg.open || ['INPUT', 'SELECT', 'TEXTAREA'].includes(ev.target.tagName)) return;
    if (ev.key === 'Enter' && !(ev.target.tagName === 'BUTTON' && ev.target !== btnOk)) { ev.preventDefault(); checkedNext(); }
    else if (ev.key === 'ArrowRight') { ev.preventDefault(); step(1); }
    else if (ev.key === 'ArrowLeft') { ev.preventDefault(); step(-1); }
  }
  document.addEventListener('keydown', onKey, true);

  function show() {
    const e = cur; const r = e.record; const res = e.result;
    const hasOut = !!(res && res.output);
    title.textContent = `${r.lastName || '?'}, ${r.firstName || ''}`;
    const left = entries.filter((x) => cat(x) === 'review').length;
    counter.textContent = `${TYPE_LABEL[r.requestType] || ''}, ${left ? `${left} left to review` : 'nothing left to review'}`;
    seg.replaceChildren();
    if (hasOut) {
      seg.append(h('button', { class: showOut ? 'on' : '', onclick: () => { showOut = true; show(); } }, 'Result'),
        h('button', { class: showOut ? '' : 'on', onclick: () => { showOut = false; show(); } }, 'Original upload'));
    }
    btnOk.disabled = !hasOut; btnDl.disabled = !hasOut;
    btnOk.replaceChildren(icon('check'), e.checked ? 'Checked – next' : 'Checked – correct', h('span', { class: 'kbd' }, 'Enter'));
    btnOk.title = 'Mark as checked and open the next document to review';
    renderSide(e);
    drawPages(e, hasOut && showOut);
    // Enter = "Checked – next": keep the focus on this button
    if (!btnOk.disabled) btnOk.focus(); else btnNext.focus();
  }

  function renderSide(e) {
    const r = e.record; const res = e.result;
    side.replaceChildren();
    // verdict
    let v;
    if (!res) v = h('div', { class: 'verdict warn' }, h('b', {}, 'Not processed yet'), 'Run the check first.', h('div', {}, h('button', { style: 'margin-top:8px', onclick: async () => { await processEntry(e); show(); } }, icon('play'), 'Run now')));
    else if (res.status === 'rejected') v = h('div', { class: 'verdict bad' }, h('b', {}, 'Rejected – the student must correct this'), h('ul', {}, res.reasons.map((x) => h('li', {}, x))));
    else if (res.status === 'error' || res.status === 'manual') v = h('div', { class: 'verdict err' }, h('b', {}, res.status === 'manual' ? 'Fill in by hand – the student could not add anchors' : 'Staff action needed'), h('ul', {}, [...(res.staffErrors || []), ...(res.warnings || [])].map((x) => h('li', {}, x))));
    else {
      const notes = [...(res.warnings || []), ...(settings.autoCheck && e.auto && !e.auto.auto ? e.auto.missing : [])];
      if (e.auto && e.auto.auto && !notes.length) v = h('div', { class: 'verdict ok' }, h('b', {}, 'Automatic check passed'), h('ul', {}, e.auto.why.map((x) => h('li', {}, x))));
      else if (notes.length) v = h('div', { class: 'verdict warn' }, h('b', {}, 'Please check'), h('ul', {}, [...new Set(notes)].map((x) => h('li', {}, x))));
      else v = h('div', { class: 'verdict ok' }, h('b', {}, 'The tool found no problems'), 'Look at the yellow boxes on the left.');
    }
    side.append(v);
    if (res && res.output) side.append(h('p', { class: 'small muted', style: 'margin:0 0 10px' }, 'Yellow boxes show what the tool wrote. Check every value, the stamp position and that every field of the form is filled.'));
    if (e.checked) side.append(h('div', { class: 'sline ok-text', style: 'margin-bottom:10px' }, icon(e.autoChecked ? 'spark' : 'check'), e.autoChecked ? 'Checked automatically' : 'Checked by you', ' ', h('button', { class: 'link', onclick: () => { e.checked = false; e.autoChecked = false; renderTable(); show(); } }, 'Undo')));
    if (res && res.signed) side.append(h('div', { class: 'sline ok-text', style: 'margin-bottom:10px' }, icon('pen'), `Digitally signed by ${signer ? signer.info.name : 'the certificate in use'}`));
    // exam list
    if (needsProofNow(e)) {
      side.append(h('h3', {}, 'Exam list'));
      const kv = h('table', { class: 'kv' },
        h('tr', {}, h('th', {}, 'Departure date (web form)'), h('td', {}, h('strong', {}, r.departure ? fmtDate(r.departure) : '–'))),
        r.lastActivity ? h('tr', {}, h('th', {}, 'Last activity'), h('td', {}, r.lastActivity)) : null);
      if (e.exam) {
        kv.append(h('tr', {}, h('th', {}, 'Read from the exam list'), h('td', {}, e.exam.verified ? h('strong', { class: 'ok-text' }, '✓ fits the web form') : h('strong', { class: 'warn-text' }, 'does not fit – please check'))));
        if (e.exam.lastExam !== undefined) kv.append(h('tr', {}, h('th', {}, 'Last regular exam'), h('td', {}, e.exam.lastExam ? fmtDate(e.exam.lastExam) : '–')));
        if (e.exam.nameFound !== undefined) kv.append(h('tr', {}, h('th', {}, 'Family name on the list'), h('td', {}, e.exam.nameFound ? 'found' : 'not found')));
      }
      side.append(kv);
      const shownNotes = new Set([...(res && res.warnings) || [], ...(settings.autoCheck && e.auto && !e.auto.auto ? e.auto.missing : [])]);
      const extra = e.exam && e.exam.notes ? e.exam.notes.filter((x) => !shownNotes.has(x)) : [];
      if (extra.length) side.append(h('div', { class: 'msgs' }, extra.map((x) => h('div', { class: 'm-warn' }, x))));
      if (!e.proof) side.append(h('div', { class: 'msgs' }, h('div', { class: 'm-warn' }, 'No exam list loaded. Drop the screenshot into the box on the main page.')));
      else if (e.proof.type === 'image') {
        const url = URL.createObjectURL(new Blob([e.proof.bytes]));
        side.append(h('a', { href: url, target: '_blank', title: 'Open in full size' }, h('img', { src: url, class: 'proof', alt: 'Exam list' })));
      } else {
        const cv = h('canvas', { class: 'proof' });
        side.append(cv);
        (async () => {
          try {
            const d = await pdfjsLib.getDocument({ data: e.proof.bytes.slice(0), isEvalSupported: false }).promise;
            const pg = await d.getPage(1); const vp = pg.getViewport({ scale: 800 / pg.getViewport({ scale: 1 }).width });
            cv.width = vp.width; cv.height = vp.height;
            await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; d.destroy();
          } catch (err) { cv.replaceWith(h('div', { class: 'm-bad' }, 'Cannot display the exam list: ' + err.message)); }
        })();
      }
      side.append(h('p', { class: 'small muted' }, 'Check: the name, the last exam in the regular exam period, and that its date is the departure date.'));
    }
    // data
    side.append(h('h3', {}, 'Web form data'),
      h('table', { class: 'kv' }, FIELDS.filter(([f]) => r[f] && !['status', 'signedPdf'].includes(f)).map(([f, l]) => h('tr', {}, h('th', {}, l), h('td', {}, DATE_FIELDS.includes(f) ? fmtDate(r[f]) : (f === 'requestType' ? TYPE_LABEL[r[f]] : r[f]))))));
    if (res && res.anchors && res.anchors.length) {
      side.append(h('details', { class: 'sub' }, h('summary', {}, `Anchors found (${res.anchors.length})`),
        h('div', { class: 'small muted', style: 'margin-top:6px' }, res.anchors.map((a) => `${a.raw} (p.${a.page}, ${a.source === 'text' ? 'text' : a.source === 'field' ? 'form field' : 'text box'})`).join(', '))));
    }
  }

  async function drawPages(e, out) {
    const my = ++token;
    pdfcol.replaceChildren(h('div', { class: 'muted', style: 'margin-top:40px' }, 'Rendering …'));
    if (!e.file) { pdfcol.replaceChildren(h('div', { class: 'muted', style: 'margin-top:40px' }, 'No PDF assigned.')); return; }
    const res = e.result;
    const bytes = out ? res.output : e.file.bytes;
    let doc;
    try { doc = await pdfjsLib.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise; } catch (err) { pdfcol.replaceChildren(h('div', { class: 'm-bad' }, 'Cannot display this PDF: ' + err.message)); return; }
    if (my !== token) { doc.destroy(); return; }
    pdfcol.replaceChildren();
    const avail = Math.max(400, pdfcol.clientWidth - 40);
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      if (my !== token) break;
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(1.7, avail / base.width) });
      const dpr = window.devicePixelRatio || 1;
      const cv = h('canvas', { width: Math.floor(vp.width * dpr), height: Math.floor(vp.height * dpr) });
      cv.style.width = `${vp.width}px`; cv.style.height = `${vp.height}px`;
      const wrap = h('div', { class: 'pagewrap', style: `width:${vp.width}px;height:${vp.height}px` }, cv);
      pdfcol.append(wrap);
      await page.render({ canvasContext: cv.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null, annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS }).promise;
      if (out) {
        for (const m of (res.marks || []).filter((mm) => mm.page === p - 1)) {
          const [x1, y1, x2, y2] = vp.convertToViewportRectangle([m.x - 1, m.y - 1, m.x + m.w + 1, m.y + m.h + 1]);
          wrap.append(h('div', { class: 'mk', title: m.label, style: `left:${Math.min(x1, x2)}px;top:${Math.min(y1, y2)}px;width:${Math.abs(x2 - x1)}px;height:${Math.abs(y2 - y1)}px` }));
        }
      }
    }
    doc.destroy();
  }
  show();
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function openSettings(tab = 'uni') {
  const s = JSON.parse(JSON.stringify(settings));
  const field = (key, label, code = '', type = 'text', hint = '') => {
    const inp = h('input', { type, value: s[key] ?? '' });
    inp.addEventListener('input', () => { s[key] = type === 'number' ? Number(inp.value) : inp.value; });
    return [h('label', {}, label, code ? h('span', { class: 'code' }, code) : null), h('div', {}, inp, hint ? h('div', { class: 'hint' }, hint) : null)];
  };
  const toggle = (key, title, desc, invert = false) => h('div', { class: 'tg' },
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: invert ? s[key] !== false : !!s[key], onchange: (ev) => { s[key] = ev.target.checked; }, 'aria-label': title }), h('span')),
    h('div', {}, h('b', {}, title), h('div', { class: 'd' }, desc)));

  // signers and stamp
  const profBox = h('div');
  const renderProfiles = () => {
    profBox.replaceChildren(h('table', { class: 'prof' },
      h('tr', {}, h('th', {}, 'Shown as'), h('th', {}, 'Name', h('span', { class: 'code' }, '#SIGNER#')), h('th', {}, 'Position', h('span', { class: 'code' }, '#POSITION#')), h('th', {}, 'p.p.'), h('th', {})),
      s.profiles.map((p, i) => h('tr', {},
        h('td', {}, h('input', { value: p.label || '', placeholder: 'e.g. Team member', oninput: (ev) => { p.label = ev.target.value; } })),
        h('td', {}, h('input', { value: p.name || '', placeholder: 'Responsible person', oninput: (ev) => { p.name = ev.target.value; } })),
        h('td', {}, h('input', { value: p.position || '', oninput: (ev) => { p.position = ev.target.value; } })),
        h('td', { class: 'c' }, h('input', { type: 'checkbox', checked: p.pp, title: 'Put "p.p." before the stamp', onchange: (ev) => { p.pp = ev.target.checked; } })),
        h('td', {}, s.profiles.length > 1 ? h('button', { class: 'icon ghost danger', title: 'Remove', onclick: () => { s.profiles.splice(i, 1); if (s.activeProfile >= s.profiles.length) s.activeProfile = 0; renderProfiles(); } }, icon('trash')) : null)))),
    h('button', { onclick: () => { s.profiles.push({ label: '', name: s.profiles[0] ? s.profiles[0].name : '', position: s.profiles[0] ? s.profiles[0].position : '', pp: true }); renderProfiles(); } }, '+ Add profile'));
  };
  renderProfiles();
  const stampBox = h('div', { class: 'stampbox' });
  const stampInp = h('input', { type: 'file', accept: 'image/png,image/jpeg', style: 'display:none' });
  const showStamp = () => stampBox.replaceChildren(
    s.stampDataUrl ? h('img', { class: 'stampprev', src: s.stampDataUrl, alt: 'Stamp' }) : h('div', { class: 'stampempty' }, 'no stamp yet'),
    h('div', {}, h('label', { class: 'btn' }, icon('upload'), s.stampDataUrl ? 'Replace image' : 'Choose image', stampInp),
      s.stampDataUrl ? h('button', { class: 'link danger', style: 'margin-left:6px', onclick: () => { s.stampDataUrl = ''; showStamp(); } }, 'Remove') : null,
      h('div', { class: 'hint' }, 'PNG with a transparent background. It already contains the signature.')));
  stampInp.addEventListener('change', () => { const f = stampInp.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { s.stampDataUrl = rd.result; showStamp(); }; rd.readAsDataURL(f); });
  showStamp();
  const pw = h('input', { type: 'password', value: s.ownerPassword || '', oninput: (ev) => { s.ownerPassword = ev.target.value; } });

  const SECTIONS = [
    ['uni', 'University data', () => !s.hostUni, () => [
      h('h3', {}, 'University data'),
      h('p', { class: 'small muted' }, 'Fixed values. The tool writes them where a form has the anchor shown on the right.'),
      h('div', { class: 'fgrid' },
        ...field('hostUni', 'Host university', '#HOSTUNI#'), ...field('erasmus', 'Erasmus code', '#ERASMUS#'),
        ...field('faculty', 'School / department', '#FACULTY#'), ...field('address', 'Address', '#ADDRESS#'),
        ...field('contact', 'Contact email', '#CONTACT#'), ...field('phone', 'Phone', '#PHONE#'), ...field('place', 'Place of signature', '#PLACE#'))]],
    ['sign', 'Signers and stamp', () => !s.stampDataUrl || !(s.profiles[0] || {}).name, () => [
      h('h3', {}, 'Signers'),
      h('p', { class: 'small muted' }, 'Choose the profile in the header ("Signing as"). Tick "p.p." for people who sign on behalf of the responsible person.'),
      profBox,
      h('h3', { style: 'margin-top:22px' }, 'Stamp with signature'),
      stampBox,
      h('div', { class: 'fgrid', style: 'margin-top:12px' }, ...field('stampWidthMm', 'Stamp width in mm', '', 'number'))]],
    ['sec', 'Signature and lock', () => false, () => [
      h('h3', {}, 'Signature and lock'),
      toggle('requireSignature', 'Require a digital signature', 'Recommended. Nothing is processed without a certificate (button "Certificate" in the header). Signed PDFs are certified: PDF readers block changes, and any change makes the signature invalid.'),
      toggle('lock', 'Lock PDFs without a certificate', 'Only used when no certificate is loaded. Everyone can open and print. Changes need the owner password.', true),
      h('div', { class: 'fgrid', style: 'margin-top:10px' }, h('label', {}, 'Owner password'), h('div', {}, h('div', { style: 'display:flex;gap:6px' }, pw, h('button', { onclick: () => { pw.type = pw.type === 'password' ? 'text' : 'password'; } }, 'Show')),
        h('div', { class: 'hint' }, 'Only for the lock without a certificate. Needed to add the departure part to a locked PDF later. Keep it safe.')))]],
    ['checks', 'Checks', () => false, () => [
      h('h3', {}, 'Your team'),
      h('div', { class: 'fgrid' }, h('label', {}, 'Department'), h('div', {}, h('select', { onchange: (ev) => { s.department = ev.target.value; } },
        h('option', { value: '', selected: !s.department }, 'All departments'),
        Object.entries(DEPARTMENTS).map(([k, l]) => h('option', { value: k, selected: s.department === k }, l))),
      h('div', { class: 'hint' }, 'Only entries of this department are loaded from the export (column "Department at TUM").'))),
      h('h3', { style: 'margin-top:22px' }, 'Rules'),
      toggle('autoCheck', 'Mark as checked automatically', 'Without review, when the tool found nothing to note and: for arrival, the first activity is one of the choices of the web form; for departure, the exam list (read offline) shows the family name and a last regular exam on the departure date.'),
      toggle('requireSelfCheckCode', 'Require the self-check code', 'Reject PDFs without the matching code from the Anchor Self-Check. Not checked when the student could not add anchors.'),
      toggle('requireFileNames', 'Require file names', 'Reject form PDFs not named like "Familyname_Firstname.pdf" and screenshots not named like "Familyname_Firstname_exams.png".'),
      toggle('requireExamProof', 'Require the exam list for departure', 'Reject departure / stay requests without the exam list screenshot. Never needed for arrival only.')]],
    ['dates', 'Semester dates', () => false, () => [
      h('h3', {}, 'Semester dates'),
      h('div', { class: 'fgrid' },
        ...field('winterStart', 'Winter semester starts', 'MM-DD', 'text', 'Optional, e.g. 10-01. Earlier arrival dates are rejected. Also used for "academic year".'),
        ...field('summerStart', 'Summer semester starts', 'MM-DD', 'text', 'Optional, e.g. 04-01. The year is the second year of the academic year (2026/27 means 2027).'),
        ...field('earliestDate', 'Earliest arrival (fixed date)', '', 'date', 'Optional. One fixed date for all entries. Usually leave empty.')),
      h('h3', { style: 'margin-top:22px' }, 'Retake periods'),
      h('p', { class: 'small muted' }, `Computed from the first lecture day of the next semester: Monday two weeks before until the Saturday of the first lecture week. Already included: ${KNOWN_LECTURE_STARTS.map((l) => { const p = retakePeriodFor(l); return `lectures from ${fmtDate(l)}: retakes ${fmtDate(p.from)} to ${fmtDate(p.to)}`; }).join('; ')}.`),
      h('div', { class: 'fgrid' },
        ...field('lectureStarts', 'More lecture starts', '', 'text', 'From the TUM president\'s circular, e.g. "11.10.2027, 10.04.2028". Add the new dates once a year.'),
        ...field('winterRetakeFrom', 'Fallback: winter retakes from', 'MM-DD', 'text', 'Only when the next lecture start is unknown: exam dates from this day to 30 April count as possible retakes.'),
        ...field('summerRetakeFrom', 'Fallback: summer retakes from', 'MM-DD', 'text', 'Only when the next lecture start is unknown: exam dates from this day to 31 October count as possible retakes.'))]],
    ['mail', 'Emails', () => false, () => [
      h('h3', {}, 'Emails'),
      toggle('emlDrafts', 'Email drafts in the ZIP', 'One .eml file per student in the folder "email-drafts": the signed PDF attached, or the reasons of the rejection. Double-click a file: Outlook opens it as an unsent draft. Check it and click Send.'),
      h('div', { class: 'fgrid', style: 'margin-top:10px' }, h('label', {}, 'Signature in emails'), h('div', {}, h('textarea', { rows: 3, oninput: (ev) => { s.mailSignature = ev.target.value; } }, s.mailSignature || ''), h('div', { class: 'hint' }, 'For example your name and team. Added below "Kind regards".')))]],
    ['backup', 'Import / export', () => false, () => [
      h('h3', {}, 'Settings file'),
      h('p', { class: 'small' }, 'Export the settings once and share the file with your team. Everyone imports it and is ready. The file never contains a certificate or its password.'),
      h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
        h('button', { onclick: () => download('confirmation-tool-settings.json', strToU8(JSON.stringify(s, null, 1)), 'application/json') }, icon('download'), 'Export settings'),
        importButton('Import settings')),
      h('p', { class: 'small muted', style: 'margin-top:14px' }, 'The settings also stay in this browser. A settings file contains the owner password: store it like a password.')]],
  ];
  const nav = h('nav', { class: 'setnav' });
  const content = h('div', { class: 'setbody' });
  const built = {};
  const go = (k) => {
    tab = k;
    nav.replaceChildren(...SECTIONS.map(([key, label, todo]) => h('button', { class: key === k ? 'on' : '', onclick: () => go(key) }, label, todo() ? h('span', { class: 'todo', title: 'Something is missing here' }) : null)));
    if (!built[k]) built[k] = SECTIONS.find(([key]) => key === k)[3]();
    content.replaceChildren(...built[k]);
  };
  go(tab);
  const dlg = dialog('Settings', h('div', { class: 'set' }, nav, content), [
    h('button', { class: 'primary', onclick: () => { settings = s; if (!saveSettings()) toast('Settings could not be stored in this browser. Use "Export settings".'); dlg.close(); if (csv.headers.length) buildEntriesFromCSV(); render(); toast('Settings saved'); } }, icon('check'), 'Save'),
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
  ], { cls: 'wide settings', raw: true });
  dlg.style.height = 'min(720px, 92vh)';
}

function openCertificates() {
  const fileInp = h('input', { type: 'file', accept: '.p12,.pfx,application/x-pkcs12' });
  const pw = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Certificate password' });
  const msg = h('div', { class: 'msgs' });
  const infoBox = h('div');
  const showInfo = () => {
    infoBox.replaceChildren();
    if (!signer) { infoBox.append(h('div', { class: 'verdict warn' }, h('b', {}, 'No certificate in use'), settings.requireSignature ? 'Your settings require a digital signature: nothing is processed without it.' : 'Output PDFs are only locked with the owner password.')); return; }
    const i = signer.info;
    const now = new Date();
    const days = Math.round((i.notAfter - now) / 864e5);
    infoBox.append(h('div', { class: 'verdict ok' }, h('b', {}, `✓ ${i.name}`), i.email || ''),
      h('table', { class: 'kv' },
        h('tr', {}, h('th', {}, 'Issued by'), h('td', {}, i.selfSigned ? 'self-signed (test certificate)' : i.issuer)),
        h('tr', {}, h('th', {}, 'Valid'), h('td', {}, `${fmtDate(isoLocal(i.notBefore))} – ${fmtDate(isoLocal(i.notAfter))}`))));
    if (i.notAfter < now) infoBox.append(h('div', { class: 'msgs' }, h('div', { class: 'm-bad' }, 'This certificate has expired. Signatures will be shown as invalid.')));
    else if (days < 30) infoBox.append(h('div', { class: 'msgs' }, h('div', { class: 'm-warn' }, `The certificate expires in ${days} days.`)));
    if (i.selfSigned) infoBox.append(h('div', { class: 'msgs' }, h('div', { class: 'm-warn' }, 'Self-signed certificates are fine for tests. PDF readers will not show them as trusted.')));
  };
  showInfo();
  const use = async () => {
    msg.replaceChildren();
    const f = fileInp.files[0];
    if (!f) { msg.append(h('div', { class: 'm-bad' }, 'Please choose a .p12 or .pfx file.')); return; }
    const bytes = new Uint8Array(await f.arrayBuffer());
    try {
      const info = readCertificate(bytes, pw.value);
      signer = { p12: bytes, passphrase: pw.value, info };
      pw.value = '';
      entries.forEach((e) => { e.result = null; e.checked = false; e.autoChecked = false; });
      showInfo(); render();
      toast('Certificate in use');
    } catch (err) { msg.append(h('div', { class: 'm-bad' }, err.message)); }
  };
  const body = h('div', {},
    infoBox,
    h('h3', { style: 'margin-top:18px' }, 'Load a certificate'),
    h('div', { class: 'fgrid' },
      h('label', {}, 'Certificate file'), h('div', {}, fileInp, h('div', { class: 'hint' }, '.p12 or .pfx')),
      h('label', {}, 'Password'), pw),
    msg,
    h('p', { class: 'small muted', style: 'margin-top:16px' }, 'Every finished PDF gets a real digital signature (PKCS#7, SHA-256) that certifies the document: PDF readers show who signed it and block changes. The certificate and the password stay only in this open browser tab. They are never stored and are not part of the settings file.'));
  pw.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') use(); });
  const dlg = dialog('Certificate', body, [
    h('button', { class: 'primary', onclick: use }, icon('check'), 'Use'),
    h('button', { onclick: () => { signer = null; entries.forEach((e) => { e.result = null; }); showInfo(); render(); toast('Certificate removed'); } }, 'Stop using certificate'),
    h('span', { class: 'grow' }),
    h('button', { onclick: () => dlg.close() }, 'Close'),
  ]);
}

function openAnchors() {
  const groups = {};
  for (const [k, d] of Object.entries(ANCHORS)) (groups[d.group] = groups[d.group] || []).push([k, d]);
  const body = h('div', {},
    h('p', { class: 'small muted', style: 'margin-top:0' }, 'Students type these anchors into the empty fields of their form. Click an anchor to copy it.'),
    Object.entries(groups).map(([g, list]) => [h('h3', {}, g), h('table', { class: 'kv' }, list.map(([k, d]) => h('tr', {}, h('th', {}, h('button', { class: 'link code', title: 'Copy', onclick: () => copyText(`#${k}#`) }, `#${k}#`)), h('td', {}, d.label))))]),
    h('h3', {}, 'Options'),
    h('table', { class: 'kv' },
      h('tr', {}, h('th', {}, h('code', {}, '#KEY:FILLED#')), h('td', {}, 'Already filled in the document. The tool only removes the anchor.')),
      h('tr', {}, h('th', {}, h('code', {}, '#KEY:ARR#')), h('td', {}, 'Belongs to the arrival part (forms with two signature fields).')),
      h('tr', {}, h('th', {}, h('code', {}, '#KEY:DEP#')), h('td', {}, 'Belongs to the departure part. Filled later.'))),
    h('h3', {}, 'Also accepted'),
    h('table', { class: 'kv' }, Object.entries(ALIASES).map(([a, k]) => h('tr', {}, h('th', {}, `#${a}#`), h('td', {}, `same as #${k}#`)))));
  const dlg = dialog('Anchor reference', body, [h('button', { onclick: () => dlg.close() }, 'Close')]);
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
async function loadCsvFile(f) {
  let text = await f.text();
  if (text.includes('\ufffd')) text = new TextDecoder('windows-1252').decode(new Uint8Array(await f.arrayBuffer())); // not UTF-8
  const p = parseCSV(text);
  csvFileName = f.name;
  csv = { headers: p.headers, rows: p.rows, mapping: guessMapping(p.headers), defaultType: csv.defaultType };
  buildEntriesFromCSV();
  render();
}
async function handleFiles(files) {
  const csvs = files.filter((x) => /\.(csv|txt)$/i.test(x.name));
  const rest = files.filter((x) => !/\.(csv|txt)$/i.test(x.name));
  if (csvs.length > 1) toast('Only one CSV export at a time. The first one is used.');
  if (csvs.length) await loadCsvFile(csvs[0]);
  if (rest.length) await addPdfFiles(rest);
}

window.addEventListener('DOMContentLoaded', () => {
  $('#procDate').value = isoLocal(new Date());
  $('#version').textContent = ` ${TOOL_VERSION}`;
  $('#profileSel').addEventListener('change', (ev) => { settings.activeProfile = +ev.target.value; saveSettings(); entries.forEach((e) => { e.result = null; e.checked = false; e.autoChecked = false; }); render(); toast('Signer changed – run the check again'); });
  $('#procDate').addEventListener('change', () => { entries.forEach((e) => { e.result = null; e.checked = false; e.autoChecked = false; }); renderTable(); });
  $('#btnSettings').addEventListener('click', () => openSettings());
  $('#btnAnchors').addEventListener('click', openAnchors);
  $('#btnCert').addEventListener('click', openCertificates);
  $('#sigState').addEventListener('click', openCertificates);
  $('#btnProcess').addEventListener('click', processAll);
  $('#btnZip').addEventListener('click', zipReady);
  $('#onlyChecked').addEventListener('change', renderSummary);
  $('#btnCsv').addEventListener('click', () => download(`results_${today()}.csv`, strToU8(resultsCSV()), 'text/csv'));
  $('#btnAddManual').addEventListener('click', () => { const e = { uid: uidCounter++, record: emptyRecord(), file: null, result: null, checked: false }; entries.push(e); render(); openEdit(e, true); });
  $('#search').addEventListener('input', (ev) => { query = ev.target.value.trim(); renderTable(); });
  $('#inCsv').addEventListener('change', async (ev) => { const f = ev.target.files[0]; ev.target.value = ''; if (f) await loadCsvFile(f); });
  $('#inPdf').addEventListener('change', async (ev) => { const fs = [...ev.target.files]; ev.target.value = ''; await handleFiles(fs); });
  const all = h('input', { type: 'file', multiple: true, accept: '.csv,.txt,application/pdf,.pdf,image/png,image/jpeg,.png,.jpg,.jpeg,.gif', style: 'display:none' });
  all.addEventListener('change', async () => { const fs = [...all.files]; all.value = ''; await handleFiles(fs); });
  document.body.append(all);
  $('#dzAll').addEventListener('click', (ev) => { if (ev.target.tagName !== 'LABEL' && ev.target.tagName !== 'INPUT') all.click(); });
  // drop files anywhere on the page
  let depth = 0;
  window.addEventListener('dragenter', (ev) => { if ([...(ev.dataTransfer?.types || [])].includes('Files')) { depth++; document.body.classList.add('dragging'); } });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) document.body.classList.remove('dragging'); });
  window.addEventListener('dragover', (ev) => ev.preventDefault());
  window.addEventListener('drop', (ev) => {
    ev.preventDefault(); depth = 0; document.body.classList.remove('dragging');
    if (document.querySelector('dialog[open]')) return;
    const fs = [...(ev.dataTransfer?.files || [])]; if (fs.length) handleFiles(fs);
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closeMenu(); });
  window.addEventListener('beforeunload', (ev) => { if (entries.some((e) => e.result && e.result.output)) { ev.preventDefault(); ev.returnValue = ''; } });
  render();
});

// for tests
window.__tool = { get entries() { return entries; }, get settings() { return settings; }, set settings(v) { settings = v; render(); } };
