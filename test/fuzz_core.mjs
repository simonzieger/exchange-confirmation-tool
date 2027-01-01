// Random tests of the core: invented students, random forms (page text, form fields, text boxes, rotated pages,
// offsets), random mistakes. The expected result comes from separate rules written here, not from core.js.
// Usage: node test/fuzz_core.mjs [number of documents] [seed]
import fs from 'fs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { PDFDocument, StandardFonts, PDFName, PDFString, PDFHexString, PDFNumber, degrees, rgb } from '@cantoo/pdf-lib';
import { processDocument, selfCheckCode, readCertificate, checkSignatureIntegrity } from '../src/core.js';

const N = +(process.argv[2] || 300); let seed = +(process.argv[3] || 1);
const START = seed;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return ((seed >>> 8) % 1000003) / 1000003; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1)); const pick = (a) => a[int(0, a.length - 1)]; const chance = (p) => rnd() < p;
const fontBytes = fs.readFileSync('fonts/LiberationSans-Regular.ttf'); const mf = fontkit.create(fontBytes);
const stampDataUrl = 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64');
const p12 = fs.existsSync('test/cert/test.p12') ? new Uint8Array(fs.readFileSync('test/cert/test.p12')) : null;
const signer = p12 ? { p12, passphrase: 'test123', info: readCertificate(p12, 'test123') } : null;

const FIRST = ['Giulia', 'Łukasz', 'Jörg', 'Ana María', 'Nguyễn Văn', 'O’Connor', "D'Arcy", 'Jean-Pierre', 'Σοφία', 'Иван', 'Zoë', 'Çağla', 'Þór', 'Mei', 'X', 'Maximilian Alexander Theodor'];
const LAST = ['Rossi', 'Żółkiewski-Ğür', 'Müller', 'García López', 'Trần', 'van der Berg', 'Ødegård', 'Li', 'Papadopoulou', 'Иванов', 'Strauß', 'Yıldız', 'de la Cruz Hernández-Villanueva y Santos', 'Novák', 'Ng', 'Arrival'];
const UNI = ['Politecnico di Milano', 'Politechnika Warszawska (Warsaw University of Technology)', 'KTH', 'Universidad Politécnica de Madrid – Escuela Técnica Superior de Ingenieros Informáticos', '東京大学 / University of Tokyo'];
const pad = (n) => String(n).padStart(2, '0');
const add = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const de = (iso) => iso.split('-').reverse().join('.');

/** One random form. Returns { bytes, anchors: [[text, page]] } */
async function form(anchors, style) {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  const rot = style.rot; const off = style.off; const nPages = style.pages;
  const perPage = Math.ceil(anchors.length / nPages); const fm = d.getForm();
  for (let pi = 0; pi < nPages; pi++) {
    const media = style.media; const [W, H] = media;
    const p = d.addPage(media); if (off[0] || off[1]) p.setMediaBox(off[0], off[1], W, H);
    if (rot) p.setRotation(degrees(rot));
    const vH = rot === 90 || rot === 270 ? W : H;
    const map = (vx, vy) => (rot === 90 ? [W - vy, vx, 90] : rot === 180 ? [W - vx, H - vy, 180] : rot === 270 ? [vy, H - vx, 270] : [vx, vy, 0]);
    const text = (t, vx, vy, size = 10) => { const [x, y, a] = map(vx, vy); p.drawText(t, { x: x + off[0], y: y + off[1], size, font: f, rotate: degrees(a) }); };
    const rectOf = (vx, vy, w, h) => { const a = map(vx, vy); const b = map(vx + w, vy + h); return [Math.min(a[0], b[0]) + off[0], Math.min(a[1], b[1]) + off[1], Math.max(a[0], b[0]) + off[0], Math.max(a[1], b[1]) + off[1]]; };
    text('Confirmation of something', 50, vH - 40, 14);
    anchors.slice(pi * perPage, (pi + 1) * perPage).forEach((t, i) => {
      const y = vH - 75 - i * style.gap; const vx = 210; let kind = style.mix ? pick(['text', 'field', 'annot']) : style.kind;
      if (/[^\x20-\x7e]/.test(t)) kind = 'annot'; // the standard fonts have no full-width characters
      text(`Label ${pi}.${i}`, 50, y);
      if (kind === 'text') text(t, vx, y, style.size);
      else if (kind === 'field') {
        const tf = fm.createTextField(`f${pi}_${i}`); tf.setText(t);
        const r = rectOf(vx, y - 4, 260, 18);
        tf.addToPage(p, { x: r[0], y: r[1], width: r[2] - r[0], height: r[3] - r[1], font: f, rotate: degrees(rot) });
        // pdf-lib turns the box around its corner: set the rectangle that we want
        tf.acroField.getWidgets()[0].setRectangle({ x: r[0], y: r[1], width: r[2] - r[0], height: r[3] - r[1] });
      } else {
        const r = rectOf(vx, y - 3, Math.max(60, f.widthOfTextAtSize(t.replace(/[^\x20-\x7e]/g, 'W'), 11) + 6), 15);
        const dict = d.context.obj({ Type: 'Annot', Subtype: 'FreeText', Rect: r, Contents: /[^\x20-\x7e]/.test(t) || chance(0.5) ? PDFHexString.fromText(t) : PDFString.of(t), DA: PDFString.of('0 0 0 rg /Helv 11 Tf'), F: 4 });
        let an = p.node.Annots(); if (!an) { an = d.context.obj([]); p.node.set(PDFName.of('Annots'), an); } an.push(d.context.register(dict));
      }
    });
  }
  return new Uint8Array(await d.save({ useObjectStreams: chance(0.5) }));
}
/** All upright text of a PDF, and how much of it stands sideways. */
async function read(bytes, password) {
  const doc = await pdfjsLib.getDocument({ data: bytes.slice(0), password, isEvalSupported: false, useSystemFonts: false, disableFontFace: true }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const pg = await doc.getPage(i); const vp = pg.getViewport({ scale: 1 }); const tc = await pg.getTextContent(); const an = await pg.getAnnotations();
    const items = tc.items.filter((x) => x.str.trim()).map((x) => { const t = pdfjsLib.Util.transform(vp.transform, x.transform); return { s: x.str, x: t[4], y: t[5], up: Math.abs(t[1]) < 0.01 && t[0] > 0, h: Math.hypot(t[2], t[3]), w: x.width }; });
    pages.push({ items, W: vp.width, H: vp.height, annots: an.filter((x) => x.subtype !== 'Link' && x.fieldType !== 'Sig').length, rot: pg.rotate });
  }
  await doc.destroy(); return pages;
}

const stat = {}; const bad = [];
for (let n = 0; n < N; n++) {
  const mySeed = seed;
  const type = pick(['arrival', 'departure', 'both']); const split = type === 'both' ? chance(0.7) : chance(0.06);
  const y = int(2025, 2027); const sem = pick(['Winter semester', 'Summer semester', 'Academic year']);
  const start = sem[0] === 'S' ? `${y + 1}-04-01` : `${y}-10-01`; const end = sem[0] === 'W' ? `${y + 1}-03-31` : `${y + 1}-09-30`;
  const near = (iso) => add(iso, pick([0, 0, 0, 1, -1, int(-40, 40)]));
  const arrival = chance(0.04) ? '' : chance(0.75) ? add(start, int(0, 30)) : near(start);
  const departure = type === 'arrival' ? (chance(0.1) ? add(start, int(-100, 200)) : '') : type === 'both' && chance(0.4) ? '' : chance(0.05) ? '' : chance(0.75) ? add(end, -int(0, 50)) : near(end);
  const today = chance(0.8) ? add(departure || arrival || start, int(0, 30)) : add(start, int(-20, 200));
  const rec = { firstName: pick(FIRST), lastName: pick(LAST), studentId: '0371' + int(1000, 9999), homeId: chance(0.8) ? 'S-' + int(1, 99999) : '', email: 'x@example.edu', homeUni: pick(UNI), country: 'Italy', programme: chance(0.7) ? 'Informatics' : '', semester: sem, acadYear: `${y}/${pad((y + 1) % 100)}`,
    requestType: type, arrival, departure, expDeparture: chance(0.7) ? add(end, -20) : '', fileName: chance(0.95) ? 'Rossi_Giulia.pdf' : 'scan.pdf', screenshot: type === 'arrival' ? '' : chance(0.93) ? 'Rossi_Giulia_exams.png' : '' };
  if (chance(0.3)) { rec.firstName = rec.firstName.normalize('NFD'); rec.lastName = rec.lastName.normalize('NFD'); }
  // --- anchors
  const tag = (k, t) => (split ? `#${k}:${t}#` : `#${k}#`);
  let list = []; const need = {};
  const name = pick(['#FULLNAME#', '#FIRSTNAME# #LASTNAME#', '#LASTNAME#, #FIRSTNAME#', '#Fullname#', '＃FULLNAME＃', '#FULL NAME#']); list.push(name);
  for (const k of ['STUDENTID', 'HOMEID', 'HOMEUNI', 'COUNTRY', 'PROGRAMME', 'SEMESTER', 'HOSTUNI', 'ERASMUS', 'FACULTY', 'PLACE', 'SIGNER']) if (chance(0.3)) { list.push(`#${k}${chance(0.1) ? ':FILLED' : ''}#`); }
  const wantsArr = type !== 'departure' || split || chance(0.4); const wantsDep = type !== 'arrival' || split;
  if (wantsArr) list.push('#ARRIVAL#');
  if (type === 'arrival' && chance(0.3)) list.push('#EXPDEPARTURE#');
  list.push(split && chance(0.3) ? '#PLACE#, #DATE:ARR#' : tag('DATE', 'ARR')); list.push(tag('STAMP', 'ARR'));
  if (wantsDep) list.push('#DEPARTURE#');
  if (split) { list.push('#DATE:DEP#'); list.push('#STAMP:DEP#'); }
  if (chance(0.15)) list.push(split ? pick(['#X:ARR#', '#X:DEP#']) : '#X#');
  // --- mistakes
  let broken = '';
  if (chance(0.1)) { const i = int(0, list.length - 1); broken = list[i]; list.splice(i, 1); }
  let typo = '';
  if (chance(0.08)) { const i = list.findIndex((t) => /^#(STUDENTID|HOMEUNI|ARRIVAL|DEPARTURE|COUNTRY)#$/.test(t)); if (i >= 0) { typo = list[i]; list[i] = pick([typo.slice(0, 3) + typo.slice(4), typo.slice(0, -1)]); } }
  let unknown = ''; if (chance(0.04)) { unknown = pick(['#BIRTHDATE#', '#GENDER#', '#DATE:FOO#']); list.push(unknown); }
  const style = { rot: chance(0.35) ? pick([90, 180, 270]) : 0, off: chance(0.1) ? [int(-50, 100), int(-50, 200)] : [0, 0], pages: chance(0.25) ? 2 : 1, kind: pick(['text', 'field', 'annot']), mix: chance(0.3), media: pick([[595, 842], [612, 792], [842, 595]]), size: pick([8, 10, 11, 14]), gap: 24 };
  if (style.media[0] > 800 || style.rot === 90 || style.rot === 270) style.gap = 24;
  const rowsPerPage = Math.floor((Math.min(...style.media) - 90) / style.gap); style.pages = Math.max(style.pages, Math.ceil(list.length / rowsPerPage));
  let bytes;
  try { bytes = await form(list, style); } catch (e) { bad.push([mySeed, 'the test form could not be made: ' + e.message]); continue; }
  const settings = { hostUni: 'Example Host University', erasmus: 'D EXAMPLE01', faculty: 'Faculty of Informatics', address: 'Street 1', contact: 'a@example.edu', phone: '1', place: 'Example City', profiles: [{ name: 'Signing Person', position: 'Coordinator', pp: chance(0.3) }], activeProfile: 0,
    ownerPassword: 'pw', lock: chance(0.8), stampDataUrl, stampWidthMm: 40, winterStart: '10-01', summerStart: '04-01', requireExamProof: true, requireSelfCheckCode: true, requireFileNames: true };
  const codeOk = chance(0.93); rec.selfCheckCode = codeOk ? selfCheckCode(bytes, type) : 'SC-0000-0000';
  const env = { pdfjsLib, fontkit, fontBytes, measure: (s) => mf.layout(s).advanceWidth, today, signer: signer && chance(0.12) ? signer : null, fileName: rec.fileName };
  // --- expected result (own rules)
  const all = list.join(' ').normalize('NFKC').replace('FULL NAME', 'FULLNAME').toUpperCase(); const has = (k) => new RegExp(`#${k}(:[A-Z]+)*#`).test(all) || (typo && typo === `#${k}#`);
  const dep = type === 'arrival' ? '' : rec.departure; const why = [];
  if (!has('FULLNAME') && !(has('FIRSTNAME') && has('LASTNAME'))) why.push('name');
  if (!has('DATE')) why.push('date'); if (!has('STAMP')) why.push('stamp');
  const sA = all.includes('#STAMP:ARR#'); const sD = all.includes('#STAMP:DEP#'); const isSplit = sA && sD;
  if (sA !== sD) why.push('one stamp of two');
  const both = type === 'both' || (type === 'arrival' && isSplit);
  if ((type === 'arrival' || both) && !has('ARRIVAL')) why.push('no #ARRIVAL#'); if ((type === 'departure' || both) && !has('DEPARTURE')) why.push('no #DEPARTURE#');
  if (type === 'arrival' && !isSplit && has('DEPARTURE')) why.push('#DEPARTURE# on an arrival');
  const depReady = dep && dep <= today; const phase1 = both && !depReady && isSplit; if (both && !depReady && !isSplit) why.push('one signature, stay not over');
  if (unknown) why.push('unknown anchor');
  const open = (k) => new RegExp(`#${k}(:ARR|:DEP)?#`).test(all) || typo === `#${k}#`;
  if (open('ARRIVAL')) { if (!arrival) why.push('arrival empty'); else { if (arrival > today) why.push('arrival in the future'); if (arrival < start) why.push('before the semester'); if (arrival > end) why.push('arrival after the semester'); } }
  const writesDep = open('DEPARTURE') && !phase1;
  if (writesDep) { if (!dep) why.push('departure empty'); else { if (dep > today) why.push('departure in the future'); if (dep > end) why.push('after the semester'); } }
  if (arrival && dep && dep < arrival) why.push('departure before arrival');
  for (const [k, v] of [['HOMEID', rec.homeId], ['PROGRAMME', rec.programme], ['EXPDEPARTURE', rec.expDeparture]]) if (open(k) && !v) why.push(`${k} empty`);
  if ((writesDep || type === 'departure') && !rec.screenshot) why.push('exam list'); if (rec.fileName === 'scan.pdf') why.push('file name'); if (!codeOk) why.push('code');
  // --- run
  let r; try { r = await processDocument(bytes, rec, settings, env); } catch (e) { bad.push([mySeed, 'CRASH ' + e.stack.split('\n').slice(0, 3).join(' '), JSON.stringify(list)]); continue; }
  const good = r.status === 'ok' || r.status === 'warning'; const want = why.length ? 'rejected' : 'good';
  stat[`${want}/${r.status}`] = (stat[`${want}/${r.status}`] || 0) + 1;
  const note = (m) => { bad.push([mySeed, m, `${type} ${split ? 'split' : ''} rot${style.rot} ${style.mix ? 'mix' : style.kind} today ${today} ${sem} ${rec.acadYear} ${arrival}..${dep}`, list.join(' '), (r.reasons || []).join(' | ').slice(0, 300)]); fs.writeFileSync(`test/out/fuzz_${mySeed}.pdf`, bytes); if (r.output) fs.writeFileSync(`test/out/fuzz_${mySeed}_out.pdf`, r.output); };
  if ((want === 'good') !== good) { note(`expected ${want} (${why.join(', ')}), got ${r.status}: ${(r.staffErrors || []).join(' | ')}`); continue; }
  if (!good) continue;
  if (phase1 !== (r.phase === 'arrival-done')) { note(`phase ${r.phase}, expected phase 1: ${phase1}`); continue; }
  const checkOut = async (out, values, label) => {
    const pages = await read(out, ''); const all2 = pages.flatMap((p) => p.items); const txt = all2.map((x) => x.s).join(' ');
    if (pages.some((p) => p.rot)) note(`${label}: a page is still rotated`);
    if (all2.some((x) => !x.up)) note(`${label}: text stands sideways: ${all2.find((x) => !x.up).s}`);
    for (const v of values) if (!txt.normalize('NFC').replace(/\s+/g, ' ').includes(v.normalize('NFC').replace(/\s+/g, ' '))) note(`${label}: "${v}" is not on the form`);
    if (out === r.output && all2.some((x) => x.h < 4.5 && x.s.trim().length > 2)) note(`${label}: text is too small to read: ${all2.find((x) => x.h < 4.5).s}`);
    if (pages.some((p) => p.annots)) note(`${label}: form fields or text boxes are left`);
    for (const m of r.marks) { const p = pages[m.page]; if (m.x < -1 || m.y < -1 || m.x > p.W + 1 || m.y > p.H + 1) { if (!style.off.some(Boolean)) note(`${label}: ${m.label} is outside of the page`); } }
  };
  const val = []; const cleanName = `${rec.firstName} ${rec.lastName}`.trim();
  if (open('FULLNAME') && !/[^\u0000-\u024f\u0370-\u04ff\u1e00-\u1eff\u2000-\u206f]/.test(cleanName)) val.push(cleanName);
  if (open('ARRIVAL')) val.push(de(arrival)); const dated = isSplit && phase1 ? all.includes('#DATE:ARR#') : true; if (dated) val.push(de(today)); if (writesDep) val.push(de(dep)); if (open('STUDENTID')) val.push(rec.studentId);
  await checkOut(r.output, val, 'result');
  if (phase1 && rec.requestType === 'both' && chance(0.6)) {
    // second part after the stay: the student uploads our PDF again and leaves the old code
    const dep2 = add(end, -int(0, 10)); const t2 = add(dep2, int(0, 20)); if (dep2 < arrival) continue;
    const env2 = { ...env, today: t2 }; r = await processDocument(r.output, { ...rec, departure: dep2, status: 'depsubmitted', screenshot: 'Rossi_Giulia_exams.png', fileName: 'Rossi_Giulia_Arrival_signed.pdf' }, settings, env2);
    stat[`second part/${r.status}`] = (stat[`second part/${r.status}`] || 0) + 1;
    if (!(r.status === 'ok' || r.status === 'warning') || r.phase !== 'departure-done') note(`second part: ${r.status} ${(r.reasons || []).concat(r.staffErrors).join(' | ')}`);
    else await checkOut(r.output, [de(dep2), ...(all.includes('#DATE:DEP#') ? [de(t2)] : []), ...(dated ? [de(today)] : [])], 'second part');
  }
  if (env.signer) { const c = await checkSignatureIntegrity(r.output); if (!c.ok || !c.coversAll) note('signature is not valid'); stat.signed = (stat.signed || 0) + 1; }
}
console.log(`seed ${START}, ${N} documents`, stat);
for (const b of bad.slice(0, 25)) console.log('FAIL', b.join('\n     '));
console.log(bad.length ? `${bad.length} problems` : 'PASS no problems');
process.exit(bad.length ? 1 : 0);
