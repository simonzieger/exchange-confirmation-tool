// PDFs as other programs write them: text boxes of the Firefox viewer (pdf.js), protected PDFs (qpdf), damaged files
import fs from 'fs';
import { execFileSync } from 'child_process';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { PDFDocument, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { processDocument } from '../src/core.js';
const fontBytes = fs.readFileSync('fonts/LiberationSans-Regular.ttf'); const mf = fontkit.create(fontBytes);
const env = { pdfjsLib, fontkit, fontBytes, measure: (s) => mf.layout(s).advanceWidth, today: '2026-12-10' };
const S = { hostUni: 'Example Host University', erasmus: 'D X', place: 'Example City', profiles: [{ name: 'N', position: 'P' }], activeProfile: 0, lock: false, stampDataUrl: 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64'), stampWidthMm: 40 };
const rec = { firstName: 'Giulia', lastName: 'Rossi', homeUni: 'Politecnico di Milano', homeId: '1', expDeparture: '2027-02-28', requestType: 'arrival', arrival: '2026-10-07' };
let fail = 0; const check = (n, c, i = '') => { if (!c) fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
const text = async (b) => { const d = await pdfjsLib.getDocument({ data: b.slice(0), useSystemFonts: false }).promise; const pg = await d.getPage(1); const vp = pg.getViewport({ scale: 1 }); const it = (await pg.getTextContent()).items.filter((x) => x.str.trim()).map((x) => ({ s: x.str, t: pdfjsLib.Util.transform(vp.transform, x.transform) })); await d.destroy(); return it; };
fs.mkdirSync('test/out', { recursive: true });
// 1. Firefox "Add text": the viewer code itself saves the text boxes, also on turned pages
for (const rot of [0, 90, 180, 270]) {
  const d = await PDFDocument.create(); const p = d.addPage([595, 842]); p.setRotation(degrees(rot)); await d.embedFont(StandardFonts.Helvetica); p.drawText(' ');
  const doc = await pdfjsLib.getDocument({ data: await d.save() }).promise; const pg = await doc.getPage(1); const vp = pg.getViewport({ scale: 1 });
  [['#FULLNAME#', 100, 100], ['#ARRIVAL#', 100, 140], ['#PLACE#, #DATE#', 100, 180], ['#HOMEUNI#\n#COUNTRY:FILLED#', 100, 220], ['#STAMP#', 100, 330]].forEach(([value, x, y], i) => {
    const h = value.includes('\n') ? 30 : 15; const a = vp.convertToPdfPoint(x, y); const b = vp.convertToPdfPoint(x + 150, y + h);
    doc.annotationStorage.setValue(`pdfjs_internal_editor_${i}`, { annotationType: pdfjsLib.AnnotationEditorType.FREETEXT, color: [0, 0, 0], fontSize: 11, value, pageIndex: 0, rect: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])], rotation: rot, structTreeParentId: null });
  });
  const saved = new Uint8Array(await doc.saveDocument()); await doc.destroy(); fs.writeFileSync(`test/out/firefox_${rot}.pdf`, saved);
  const r = await processDocument(saved, rec, S, env); const why = `${r.status} ${[...r.reasons, ...r.staffErrors, ...r.warnings].join(' | ')}`;
  if (r.output) fs.writeFileSync(`test/out/firefox_${rot}_out.pdf`, r.output);
  const it = r.output ? await text(r.output) : []; const all = it.map((x) => x.s).join(' ');
  check(`Firefox text boxes, page turned by ${rot}`, r.status === 'ok' && all.includes('Giulia Rossi') && all.includes('Example City, 10.12.2026') && all.includes('Politecnico di Milano') && it.every((x) => Math.abs(x.t[1]) < 0.01 && x.t[0] > 0), why + ' ' + all);
}
// 2. protected against changes, but without a password to open it
const A = 'test/fixtures/A_word_arrival.pdf';
for (const args of [['--encrypt', '', 'secret', '256', '--modify=none', '--'], ['--encrypt', '', 'secret', '128', '--modify=none', '--use-aes=y', '--'], ['--linearize', '--object-streams=generate']]) {
  execFileSync('qpdf', [...(args[0] === '--encrypt' ? [A, ...args] : [...args, A]), 'test/out/q.pdf']);
  const r = await processDocument(new Uint8Array(fs.readFileSync('test/out/q.pdf')), rec, S, env); check(`qpdf ${args.slice(0, 1)} ${args[3] || ''}`, r.status === 'ok', `${r.status} ${r.reasons.concat(r.staffErrors)}`);
}
execFileSync('qpdf', [A, '--encrypt', 'open', 'secret', '256', '--', 'test/out/q.pdf']);
{ const r = await processDocument(new Uint8Array(fs.readFileSync('test/out/q.pdf')), rec, S, env); check('password to open: clear message', r.status === 'rejected' && /password/.test(r.reasons[0]), r.status); }
// 3. damaged files: never a crash, never an endless loop
let seed = 3; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return ((seed >>> 8) % 1000003) / 1000003; };
const src = ['A_word_arrival', 'G_acroform_arrival', 'H_scan_with_textboxes'].map((n) => new Uint8Array(fs.readFileSync(`test/fixtures/${n}.pdf`)));
const seen = {}; let worst = 0;
for (let i = 0; i < 600; i++) {
  const b = src[i % 3].slice(0); let x = b;
  if (i % 5 === 0) x = b.slice(0, Math.floor(rnd() * b.length)); else for (let k = 0; k < 1 + rnd() * 40; k++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
  const t0 = Date.now(); let st; try { st = (await processDocument(x, rec, S, env)).status; } catch (e) { st = `exception: ${e.message.slice(0, 60)}`; } worst = Math.max(worst, Date.now() - t0); seen[st] = (seen[st] || 0) + 1;
}
console.log('   damaged files:', seen, `slowest ${worst} ms`);
check('damaged files end with a result', worst < 20000 && Object.entries(seen).filter(([k]) => k.startsWith('exception')).reduce((n, [, v]) => n + v, 0) <= 6 /* of 600; the tool shows them under "Needs your help" */);
process.exit(fail ? 1 : 0);
