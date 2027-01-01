// Anchor Self-Check for students. Same checks as the Confirmation Tool, with example data.
// Everything runs locally in the browser. Nothing is uploaded.
import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { processDocument, ANCHORS, isoLocal, TOOL_VERSION, selfCheckCode, fileNameOk, SCREENSHOT_EXTS, verifyExamList, fmtDate } from './core.js';
import { ocrAvailable, ocrText, prepareForOcr } from './ocr.js';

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
const OPTIONAL_VALUES = { HOMEID: 'Student ID at your home university', PROGRAMME: 'Study programme', EXPDEPARTURE: 'Expected departure date', ARRIVAL: 'Arrival date' };
// the arrival date is optional in the web form only for a departure
const needsValue = (k) => OPTIONAL_VALUES[k] && (k !== 'ARRIVAL' || type() === 'departure');
// Notes for the team that do not help a student
const STAFF_ONLY = /^(Typo in|Missing # at the end)|already appears in the document|digital signature|Settings:|internal ID|embedded font|Ticked checkbox|already completed|another signature|is not in the text of this PDF|could not add anchors|Limit removed|form field appearance|flatten/i;

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------
const ICON = {
  check: '<path d="m5 12 5 5 9-10"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', dot: '<circle cx="12" cy="12" r="3"/>', alert: '<path d="M12 8v5M12 16.5h.01"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>', image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
};
const icon = (n) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'i'); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = ICON[n]; return s; };
const copyBtn = (text) => {
  const b = h('button', { onclick: () => {
    const done = () => { b.replaceChildren(icon('check'), 'Copied'); setTimeout(() => b.replaceChildren(icon('copy'), 'Copy'), 1800); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => {});
  } }, icon('copy'), 'Copy');
  return b;
};

let current = null; // { name, bytes }
let pdfState = null; // result of the PDF check for the summary
let shotState = null; // result of the screenshot check for the summary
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
const TYPE_TEXT = { arrival: 'Confirmation of Arrival', departure: 'Confirmation of Departure / Stay', both: 'Arrival and departure in one document' };
const shotNeeded = () => type() === 'departure' || (type() === 'both' && !(pdfState && pdfState.phase === 'arrival-done'));

// ---------------------------------------------------------------------------
// "For the web form": everything the student needs, in one place
// ---------------------------------------------------------------------------
function renderSummary() {
  const box = $('#summary');
  const rows = [];
  const row = (st, k, v, a = null, wide = false) => h('div', { class: `row ${st}${wide ? ' wide' : ''}` }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v), h('div', { class: 'a' }, a));
  rows.push(row('ok', 'Request type', TYPE_TEXT[type()]));
  // PDF
  if (!pdfState) rows.push(row('todo', 'Form (PDF)', 'Choose your PDF in step 2'));
  else if (pdfState.busy) rows.push(row('todo', 'Form (PDF)', 'Checking …'));
  else rows.push(row(pdfState.nameOk ? 'ok' : 'bad', 'Form file name', pdfState.nameOk ? pdfState.fileName : `Rename "${pdfState.fileName}" like Familyname_Firstname.pdf`));
  if (pdfState && !pdfState.busy) {
    if (pdfState.code) rows.push(row('ok', 'Self-check code', h('span', { class: 'code', id: 'code' }, pdfState.code), copyBtn(pdfState.code), true));
    else rows.push(row('bad', 'Self-check code', pdfState.nameOk ? 'Correct your form first (see below)' : 'You get it after renaming the file', null, true));
  } else rows.push(row('todo', 'Self-check code', 'Appears when your form is ready', null, true));
  // screenshot
  const need = shotNeeded();
  if (type() !== 'arrival') {
    if (!shotState) rows.push(row(need ? 'todo' : 'ok', 'Exam list', need ? 'Add your screenshot in step 3' : 'Not needed now – only when you request the departure part'));
    else if (shotState.busy) rows.push(row('todo', 'Exam list', 'Reading your screenshot …'));
    else {
      rows.push(row(shotState.nameOk ? 'ok' : 'bad', 'Exam list file name', shotState.nameOk ? shotState.fileName : 'Rename it like Familyname_Firstname_exams.png'));
      rows.push(row(shotState.bad ? 'bad' : shotState.warn ? 'warn' : 'ok', 'Exam list check', shotState.bad ? 'Please correct (see below)' : shotState.warn ? 'Please read the notes below' : 'Looks good'));
      if (shotState.date) rows.push(row(shotState.retake ? 'warn' : 'ok', 'Departure date (last regular exam)', h('span', { class: 'datev' }, fmtDate(shotState.date)), copyBtn(fmtDate(shotState.date)), true));
    }
  }
  if (pdfState && pdfState.needValue && pdfState.needValue.length) rows.push(row('warn', 'Also fill in', pdfState.needValue.map((k) => `"${OPTIONAL_VALUES[k]}"`).join(', ') + ' (your form uses these values)', null, true));
  const ready = pdfState && pdfState.code && (!need || (shotState && !shotState.busy && shotState.nameOk && !shotState.bad));
  box.className = `sum${ready ? ' ready' : ''}`;
  box.replaceChildren(
    h('div', { class: 'top' }, h('h2', {}, 'For the web form'), h('span', { class: `st ${ready ? 'ok' : pdfState && !pdfState.busy && !pdfState.code ? 'bad' : 'todo'}` }, ready ? 'Ready – you can submit' : 'Not ready yet')),
    h('div', { class: 'rows' }, rows));
  // step numbers turn green when done
  $('#n2').className = `n${pdfState && pdfState.code ? ' done' : ''}`;
  $('#n3').className = `n${shotState && !shotState.busy && shotState.nameOk && !shotState.bad ? ' done' : ''}`;
}

function showType() {
  const t = type();
  $('#shotCard').hidden = t === 'arrival';
  $('#shotOpt').textContent = t === 'both' ? '(only for the departure part)' : '(required)';
  $('#shotHead').hidden = t === 'arrival' || !shotState;
  $('#shotResult').hidden = t === 'arrival';
}

async function run() {
  showType();
  if (!current) { renderSummary(); return; }
  const out = $('#result'); const pages = $('#pages');
  $('#pdfHead').hidden = false;
  out.replaceChildren(h('div', { class: 'verdict v-busy' }, h('h3', {}, h('span', { class: 'spin' }), 'Checking …')));
  pages.replaceChildren();
  pdfState = { busy: true }; renderSummary();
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
    pdfState = { fileName: current.name, nameOk: fileNameOk(current.name, ['pdf']), code: null };
    out.replaceChildren(h('div', { class: 'verdict v-bad' }, h('h3', {}, 'This PDF cannot be read'),
      h('p', {}, 'The file may be damaged or protected with a password. Save it again as PDF without a password and try again.'), h('p', { class: 'small muted' }, err.message)));
    renderSummary();
    return;
  }
  const blocks = [];
  const okish = res.status === 'ok' || res.status === 'warning';
  const nameOk = fileNameOk(current.name, ['pdf']);
  const needValue = [...new Set((res.anchors || []).map((a) => a.key).filter(needsValue))];
  pdfState = { fileName: current.name, nameOk, code: okish && nameOk ? selfCheckCode(current.bytes, type()) : null, phase: res.phase, needValue };
  if (okish && !nameOk) {
    blocks.push(h('div', { class: 'verdict v-bad' }, h('h3', {}, 'Rename your file, then check it again'),
      h('p', {}, 'Your anchors look good. But the file name must be like this: ', h('code', {}, 'Familyname_Firstname.pdf'), ' – for example ', h('code', {}, 'Rossi_Giulia.pdf'), '.'),
      h('p', {}, `Your file is called "${current.name}". Rename it, then drop it here again. You get your code after that.`)));
  } else if (okish) {
    blocks.push(h('div', { class: 'verdict v-ok' }, h('h3', {}, 'Your anchors look good'),
      res.phase === 'arrival-done'
        ? h('p', {}, 'We will sign the arrival part first. After your stay, upload exactly the PDF that we send you – we then sign the departure part.')
        : res.phase === 'departure-done'
          ? h('p', {}, 'This is the PDF with our signature for your arrival. Upload exactly this file for the departure part. Do not change it. You do not need a new code: leave the field "Self-check code" in the web form as it is.')
        : h('p', {}, 'You can upload this PDF. The preview below shows how it will look after we fill it in – with example data.'),
      res.phase === 'departure-done' ? null : h('p', { class: 'small' }, 'Your self-check code is in the box "For the web form" above. It belongs to exactly this file and this request type. If you change or save the PDF again, check it here again – you get a new code.')));
  } else if (res.status === 'rejected') {
    blocks.push(h('div', { class: 'verdict v-bad' }, h('h3', {}, 'Not ready yet. Please correct this:'),
      h('ul', { class: 'list' }, res.reasons.map((x) => h('li', {}, rich(x)))),
      h('p', { class: 'small' }, 'Correct your PDF, save it, and drop it here again.')));
  } else {
    const complete = (res.staffErrors || []).some((x) => x.includes('already completed'));
    blocks.push(h('div', { class: 'verdict v-bad' }, h('h3', {}, complete ? 'This PDF is already signed and complete' : 'This PDF cannot be checked'),
      h('p', {}, complete ? 'You do not need to upload it again. For a new request, start with the original form of your home university.' : 'Please write to us and attach the PDF.')));
  }
  if (res.corrected && res.corrected.length) {
    blocks.push(h('div', { class: 'box b-warn' }, h('h4', {}, 'Small mistakes: we understood them, but please correct them'),
      h('ul', { class: 'list' }, res.corrected.map((c) => h('li', {}, h('code', {}, c.typed), ` on page ${c.page}: please write `, h('code', {}, `#${[c.key, ...c.mods].join(':')}#`), c.why === 'closing' ? ' (the # at the end is missing).' : '.')))));
  }
  const notes = (res.warnings || []).filter((w) => !STAFF_ONLY.test(w));
  if (notes.length) blocks.push(h('div', { class: 'box b-warn' }, h('h4', {}, 'Please check'), h('ul', { class: 'list' }, notes.map((x) => h('li', {}, rich(x))))));
  if (needValue.length) {
    blocks.push(h('div', { class: 'box b-info' }, h('h4', {}, 'Fill in these fields in the web form'),
      h('ul', { class: 'list' }, needValue.map((k) => h('li', {}, h('code', {}, `#${k}#`), ` → "${OPTIONAL_VALUES[k]}"`)))));
  }
  if (res.anchors && res.anchors.length) {
    blocks.push(h('details', { class: 'box b-info' }, h('summary', {}, `Anchors found (${res.anchors.length})`),
      h('p', { class: 'small' }, res.anchors.map((a, i) => [i ? ', ' : '', h('code', {}, a.raw), ` p.${a.page}`]))));
  }
  out.replaceChildren(...blocks);
  renderSummary();
  if (res.output) await drawPages(res.output, res.marks || []);
  else if (current) await drawPages(current.bytes, []);
}

async function drawPages(bytes, marks) {
  const pagesBox = $('#pages');
  let doc;
  try { doc = await pdfjsLib.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise; } catch (e) { return; }
  $('#prevHead').hidden = false;
  pagesBox.replaceChildren(h('p', { class: 'legend' }, marks.length ? 'Your form filled in with example data. Yellow boxes show where we write.' : 'Your PDF as uploaded.'));
  const width = Math.min(760, (pagesBox.clientWidth || 800) - 32);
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

const chosen = (box, kind, f, onRemove) => box.replaceChildren(icon(kind), h('span', {}, h('span', { class: 'nm' }, f.name), ' ', h('span', { class: 'sz' }, `${Math.max(1, Math.round(f.size / 1024))} KB`)), h('button', { class: 'link', onclick: (ev) => { ev.stopPropagation(); onRemove(); } }, 'Remove'));

async function takeFile(f) {
  if (!f) return;
  $('#pdfHead').hidden = false;
  if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') {
    $('#result').replaceChildren(h('div', { class: 'verdict v-bad' }, h('h3', {}, 'Please choose a PDF'), h('p', {}, 'Word files do not work. Type the anchors in Word and save the document as PDF.')));
    return;
  }
  current = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
  chosen($('#fileInfo'), 'file', f, () => { current = null; pdfState = null; $('#fileInfo').replaceChildren(); $('#result').replaceChildren(); $('#pages').replaceChildren(); $('#pdfHead').hidden = true; $('#prevHead').hidden = true; renderSummary(); });
  run();
}

// ---------------------------------------------------------------------------
// Exam list screenshot
// ---------------------------------------------------------------------------
let shot = null; // { name, bytes, type }
async function shotText(f) {
  if (f.type !== 'pdf') return ocrText(new Blob([f.bytes]));
  const d = await pdfjsLib.getDocument({ data: f.bytes.slice(0), isEvalSupported: false }).promise;
  const pg = await d.getPage(1); const vp = pg.getViewport({ scale: 2.2 });
  const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
  await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; d.destroy();
  return ocrText(cv);
}
let shotRun = 0;
async function runShot() {
  if (!shot) return;
  const run = ++shotRun; const mine = shot; // only the newest run may show its result
  const box = $('#shotResult');
  $('#shotHead').hidden = false;
  shotState = { busy: true }; renderSummary();
  box.replaceChildren(h('div', { class: 'verdict v-busy' }, h('h3', {}, h('span', { class: 'spin' }), 'Reading your screenshot …'), h('p', { class: 'small' }, 'This takes a few seconds. Your screenshot stays on your computer.')));
  const family = $('#famName').value.trim();
  const items = [];
  const nameOk = fileNameOk(mine.name, SCREENSHOT_EXTS) && !(current && current.name.toLowerCase() === mine.name.toLowerCase());
  items.push(nameOk ? ['ok', `File name "${mine.name}" is fine.`]
    : ['bad', `Rename the file like this: Familyname_Firstname_exams.png (for example Rossi_Giulia_exams.png). It must not have the same name as your form.`]);
  let r = null;
  try {
    if (!ocrAvailable()) throw new Error('This page has no text recognition.');
    const text = await shotText(mine);
    if (run !== shotRun) return;
    r = verifyExamList(text, { lastName: family, lastActivity: 'exam', departure: '' }, isoLocal(new Date()));
  } catch (err) {
    if (run !== shotRun) return;
    shotState = { nameOk, bad: true, fileName: mine.name };
    box.replaceChildren(h('div', { class: 'verdict v-bad' }, h('h3', {}, 'This file cannot be read'), h('p', { class: 'small' }, err.message)));
    renderSummary();
    return;
  }
  if (!r.dates.length) items.push(['bad', 'No exam dates found. Take a screenshot of the whole browser window at normal zoom. Do not crop it, and do not take a photo of the screen.']);
  else items.push(['ok', `Readable: ${r.dates.length} exam date(s) found.`]);
  if (!family) items.push(['warn', 'Enter your family name above to check that it is visible on the screenshot.']);
  else if (r.nameFound) items.push(['ok', `Your name "${family}" is visible.`]);
  else items.push(['bad', `Your name "${family}" was not found on the screenshot. It must be visible and easy to read at the top right of TUMonline.`]);
  if (r.retakes.length) {
    items.push(['warn', `Possible retake: ${[...new Set(r.retakes.map((x) => (x.date ? fmtDate(x.date) : 'date not readable')))].join(', ')}. A retake does not count as your last academic activity. Requests with a retake are checked by hand and take longer.`]);
  }
  if (r.later.length) items.push(['warn', `There is a date in the future: ${r.later.map(fmtDate).join(', ')}. If this is an exam that you will take, please submit your request after it. We confirm your departure only after your last exam.`]);
  const bad = items.some((x) => x[0] === 'bad');
  const warn = items.some((x) => x[0] === 'warn');
  shotState = { nameOk, bad, warn, fileName: mine.name, date: r.lastRegular || null, retake: r.retakes.length > 0 };
  const blocks = [h('div', { class: `verdict ${bad ? 'v-bad' : warn ? 'v-warn' : 'v-ok'}` },
    h('h3', {}, bad ? 'Please correct your screenshot' : warn ? 'Almost. Please read this:' : 'Your screenshot looks good'),
    h('ul', { class: 'checks' }, items.map(([c, t]) => h('li', { class: c }, t))))];
  if (r.lastRegular) {
    blocks.push(h('div', { class: 'box b-info' }, h('h4', {}, 'Your departure date'),
      h('p', {}, 'Your last regular exam on this list: ', h('strong', {}, fmtDate(r.lastRegular)), '.'),
      h('p', { class: 'small' }, 'If your last academic activity was this exam, enter exactly this date as your departure date in the web form. A thesis or seminar paper submitted later? Enter its date – but not later than 31 March (winter semester) or 30 September (summer semester / academic year).'),
      h('p', { class: 'small muted' }, 'This date was read automatically. Compare it with your exam list. If it is wrong, enter the correct date – we check it.')));
  }
  box.replaceChildren(...blocks);
  renderSummary();
}
async function takeShot(f) {
  if (!f) return;
  const ext = (f.name.split('.').pop() || '').toLowerCase();
  $('#shotHead').hidden = false;
  if (!SCREENSHOT_EXTS.includes(ext)) {
    $('#shotResult').replaceChildren(h('div', { class: 'verdict v-bad' }, h('h3', {}, 'Please choose a PNG or JPG file'), h('p', {}, 'Take a screenshot of TUMonline and save it as PNG or JPG.')));
    return;
  }
  shot = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), type: ext === 'pdf' ? 'pdf' : 'image' };
  chosen($('#shotInfo'), 'image', f, () => { shot = null; shotState = null; shotRun++; $('#shotInfo').replaceChildren(); $('#shotResult').replaceChildren(); $('#shotHead').hidden = true; renderSummary(); });
  runShot();
}

function setupDrop(zone, input, take) {
  zone.addEventListener('click', (e) => { if (e.target.tagName !== 'INPUT') input.click(); });
  input.addEventListener('change', (e) => { take(e.target.files[0]); e.target.value = ''; });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); zone.classList.remove('over'); take(e.dataTransfer.files[0]); });
}

const STAMP = exampleStamp();
buildAnchorList();
setupDrop($('#dz'), $('#inPdf'), takeFile);
setupDrop($('#dz2'), $('#inShot'), takeShot);
// a file dropped anywhere else: PDF -> form, image -> exam list
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer && e.dataTransfer.files[0]; if (!f) return;
  if (/\.(png|jpe?g|gif)$/i.test(f.name)) { if (type() === 'arrival') { document.querySelector('input[name=rt][value=departure]').checked = true; run(); } takeShot(f); } else takeFile(f);
});
document.querySelectorAll('input[name=rt]').forEach((r) => r.addEventListener('change', run));
$('#famName').addEventListener('change', runShot);
showType();
renderSummary();
window.__ocr = { prepareForOcr, ocrText };
window.__check = { run, takeFile, takeShot, get result() { return $('#result').innerText; }, get shotResult() { return $('#shotResult').innerText; } };
