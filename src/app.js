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
function toast(msg) {
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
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
  if (otherDept) toast(`${otherDept} entr${otherDept === 1 ? 'y' : 'ies'} of other departments hidden (Settings → Department)`);
  entries = mine;
  looseFiles = looseFiles.concat(keepFiles);
  autoAssign();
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
    const n = normName(f.name);
    const proofHits = entries.filter((e) => !e.proof && e.record.screenshot && (normName(e.record.screenshot) === n || normName(e.record.screenshot).includes(n) || n.includes(normName(e.record.screenshot))));
    if (proofHits.length === 1) { proofHits[0].proof = file; continue; }
    if (isImg) {
      const plain = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const byName = entries.filter((e) => !e.proof && plain(e.record.lastName).length >= 3 && plain(n).includes(plain(e.record.lastName)));
      if (byName.length === 1) byName[0].proof = file; else looseProofs.push(file);
      continue;
    }
    looseFiles.push(file);
  }
  autoAssign();
  render();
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
  const btn = $('#btnProcess'); btn.disabled = true;
  for (const e of entries) if (e.file) await processEntry(e);
  btn.disabled = false;
  const n = entries.filter((e) => e.result).length;
  toast(`${n} document(s) processed`);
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
// Rendering: main table
// ---------------------------------------------------------------------------
const STATUS = {
  ok: ['Ready', 'st-ok'], warning: ['Ready – check notes', 'st-warn'], rejected: ['Rejected', 'st-bad'],
  error: ['Staff action needed', 'st-err'], busy: ['Working …', 'st-busy'], manual: ['By hand – no anchors', 'st-err'],
};
function statusBadge(e) {
  if (!e.file) return h('span', { class: 'badge st-none' }, 'No PDF');
  if (!e.result) return h('span', { class: 'badge st-none' }, 'Not processed');
  let [txt, cls] = STATUS[e.result.status] || ['?', ''];
  if (READY.includes(e.result.status) && e.result.phase === 'arrival-done') { txt = 'Arrival part done – departure later'; cls = 'st-part'; }
  return h('span', {}, h('span', { class: `badge ${cls}` }, txt), e.result.signed ? h('div', { class: 'small ok-text' }, '✎ digitally signed') : null);
}
const TYPE_LABEL = { arrival: 'Arrival', departure: 'Departure / stay', both: 'Arrival + departure' };

const needsProof = (r) => r.requestType === 'departure' || (r.requestType === 'both' && !!r.departure);
function renderTable() {
  const tb = $('#entries tbody');
  tb.replaceChildren();
  if (!entries.length) {
    tb.append(h('tr', {}, h('td', { colspan: 7, class: 'empty' }, 'No entries yet. Load the CSV export of the web form, or add a PDF and enter the data by hand.')));
  }
  entries.forEach((e, i) => {
    const r = e.record;
    const dates = [r.arrival && `Arr. ${fmtDate(r.arrival)}`, r.departure && `Dep. ${fmtDate(r.departure)}`].filter(Boolean).join(' · ') || '–';
    const fileCell = e.file
      ? h('span', { class: 'file' }, e.file.name, ' ', h('button', { class: 'link', title: 'Remove PDF from this entry', onclick: () => { looseFiles.push(e.file); e.file = null; e.result = null; render(); } }, '✕'))
      : (looseFiles.length
        ? h('select', { onchange: (ev) => { const f = looseFiles.splice(+ev.target.value, 1)[0]; e.file = f; e.result = null; render(); } },
          h('option', { value: '' }, 'Assign PDF …'), looseFiles.map((f, k) => h('option', { value: k }, f.name)))
        : h('span', { class: 'muted' }, 'no PDF'));
    const res = e.result;
    const msgs = h('div', { class: 'msgs' });
    if (res && res.reasons) res.reasons.forEach((x) => msgs.append(h('div', { class: 'm-bad' }, x)));
    if (res && res.staffErrors) res.staffErrors.forEach((x) => msgs.append(h('div', { class: 'm-err' }, x)));
    if (res && res.warnings) res.warnings.forEach((x) => msgs.append(h('div', { class: 'm-warn' }, x)));
    const actions = h('div', { class: 'actions' },
      h('button', { onclick: () => openEdit(e) }, 'Edit data'),
      e.file && h('button', { onclick: () => processEntry(e) }, 'Run'),
      e.file && h('button', { onclick: () => openPreview(e) }, res && res.output ? 'Review' : 'View PDF'),
      res && res.status === 'rejected' && h('button', { onclick: () => copyText(res.reasons.join('\n')) }, 'Copy reasons'),
      res && res.status === 'rejected' && h('button', { onclick: () => copyText(rejectionMail(e)) }, 'Copy email'),
      res && (res.status === 'rejected' || (READY.includes(res.status) && res.output)) && r.email && h('button', { title: 'Email draft for Outlook: double-click the file, check it, click Send', onclick: () => download(emlName(e), emlDraft(e), 'message/rfc822') }, 'Outlook draft'),
      res && res.output && h('button', { onclick: () => download(outputName(r, res.phase), res.output, 'application/pdf') }, 'Download'),
      h('button', { class: 'link danger', title: 'Delete entry', onclick: () => { if (e.file) looseFiles.push(e.file); entries.splice(i, 1); render(); } }, 'Delete'),
    );
    tb.append(h('tr', { class: e.checked ? 'checked' : '' },
      h('td', {}, h('strong', {}, `${r.lastName || '?'}, ${r.firstName || ''}`), h('div', { class: 'muted small' }, r.homeUni || ''), r.id ? h('div', { class: 'muted small' }, `ID ${r.id}`) : null),
      h('td', {}, TYPE_LABEL[r.requestType] || h('span', { class: 'm-warn' }, 'unknown')),
      h('td', { class: 'small' }, dates),
      h('td', { class: 'small' }, fileCell, needsProof(r) ? h('div', { class: e.proof ? 'ok-text' : 'm-warn' }, e.proof ? `Exam list: ${e.proof.name}` : 'Exam list: not loaded') : null),
      h('td', {}, statusBadge(e),
        e.checked ? h('div', { class: 'small ok-text', title: e.autoChecked && e.auto ? e.auto.why.join('\n') : '' }, e.autoChecked ? '✓ checked automatically' : '✓ checked') : null,
        !e.checked && res && res.busyNote ? h('div', { class: 'small muted' }, res.busyNote) : null,
        !e.checked && e.auto && !e.auto.auto && res && res.status === 'ok' ? h('div', { class: 'small m-warn', title: e.auto.missing.join('\n') }, 'Check by hand: ' + e.auto.missing[0]) : null),
      h('td', {}, msgs),
      h('td', {}, actions),
    ));
  });
  const counts = { ready: 0, rej: 0, err: 0, manual: 0 };
  for (const e of entries) {
    if (!e.result) continue;
    if (READY.includes(e.result.status)) counts.ready++;
    else if (e.result.status === 'rejected') counts.rej++;
    else if (e.result.status === 'error') counts.err++;
    else if (e.result.status === 'manual') counts.manual++;
  }
  $('#summary').textContent = `${settings.department ? DEPARTMENTS[settings.department] + ': ' : ''}${entries.length} entries${otherDept ? ` (${otherDept} of other departments hidden)` : ''} · ${counts.ready} ready · ${counts.rej} rejected · ${counts.err} need staff action · ${counts.manual} by hand · ${entries.filter((e) => e.checked).length} checked`;
}

function renderLoose() {
  const box = $('#loose');
  box.replaceChildren();
  if (!looseFiles.length) { renderLooseProofs(box); return; }
  box.append(h('div', { class: 'loose-title' }, `${looseFiles.length} PDF(s) not assigned to an entry:`));
  looseFiles.forEach((f, k) => {
    box.append(h('div', { class: 'loose-item' },
      h('span', { class: 'file' }, f.name),
      entries.some((e) => !e.file) ? h('select', { onchange: (ev) => { const e = entries.find((x) => x.uid === +ev.target.value); if (!e) return; e.file = looseFiles.splice(k, 1)[0]; e.result = null; render(); } },
        h('option', { value: '' }, 'Assign to …'), entries.filter((e) => !e.file).map((e) => h('option', { value: e.uid }, `${e.record.lastName}, ${e.record.firstName}${e.record.fileName ? ' – ' + e.record.fileName : ''}`))) : null,
      h('button', { onclick: () => { const e = { uid: uidCounter++, record: emptyRecord(), file: looseFiles.splice(k, 1)[0], result: null, checked: false }; entries.push(e); render(); openEdit(e); } }, 'New entry with this PDF'),
      h('button', { class: 'link danger', onclick: () => { looseFiles.splice(k, 1); render(); } }, 'Remove'),
    ));
  });
  renderLooseProofs(box);
}
function renderLooseProofs(box) {
  if (!looseProofs.length) return;
  box.append(h('div', { class: 'loose-title' }, `${looseProofs.length} exam list screenshot(s) not assigned:`));
  looseProofs.forEach((f, k) => {
    box.append(h('div', { class: 'loose-item' }, h('span', { class: 'file' }, f.name),
      h('select', { onchange: (ev) => { const e = entries.find((x) => x.uid === +ev.target.value); if (!e) return; e.proof = looseProofs.splice(k, 1)[0]; render(); runAutoCheck(e).then(renderTable); } },
        h('option', { value: '' }, 'Assign as exam list of …'), entries.map((e) => h('option', { value: e.uid }, `${e.record.lastName}, ${e.record.firstName}`))),
      h('button', { class: 'link danger', onclick: () => { looseProofs.splice(k, 1); render(); } }, 'Remove')));
  });
}
function emptyRecord() { const r = {}; for (const [f] of FIELDS) r[f] = ''; r.requestType = csv.defaultType || ''; return r; }

function renderMapping() {
  const box = $('#mapping');
  box.replaceChildren();
  if (!csv.headers.length) { $('#csvInfo').textContent = 'No CSV loaded.'; return; }
  $('#csvInfo').textContent = `${csv.rows.length} rows, ${csv.headers.length} columns.`;
  const grid = h('div', { class: 'mapgrid' });
  for (const [field, label] of FIELDS) {
    grid.append(h('label', {}, label), h('select', {
      onchange: (ev) => { const v = ev.target.value; if (v === '') delete csv.mapping[field]; else csv.mapping[field] = +v; buildEntriesFromCSV(); render(); },
    }, h('option', { value: '' }, '— not in export —'), csv.headers.map((hd, i) => h('option', { value: i, selected: csv.mapping[field] === i }, hd || `(column ${i + 1})`))));
  }
  grid.append(h('label', {}, 'Request type if missing'), h('select', { onchange: (ev) => { csv.defaultType = ev.target.value; buildEntriesFromCSV(); render(); } },
    h('option', { value: '' }, 'guess from dates'), ['arrival', 'departure', 'both'].map((t) => h('option', { value: t, selected: csv.defaultType === t }, TYPE_LABEL[t]))));
  box.append(grid);
}

function renderHeader() {
  const sel = $('#profileSel');
  sel.replaceChildren(...settings.profiles.map((p, i) => h('option', { value: i, selected: i === settings.activeProfile }, `${p.label || p.name || 'Profile ' + (i + 1)}${p.pp ? ' (p.p.)' : ''}`)));
  const problems = [];
  if (!settings.stampDataUrl) problems.push('no stamp image');
  if (settings.requireSignature && !signer) problems.push('no certificate loaded (digital signature required)');
  else if (!signer && !settings.ownerPassword && settings.lock) problems.push('no owner password');
  const sig = $('#sigState');
  if (signer) {
    const exp = signer.info.notAfter < new Date();
    sig.className = exp ? 'sig sig-bad' : 'sig sig-on';
    sig.textContent = exp ? `Certificate expired: ${signer.info.name}` : `✎ Digital signature: ${signer.info.name}`;
  } else {
    sig.className = 'sig sig-off';
    sig.textContent = 'No digital signature – PDFs are only locked';
  }
  const prof = settings.profiles[settings.activeProfile] || {};
  if (!prof.name) problems.push('signer profile without name');
  $('#setupWarn').textContent = problems.length ? `Settings incomplete: ${problems.join(', ')}.` : '';
}

function render() { renderHeader(); renderMapping(); renderLoose(); renderTable(); }

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------
function dialog(title, body, buttons = []) {
  const dlg = h('dialog', { class: 'dlg' },
    h('div', { class: 'dlg-head' }, h('h2', {}, title), h('button', { class: 'link', onclick: () => dlg.close() }, '✕')),
    h('div', { class: 'dlg-body' }, body),
    h('div', { class: 'dlg-foot' }, buttons));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

function openEdit(e) {
  const inputs = {};
  const grid = h('div', { class: 'formgrid' });
  for (const [field, label] of FIELDS) {
    let inp;
    if (field === 'requestType') {
      inp = h('select', {}, h('option', { value: '' }, '—'), ['arrival', 'departure', 'both'].map((t) => h('option', { value: t, selected: e.record.requestType === t }, TYPE_LABEL[t])));
    } else if (DATE_FIELDS.includes(field)) {
      inp = h('input', { type: 'date', value: e.record[field] || '' });
    } else {
      inp = h('input', { type: 'text', value: e.record[field] || '' });
    }
    inputs[field] = inp;
    grid.append(h('label', {}, label), inp);
  }
  const dlg = dialog('Edit data', grid, [
    h('button', { class: 'primary', onclick: () => { for (const [f] of FIELDS) e.record[f] = inputs[f].value.trim(); e.result = null; dlg.close(); render(); } }, 'Save'),
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
  ]);
}

async function openPreview(e) {
  const res = e.result;
  const hasOut = res && res.output;
  let showOut = !!hasOut;
  const pagesBox = h('div', { class: 'pages' });
  const side = h('div', { class: 'side' });
  const r = e.record;
  side.append(
    h('h3', {}, `${r.firstName} ${r.lastName}`),
    h('table', { class: 'kv' }, FIELDS.filter(([f]) => r[f]).map(([f, l]) => h('tr', {}, h('th', {}, l), h('td', {}, DATE_FIELDS.includes(f) ? fmtDate(r[f]) : (f === 'requestType' ? TYPE_LABEL[r[f]] : r[f]))))),
  );
  if (res) {
    const list = h('div', { class: 'msgs' });
    (res.reasons || []).forEach((x) => list.append(h('div', { class: 'm-bad' }, x)));
    (res.staffErrors || []).forEach((x) => list.append(h('div', { class: 'm-err' }, x)));
    (res.warnings || []).forEach((x) => list.append(h('div', { class: 'm-warn' }, x)));
    if (res.anchors && res.anchors.length) list.append(h('div', { class: 'small muted' }, 'Anchors found: ' + res.anchors.map((a) => `${a.raw} (p.${a.page}, ${a.source === 'text' ? 'text' : a.source === 'field' ? 'form field' : 'text box'})`).join(', ')));
    side.append(list);
  }
  if (res && res.signed) side.append(h('p', { class: 'small ok-text' }, `✎ Digitally signed by ${signer ? signer.info.name : 'the certificate in use'}.`));
  if (e.auto) {
    side.append(h('h3', {}, 'Automatic check'),
      e.auto.auto ? h('p', { class: 'small ok-text' }, '✓ Everything fits. ' + e.auto.why.join(' · ')) : h('div', { class: 'msgs' }, e.auto.missing.map((x) => h('div', { class: 'm-warn' }, x))));
  }
  if (needsProof(r)) {
    side.append(h('h3', {}, 'Exam list (proof of the last academic activity)'),
      h('table', { class: 'kv' },
        h('tr', {}, h('th', {}, 'Departure date in the web form'), h('td', {}, h('strong', {}, r.departure ? fmtDate(r.departure) : '–'))),
        r.lastActivity ? h('tr', {}, h('th', {}, 'Last activity'), h('td', {}, r.lastActivity)) : null));
    if (e.exam) {
      side.append(h('table', { class: 'kv' },
        h('tr', {}, h('th', {}, 'Read from the exam list'), h('td', {}, e.exam.verified ? h('strong', { class: 'ok-text' }, '✓ fits the web form') : h('strong', { class: 'm-warn' }, 'does not fit – please check'))),
        e.exam.lastExam !== undefined ? h('tr', {}, h('th', {}, 'Last exam date found'), h('td', {}, e.exam.lastExam ? fmtDate(e.exam.lastExam) : '–')) : null,
        e.exam.nameFound !== undefined ? h('tr', {}, h('th', {}, 'Family name found'), h('td', {}, e.exam.nameFound ? 'yes' : 'no')) : null));
      if (e.exam.notes && e.exam.notes.length) side.append(h('div', { class: 'msgs' }, e.exam.notes.map((x) => h('div', { class: 'm-warn' }, x))));
    }
    if (!e.proof) side.append(h('div', { class: 'msgs' }, h('div', { class: 'm-warn' }, 'No exam list loaded. Drop the screenshot file into step 2 to see it here.')));
    else if (e.proof.type === 'image') {
      const url = URL.createObjectURL(new Blob([e.proof.bytes]));
      side.append(h('a', { href: url, target: '_blank', title: 'Open in full size' }, h('img', { src: url, class: 'proof', alt: 'Exam list' })),
        h('p', { class: 'small muted' }, 'Check: the name at the top right, the last exam in the regular exam period, and that its date matches the departure date.'));
    } else {
      const cv = h('canvas', { class: 'proof' });
      side.append(cv, h('p', { class: 'small muted' }, 'Check: the name at the top right, the last exam in the regular exam period, and that its date matches the departure date.'));
      (async () => {
        try {
          const d = await pdfjsLib.getDocument({ data: e.proof.bytes.slice(0), isEvalSupported: false }).promise;
          const pg = await d.getPage(1); const vp = pg.getViewport({ scale: 400 / pg.getViewport({ scale: 1 }).width });
          cv.width = vp.width; cv.height = vp.height;
          await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; d.destroy();
        } catch (err) { cv.replaceWith(h('div', { class: 'm-bad' }, 'Cannot display the exam list: ' + err.message)); }
      })();
    }
  }
  side.append(h('p', { class: 'small muted' }, 'Yellow boxes show what the tool wrote. Please check every value, the stamp position and that all fields of the form are filled.'));

  const draw = async () => {
    pagesBox.replaceChildren(h('div', { class: 'muted' }, 'Rendering …'));
    const bytes = showOut ? res.output : e.file.bytes;
    let doc;
    try { doc = await pdfjsLib.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise; } catch (err) { pagesBox.replaceChildren(h('div', { class: 'm-bad' }, 'Cannot display this PDF: ' + err.message)); return; }
    pagesBox.replaceChildren();
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(1.6, 760 / base.width);
      const vp = page.getViewport({ scale });
      const dpr = window.devicePixelRatio || 1;
      const cv = h('canvas', { width: Math.floor(vp.width * dpr), height: Math.floor(vp.height * dpr) });
      cv.style.width = `${vp.width}px`; cv.style.height = `${vp.height}px`;
      const wrap = h('div', { class: 'pagewrap', style: `width:${vp.width}px;height:${vp.height}px` }, cv);
      pagesBox.append(wrap);
      await page.render({ canvasContext: cv.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null, annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS }).promise;
      if (showOut) {
        for (const m of (res.marks || []).filter((mm) => mm.page === p - 1)) {
          const [x1, y1, x2, y2] = vp.convertToViewportRectangle([m.x - 1, m.y - 1, m.x + m.w + 1, m.y + m.h + 1]);
          wrap.append(h('div', { class: 'mark', title: m.label, style: `left:${Math.min(x1, x2)}px;top:${Math.min(y1, y2)}px;width:${Math.abs(x2 - x1)}px;height:${Math.abs(y2 - y1)}px` }));
        }
      }
    }
    doc.destroy();
  };
  const toggle = hasOut ? h('div', { class: 'seg' },
    h('button', { class: 'on', onclick: (ev) => { showOut = true; ev.target.classList.add('on'); ev.target.nextSibling.classList.remove('on'); draw(); } }, 'Result'),
    h('button', { onclick: (ev) => { showOut = false; ev.target.classList.add('on'); ev.target.previousSibling.classList.remove('on'); draw(); } }, 'Original upload')) : null;
  const body = h('div', { class: 'preview' }, h('div', { class: 'pcol' }, toggle, pagesBox), side);
  const dlg = dialog(`Review: ${r.lastName}, ${r.firstName}`, body, [
    hasOut && h('button', { class: 'primary', onclick: () => { e.checked = true; dlg.close(); renderTable(); } }, '✓ Checked – correct'),
    hasOut && h('button', { onclick: () => download(outputName(r, res.phase), res.output, 'application/pdf') }, 'Download PDF'),
    h('button', { onclick: () => dlg.close() }, 'Close'),
  ]);
  dlg.classList.add('wide');
  draw();
}

function openSettings() {
  const s = JSON.parse(JSON.stringify(settings));
  const field = (key, label, type = 'text', hint = '') => {
    const inp = h('input', { type, value: s[key] ?? '' });
    inp.addEventListener('input', () => { s[key] = type === 'number' ? Number(inp.value) : inp.value; });
    return [h('label', {}, label), h('div', {}, inp, hint ? h('div', { class: 'small muted' }, hint) : null)];
  };
  const profBox = h('div');
  const renderProfiles = () => {
    profBox.replaceChildren(h('table', { class: 'prof' },
      h('tr', {}, h('th', {}, 'Profile label'), h('th', {}, '#SIGNER#'), h('th', {}, '#POSITION#'), h('th', {}, 'p.p. before stamp'), h('th', {})),
      s.profiles.map((p, i) => h('tr', {},
        h('td', {}, h('input', { value: p.label || '', oninput: (ev) => { p.label = ev.target.value; } })),
        h('td', {}, h('input', { value: p.name || '', oninput: (ev) => { p.name = ev.target.value; } })),
        h('td', {}, h('input', { value: p.position || '', oninput: (ev) => { p.position = ev.target.value; } })),
        h('td', { class: 'c' }, h('input', { type: 'checkbox', checked: p.pp, onchange: (ev) => { p.pp = ev.target.checked; } })),
        h('td', {}, s.profiles.length > 1 ? h('button', { class: 'link danger', onclick: () => { s.profiles.splice(i, 1); if (s.activeProfile >= s.profiles.length) s.activeProfile = 0; renderProfiles(); } }, 'Remove') : null)))),
    h('button', { onclick: () => { s.profiles.push({ label: '', name: '', position: '', pp: true }); renderProfiles(); } }, '+ Add profile'));
  };
  renderProfiles();
  const stampPrev = h('img', { class: 'stampprev', alt: '' });
  const showStamp = () => { if (s.stampDataUrl) { stampPrev.src = s.stampDataUrl; stampPrev.style.display = ''; } else stampPrev.style.display = 'none'; };
  showStamp();
  const stampInp = h('input', { type: 'file', accept: 'image/png,image/jpeg' });
  stampInp.addEventListener('change', () => {
    const f = stampInp.files[0]; if (!f) return;
    const rd = new FileReader(); rd.onload = () => { s.stampDataUrl = rd.result; showStamp(); }; rd.readAsDataURL(f);
  });
  const pw = h('input', { type: 'password', value: s.ownerPassword || '', oninput: (ev) => { s.ownerPassword = ev.target.value; } });
  const lock = h('input', { type: 'checkbox', checked: s.lock !== false, onchange: (ev) => { s.lock = ev.target.checked; } });
  const body = h('div', {},
    h('h3', {}, 'Host university data (fixed values)'),
    h('div', { class: 'formgrid' },
      ...field('hostUni', '#HOSTUNI# – host university'), ...field('erasmus', '#ERASMUS# – Erasmus code'),
      ...field('faculty', '#FACULTY# – school / department'), ...field('address', '#ADDRESS# – address'),
      ...field('contact', '#CONTACT# – contact email'), ...field('phone', '#PHONE# – phone'), ...field('place', '#PLACE# – place of signature')),
    h('h3', {}, 'Signer profiles'),
    h('p', { class: 'small muted' }, 'The stamp image already contains the signature. Tick "p.p." for people who sign on behalf of the responsible person.'),
    profBox,
    h('h3', {}, 'Stamp (with signature)'),
    h('div', { class: 'formgrid' },
      h('label', {}, 'Image (PNG with transparent background)'), h('div', {}, stampInp, stampPrev),
      ...field('stampWidthMm', 'Stamp width in mm', 'number')),
    h('h3', {}, 'Signature, locking and rules'),
    h('div', { class: 'formgrid' },
      h('label', {}, 'Require digital signature'), h('div', {}, h('input', { type: 'checkbox', checked: !!s.requireSignature, onchange: (ev) => { s.requireSignature = ev.target.checked; } }),
        h('span', { class: 'small muted' }, ' Recommended. Nothing is processed without a certificate under "Certificates". The owner password lock below is then not used.')),
      h('label', {}, 'Lock output PDFs (fallback)'), h('div', {}, lock, h('span', { class: 'small muted' }, ' Only used without a digital signature. Everyone can open and print. Changes need the owner password.')),
      h('label', {}, 'Owner password'), h('div', {}, pw, ' ', h('button', { class: 'link', onclick: () => { pw.type = pw.type === 'password' ? 'text' : 'password'; } }, 'show'),
        h('div', { class: 'small muted' }, 'Only for the fallback lock (no certificate). Needed to add the departure part to a locked PDF later. Keep it safe.')),
      ...field('winterStart', 'Winter semester starts (MM-DD)', 'text', 'Optional, e.g. 10-01. Also used for "academic year". Earlier arrival dates are rejected. Needs the columns "duration of stay" and "academic year".'),
      ...field('summerStart', 'Summer semester starts (MM-DD)', 'text', 'Optional, e.g. 04-01. The year is the second year of the academic year (2026/27 → 2027).'),
      ...field('lectureStarts', 'More lecture starts (TUM)', 'text', `First lecture days of later semesters, from the TUM president's circular, e.g. "11.10.2027, 10.04.2028". The retake period is computed from them: Monday two weeks before until the Saturday of the first lecture week. Already included: ${KNOWN_LECTURE_STARTS.map((l) => { const p = retakePeriodFor(l); return `${fmtDate(l)} → retakes ${fmtDate(p.from)}–${fmtDate(p.to)}`; }).join('; ')}.`),
      ...field('winterRetakeFrom', 'Fallback: winter retakes from (MM-DD)', 'text', 'Only used when the next lecture start is not known: exam dates from this day to 30 April count as possible retakes.'),
      ...field('summerRetakeFrom', 'Fallback: summer retakes from (MM-DD)', 'text', 'Only used when the next lecture start is not known: exam dates from this day to 31 October count as possible retakes.'),
      h('label', {}, 'Require exam list for departure'), h('div', {}, h('input', { type: 'checkbox', checked: !!s.requireExamProof, onchange: (ev) => { s.requireExamProof = ev.target.checked; } }),
        h('span', { class: 'small muted' }, ' Reject departure / stay requests without the exam list screenshot (column "Exam list screenshot"). Not checked for arrival only.')),
      h('label', {}, 'Department'), h('div', {}, h('select', { onchange: (ev) => { s.department = ev.target.value; } },
        h('option', { value: '', selected: !s.department }, 'All departments'),
        Object.entries(DEPARTMENTS).map(([k, l]) => h('option', { value: k, selected: s.department === k }, l))),
        h('span', { class: 'small muted' }, ' Your team. Only entries of this department are loaded from the export (column "Department at TUM"). Load the CSV again after a change.')),
      h('label', {}, 'Email drafts in the ZIP'), h('div', {}, h('input', { type: 'checkbox', checked: !!s.emlDrafts, onchange: (ev) => { s.emlDrafts = ev.target.checked; } }),
        h('span', { class: 'small muted' }, ' Adds one .eml file per student to the ZIP (folder "email-drafts"): signed PDF attached, or the reasons of the rejection. Double-click a file: Outlook opens it as an unsent draft. Check it and click Send.')),
      h('label', {}, 'Require file names'), h('div', {}, h('input', { type: 'checkbox', checked: !!s.requireFileNames, onchange: (ev) => { s.requireFileNames = ev.target.checked; } }),
        h('span', { class: 'small muted' }, ' Reject form PDFs not named like "Familyname_Firstname.pdf" and screenshots not named like "Familyname_Firstname_exams.png" (any "text_text" with the right ending).')),
      h('label', {}, 'Mark as checked automatically'), h('div', {}, h('input', { type: 'checkbox', checked: !!s.autoCheck, onchange: (ev) => { s.autoCheck = ev.target.checked; } }),
        h('span', { class: 'small muted' }, ' A document is marked as checked without review when the tool found nothing to note and: for arrival, the first activity is one of the choices of the web form; for departure, the exam list (read offline) shows the family name and a last exam date that fits the departure date.')),
      h('label', {}, 'Require self-check code'), h('div', {}, h('input', { type: 'checkbox', checked: !!s.requireSelfCheckCode, onchange: (ev) => { s.requireSelfCheckCode = ev.target.checked; } }),
        h('span', { class: 'small muted' }, ' Reject PDFs without a matching code from the Anchor Self-Check (column "Self-check code"). Not checked when the student could not add anchors.')),
      ...field('earliestDate', 'Earliest allowed arrival date (fixed)', 'date', 'Optional. One fixed date for all entries. Usually leave empty and use the semester starts.'),
      ...field('mailSignature', 'Signature line in emails')),
  );
  const dlg = dialog('Settings', body, [
    h('button', { class: 'primary', onclick: () => { settings = s; if (!saveSettings()) toast('Settings could not be stored in this browser. Use "Export settings".'); dlg.close(); render(); } }, 'Save'),
    h('button', { onclick: () => download('confirmation-tool-settings.json', strToU8(JSON.stringify(s, null, 1)), 'application/json') }, 'Export settings'),
    h('label', { class: 'btnlike' }, 'Import settings', h('input', { type: 'file', accept: '.json', style: 'display:none', onchange: async (ev) => {
      try { const imp = JSON.parse(await ev.target.files[0].text()); settings = { ...DEFAULT_SETTINGS, ...imp }; saveSettings(); dlg.close(); render(); toast('Settings imported'); } catch (err) { toast('Invalid settings file'); }
    } })),
    h('button', { onclick: () => dlg.close() }, 'Cancel'),
  ]);
  dlg.classList.add('wide');
}

function openCertificates() {
  const fileInp = h('input', { type: 'file', accept: '.p12,.pfx,application/x-pkcs12' });
  const pw = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Certificate password' });
  const msg = h('div', { class: 'msgs' });
  const infoBox = h('div');
  const showInfo = () => {
    infoBox.replaceChildren();
    if (!signer) { infoBox.append(h('p', { class: 'muted' }, 'No certificate in use. Output PDFs are only locked with the owner password.')); return; }
    const i = signer.info;
    const now = new Date();
    const days = Math.round((i.notAfter - now) / 864e5);
    infoBox.append(h('table', { class: 'kv' },
      h('tr', {}, h('th', {}, 'Signer'), h('td', {}, i.name, i.email ? ` (${i.email})` : '')),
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
      entries.forEach((e) => { e.result = null; });
      showInfo(); render();
      toast('Certificate in use');
    } catch (err) { msg.append(h('div', { class: 'm-bad' }, err.message)); }
  };
  const body = h('div', {},
    h('h3', {}, 'Digital signature'),
    h('p', { class: 'small' }, 'Every finished PDF gets a real digital signature (PKCS#7, SHA-256). PDF readers show who signed it, and any later change makes the signature visibly invalid. With a certificate in use, the simple PDF lock is not needed.'),
    h('div', { class: 'formgrid' },
      h('label', {}, 'Certificate file (.p12 / .pfx)'), fileInp,
      h('label', {}, 'Password'), pw),
    msg,
    h('h3', {}, 'Current status'), infoBox,
    h('p', { class: 'small muted' }, 'The certificate and the password stay only in this open browser tab. They are never stored and are not part of the settings file. After reloading the page, choose them again.'));
  pw.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') use(); });
  const dlg = dialog('Certificates', body, [
    h('button', { class: 'primary', onclick: use }, 'Use'),
    h('button', { onclick: () => { signer = null; entries.forEach((e) => { e.result = null; }); showInfo(); render(); toast('Certificate removed'); } }, 'Stop using certificate'),
    h('button', { onclick: () => dlg.close() }, 'Close'),
  ]);
}

function openAnchors() {
  const groups = {};
  for (const [k, d] of Object.entries(ANCHORS)) (groups[d.group] = groups[d.group] || []).push([k, d]);
  const body = h('div', {},
    Object.entries(groups).map(([g, list]) => [h('h3', {}, g), h('table', { class: 'kv' }, list.map(([k, d]) => h('tr', {}, h('th', {}, h('code', {}, `#${k}#`)), h('td', {}, d.label))))]),
    h('h3', {}, 'Options'),
    h('table', { class: 'kv' },
      h('tr', {}, h('th', {}, h('code', {}, '#KEY:FILLED#')), h('td', {}, 'Already filled in the document. The tool only removes the anchor.')),
      h('tr', {}, h('th', {}, h('code', {}, '#KEY:ARR#')), h('td', {}, 'Belongs to the arrival part (forms with two signature fields).')),
      h('tr', {}, h('th', {}, h('code', {}, '#KEY:DEP#')), h('td', {}, 'Belongs to the departure part. Filled later.'))),
    h('h3', {}, 'Also accepted'),
    h('p', { class: 'small' }, Object.entries(ALIASES).map(([a, k]) => `#${a}# → #${k}#`).join(' · ')));
  dialog('Anchor reference', body, [h('button', { onclick: (ev) => ev.target.closest('dialog').close() }, 'Close')]);
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
function setupDrop(zone, input, handler) {
  zone.addEventListener('click', (ev) => { if (ev.target === zone || ev.target.classList.contains('dz-text')) input.click(); });
  input.addEventListener('change', () => { handler([...input.files]); input.value = ''; });
  zone.addEventListener('dragover', (ev) => { ev.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (ev) => { ev.preventDefault(); zone.classList.remove('over'); handler([...ev.dataTransfer.files]); });
}

window.addEventListener('DOMContentLoaded', () => {
  $('#procDate').value = isoLocal(new Date());
  $('#version').textContent = `v${TOOL_VERSION}`;
  $('#profileSel').addEventListener('change', (ev) => { settings.activeProfile = +ev.target.value; saveSettings(); entries.forEach((e) => { e.result = null; }); render(); });
  $('#procDate').addEventListener('change', () => { entries.forEach((e) => { e.result = null; }); renderTable(); });
  $('#btnSettings').addEventListener('click', openSettings);
  $('#btnAnchors').addEventListener('click', openAnchors);
  $('#btnCert').addEventListener('click', openCertificates);
  $('#sigState').addEventListener('click', openCertificates);
  $('#btnProcess').addEventListener('click', processAll);
  $('#btnZip').addEventListener('click', zipReady);
  $('#btnCsv').addEventListener('click', () => download(`results_${today()}.csv`, strToU8(resultsCSV()), 'text/csv'));
  $('#btnAddManual').addEventListener('click', () => { const e = { uid: uidCounter++, record: emptyRecord(), file: null, result: null, checked: false }; entries.push(e); render(); openEdit(e); });
  setupDrop($('#dzCsv'), $('#inCsv'), async (files) => {
    const f = files.find((x) => /\.(csv|txt)$/i.test(x.name));
    if (!f) { toast('Please choose a CSV file'); return; }
    let text = await f.text();
    if (text.includes('�')) { // not UTF-8: try Windows-1252
      text = new TextDecoder('windows-1252').decode(new Uint8Array(await f.arrayBuffer()));
    }
    const p = parseCSV(text);
    csv = { headers: p.headers, rows: p.rows, mapping: guessMapping(p.headers), defaultType: csv.defaultType };
    buildEntriesFromCSV();
    render();
    $('#mapDetails').open = true;
  });
  setupDrop($('#dzPdf'), $('#inPdf'), addPdfFiles);
  window.addEventListener('beforeunload', (ev) => { if (entries.some((e) => e.result && e.result.output)) { ev.preventDefault(); ev.returnValue = ''; } });
  render();
  if (!settings.stampDataUrl || !(settings.profiles[0] || {}).name) setTimeout(openSettings, 300);
});

// for tests
window.__tool = { get entries() { return entries; }, get settings() { return settings; }, set settings(v) { settings = v; render(); } };
