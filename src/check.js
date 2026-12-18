// Anchor Self-Check for students. Same checks as the Confirmation Tool, with example data.
// Everything runs locally in the browser. Nothing is uploaded.
import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { processDocument, ANCHORS, isoLocal, TOOL_VERSION, selfCheckCode } from './core.js';

const b64ToBytes = (b64) => { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([b64ToBytes(window.__PDFJS_WORKER_B64)], { type: 'text/javascript' }));
const FONT_BYTES = b64ToBytes(window.__FONT_B64);
const mctx = document.createElement('canvas').getContext('2d');
mctx.font = '100px Arial, Helvetica, "Liberation Sans", sans-serif';
const measure = (s) => mctx.measureText(s).width;

const $ = (s) => document.querySelector(s);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
// text with `code` parts -> nodes
const rich = (t) => String(t).split(/(#[A-Za-z]{1,20}(?::[A-Za-z]+)*#?)/g).map((p, i) => (i % 2 ? h('code', {}, p) : p));

// ---------------------------------------------------------------------------
// Example data (clearly not real)
// ---------------------------------------------------------------------------
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return isoLocal(x); };
function exampleRecord(type) {
  const now = new Date();
  const r = {
    firstName: 'Anna', lastName: 'Example', studentId: '01234567', homeId: 'H-123456', email: 'anna.example@example.edu',
    homeUni: 'Example University', country: 'Exampleland', programme: 'Informatics', semester: 'Winter semester', acadYear: '2026/27',
    requestType: type, screenshot: 'exam-list.png',
  };
  if (type === 'arrival') { r.arrival = addDays(now, -14); r.expDeparture = addDays(now, 120); }
  if (type === 'departure') { r.arrival = addDays(now, -150); r.departure = addDays(now, -1); }
  if (type === 'both') { r.arrival = addDays(now, -14); r.departure = ''; }
  return r;
}
function exampleStamp() {
  const c = document.createElement('canvas'); c.width = 520; c.height = 300;
  const g = c.getContext('2d');
  g.strokeStyle = 'rgba(30,60,160,.85)'; g.fillStyle = 'rgba(30,60,160,.85)';
  g.lineWidth = 8; g.beginPath(); g.arc(150, 150, 138, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 3; g.beginPath(); g.arc(150, 150, 110, 0, Math.PI * 2); g.stroke();
  g.textAlign = 'center'; g.font = 'bold 34px Arial'; g.fillText('EXAMPLE', 150, 145); g.font = '22px Arial'; g.fillText('STAMP', 150, 178);
  g.strokeStyle = 'rgba(10,10,60,1)'; g.lineWidth = 5; g.beginPath();
  for (let t = 0; t < 105; t++) { const x = 230 + t * 2.6; const y = 190 - 45 * Math.sin(t / 9) * Math.exp(-t / 160) - t * 0.25; if (t) g.lineTo(x, y); else g.moveTo(x, y); }
  g.stroke();
  return c.toDataURL('image/png');
}
const SETTINGS = {
  hostUni: 'Host University', erasmus: 'D EXAMPLE01', faculty: 'School of Examples', address: 'Example Street 1, 12345 Example City',
  contact: 'office@example.edu', phone: '+49 00 0000000', place: 'Example City', lock: false, ownerPassword: '',
  profiles: [{ name: 'Signing Person', position: 'Exchange Coordinator', pp: false }], activeProfile: 0, stampWidthMm: 40,
};

// Anchors whose value comes from an optional field of the web form
const OPTIONAL_VALUES = { HOMEID: 'Student ID at your home university', PROGRAMME: 'Study programme', EXPDEPARTURE: 'Expected departure date' };
// Notes for the team that do not help a student
const STAFF_ONLY = /^(Typo in|Missing # at the end)|already appears in the document|digital signature|Settings:|internal ID|embedded font|Ticked checkbox|already completed|could not add anchors|Limit removed|form field appearance|flatten/i;

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------
let current = null; // { name, bytes }
$('#version').textContent = TOOL_VERSION;

function buildAnchorList() {
  const groups = {};
  for (const [k, d] of Object.entries(ANCHORS)) (groups[d.group] = groups[d.group] || []).push([k, d]);
  const box = $('#anchorList');
  for (const [g, list] of Object.entries(groups)) {
    box.append(h('h3', { class: 'small', style: 'margin:12px 0 2px' }, g),
      h('table', { class: 'kv' }, list.map(([k, d]) => h('tr', {}, h('th', {}, h('code', {}, `#${k}#`)), h('td', {}, d.label)))));
  }
  box.append(h('p', { class: 'small muted' }, 'Options: add :FILLED if the field is already filled in (e.g. #HOMEUNI:FILLED#), and :ARR / :DEP for forms with an arrival part and a departure part (e.g. #STAMP:ARR#).'));
}

const type = () => document.querySelector('input[name=rt]:checked').value;

async function run() {
  if (!current) return;
  const out = $('#result'); const pages = $('#pages');
  out.replaceChildren(h('div', { class: 'verdict v-busy' }, h('h2', {}, 'Checking …')));
  pages.replaceChildren();
  let res;
  const env = { pdfjsLib, fontkit, fontBytes: FONT_BYTES, measure, today: isoLocal(new Date()) };
  const settings = { ...SETTINGS, stampDataUrl: STAMP };
  try {
    const rec = exampleRecord(type());
    res = await processDocument(current.bytes.slice(0), rec, settings, env);
    // the PDF with our signed arrival part: check the departure part (needs a departure date)
    if (rec.requestType === 'both' && res.reasons.some((x) => x.includes('enter your departure date'))) {
      res = await processDocument(current.bytes.slice(0), { ...rec, departure: addDays(new Date(), -1) }, settings, env);
    }
  } catch (err) {
    out.replaceChildren(h('div', { class: 'verdict v-bad' }, h('h2', {}, 'We cannot read this PDF'),
      h('p', {}, 'The file may be damaged or protected with a password. Save it again as PDF without a password and try again.'), h('p', { class: 'small muted' }, err.message)));
    return;
  }
  const blocks = [];
  const okish = res.status === 'ok' || res.status === 'warning';
  if (okish) {
    const code = selfCheckCode(current.bytes, type());
    const copyBtn = h('button', { class: 'copy', onclick: () => { navigator.clipboard?.writeText(code).then(() => { copyBtn.textContent = 'Copied'; }, () => {}); } }, 'Copy');
    blocks.push(h('div', { class: 'verdict v-ok' }, h('h2', {}, '✓ Your anchors look good'),
      res.phase === 'arrival-done'
        ? h('p', {}, 'We will sign the arrival part first. After your stay, upload exactly the PDF that we send you – we then sign the departure part.')
        : h('p', {}, 'You can upload this PDF. Below you see how it will look after we fill it in – with example data.'),
      h('div', { class: 'codebox' },
        h('div', {}, h('div', { class: 'small' }, 'Your self-check code'), h('div', { class: 'code', id: 'code' }, code)), copyBtn),
      h('p', { class: 'small' }, 'Enter this code in the web form, field "Self-check code". It belongs to exactly this file and this request type. If you change or save the PDF again, check it here again – you get a new code.')));
  } else if (res.status === 'rejected') {
    blocks.push(h('div', { class: 'verdict v-bad' }, h('h2', {}, '✗ Not ready yet – please correct this'),
      h('ul', { class: 'list' }, res.reasons.map((x) => h('li', {}, rich(x)))),
      h('p', { class: 'small' }, 'Correct your PDF, save it, and check it here again.')));
  } else {
    blocks.push(h('div', { class: 'verdict v-bad' }, h('h2', {}, 'This PDF cannot be checked'), h('p', {}, 'Please write to us and attach the PDF.')));
  }
  if (res.corrected && res.corrected.length) {
    blocks.push(h('div', { class: 'box b-warn' }, h('h3', {}, 'Small mistakes – we understood them, but please correct them'),
      h('ul', { class: 'list' }, res.corrected.map((c) => h('li', {}, h('code', {}, c.typed), ` on page ${c.page}: please write `, h('code', {}, `#${[c.key, ...c.mods].join(':')}#`), c.why === 'closing' ? ' (the # at the end is missing).' : '.')))));
  }
  const notes = (res.warnings || []).filter((w) => !STAFF_ONLY.test(w));
  if (notes.length) blocks.push(h('div', { class: 'box b-warn' }, h('h3', {}, 'Please check'), h('ul', { class: 'list' }, notes.map((x) => h('li', {}, rich(x))))));
  const needValue = [...new Set((res.anchors || []).map((a) => a.key).filter((k) => OPTIONAL_VALUES[k]))];
  if (needValue.length) {
    blocks.push(h('div', { class: 'box b-info' }, h('h3', {}, 'Fill in these fields in the web form'),
      h('ul', { class: 'list' }, needValue.map((k) => h('li', {}, h('code', {}, `#${k}#`), ` → "${OPTIONAL_VALUES[k]}"`)))));
  }
  if (res.anchors && res.anchors.length) {
    blocks.push(h('details', { class: 'box b-info' }, h('summary', {}, `Anchors found (${res.anchors.length})`),
      h('p', { class: 'small' }, res.anchors.map((a, i) => [i ? ', ' : '', h('code', {}, a.raw), ` p.${a.page}`]))));
  }
  out.replaceChildren(...blocks);
  if (res.output) await drawPages(res.output, res.marks || []);
  else if (current) await drawPages(current.bytes, []);
}

async function drawPages(bytes, marks) {
  const pagesBox = $('#pages');
  let doc;
  try { doc = await pdfjsLib.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise; } catch (e) { return; }
  pagesBox.replaceChildren(h('p', { class: 'legend' }, marks.length ? 'Preview with example data. Yellow boxes show where we write.' : 'Your PDF as uploaded.'));
  const width = Math.min(760, pagesBox.clientWidth || 760);
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
    const dpr = window.devicePixelRatio || 1;
    const cv = h('canvas', { width: Math.floor(vp.width * dpr), height: Math.floor(vp.height * dpr) });
    cv.style.width = `${vp.width}px`; cv.style.height = `${vp.height}px`;
    const wrap = h('div', { class: 'pagewrap', style: `width:${vp.width}px;height:${vp.height}px` }, cv);
    pagesBox.append(wrap);
    await page.render({ canvasContext: cv.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null, annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS }).promise;
    for (const m of marks.filter((mm) => mm.page === p - 1)) {
      const [x1, y1, x2, y2] = vp.convertToViewportRectangle([m.x - 1, m.y - 1, m.x + m.w + 1, m.y + m.h + 1]);
      wrap.append(h('div', { class: 'mark', style: `left:${Math.min(x1, x2)}px;top:${Math.min(y1, y2)}px;width:${Math.abs(x2 - x1)}px;height:${Math.abs(y2 - y1)}px` }));
    }
  }
  doc.destroy();
}

async function takeFile(f) {
  if (!f) return;
  if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') {
    $('#result').replaceChildren(h('div', { class: 'verdict v-bad' }, h('h2', {}, 'Please choose a PDF'), h('p', {}, 'Word files do not work. Type the anchors in Word and save the document as PDF.')));
    return;
  }
  current = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
  $('#fileInfo').textContent = `${f.name} (${Math.round(f.size / 1024)} KB)`;
  run();
}

const STAMP = exampleStamp();
buildAnchorList();
const dz = $('#dz');
dz.addEventListener('click', () => $('#inPdf').click());
$('#inPdf').addEventListener('change', (e) => takeFile(e.target.files[0]));
dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
dz.addEventListener('dragleave', () => dz.classList.remove('over'));
dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('over'); takeFile(e.dataTransfer.files[0]); });
document.querySelectorAll('input[name=rt]').forEach((r) => r.addEventListener('change', run));
window.__check = { run, takeFile, get result() { return $('#result').innerText; } };
