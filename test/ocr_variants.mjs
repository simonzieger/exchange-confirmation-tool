// OCR robustness: the same exam list in realistic screenshot variants (Windows scaling, zoom, JPEG, German UI, times)
import { chromium } from 'playwright-core';
import path from 'path';
import { verifyExamList, isoLocal, fmtDate } from '../src/core.js';
const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return fmtDate(isoLocal(d)); };
const D = [ago(40), ago(25), ago(12), ago(5)];
const root = path.resolve('.');
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const html = ({ de = false, time = false, retake = false, name = 'Giulia Rossi' }) => {
  const rows = [[D[0], 'Analysis für Informatik [MA0902]', '2,3', '8'], [D[1], 'Datenbanksysteme [IN0008]', '1,7', '6'], [D[2], 'Computer Networks [IN0010]', '2,0', '6']];
  if (retake) rows.push([D[3], (de ? 'Wiederholungsprüfung ' : 'Retake ') + 'Lineare Algebra [MA0901]', '', '8']);
  const T = de ? ['Meine Prüfungen', 'Wintersemester 2026/27 – alle angemeldeten Prüfungen', 'Datum', 'Prüfung', 'Semester', 'Note', 'ECTS', 'Abmelden']
    : ['My exams', 'Winter semester 2026/27 – all registered exams', 'Date', 'Exam', 'Semester', 'Grade', 'ECTS', 'Logout'];
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{margin:0;font:14px "Segoe UI",Arial,sans-serif;color:#222;background:#fff}
.top{display:flex;justify-content:space-between;align-items:center;background:#0065bd;color:#fff;padding:10px 24px}
.top b{font-size:18px}
h1{font-size:20px;margin:22px 24px 6px;font-weight:600}.sub{margin:0 24px 14px;color:#555}
table{border-collapse:collapse;margin:0 24px;width:calc(100% - 48px)}
th{background:#f3f5f8;text-align:left;padding:8px;border-bottom:2px solid #c8d0da;font-weight:600}td{padding:8px;border-bottom:1px solid #e1e5ea}
</style></head><body><div class="top"><b>TUMonline</b><span>${name} &nbsp;|&nbsp; ${T[7]}</span></div>
<h1>${T[0]}</h1><div class="sub">${T[1]}</div><table><tr><th>${T[2]}</th><th>${T[3]}</th><th>${T[4]}</th><th>${T[5]}</th><th>${T[6]}</th></tr>
${rows.map((r) => `<tr><td>${r[0]}${time ? ' 09:00' : ''}</td><td>${r[1]}</td><td>${de ? 'WiSe' : 'W'} 2026/27</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join('')}</table></body></html>`;
};
const variants = [
  ['plain', {}, {}, 'png'],
  ['windows-150', {}, { deviceScaleFactor: 1.5 }, 'png'],
  ['windows-125-wide', {}, { deviceScaleFactor: 1.25, viewport: { width: 1920, height: 900 } }, 'png'],
  ['zoom-90', { zoom: 0.9 }, {}, 'png'],
  ['jpeg-q60', {}, {}, 'jpeg'],
  ['german', { de: true }, {}, 'png'],
  ['with-times', { time: true }, {}, 'png'],
  ['laptop-1280', {}, { viewport: { width: 1280, height: 720 } }, 'png'],
  ['retake-de', { de: true, retake: true }, {}, 'png'],
];
const files = [];
for (const [id, opt, ctxOpt, fmt] of variants) {
  const p = await (await b.newContext({ viewport: { width: 1366, height: 700 }, ...ctxOpt })).newPage();
  await p.setContent(html(opt));
  if (opt.zoom) await p.evaluate((z) => { document.body.style.zoom = z; }, opt.zoom);
  const f = `test/out/ocrvar/Rossi_Giulia_${id}.${fmt === 'jpeg' ? 'jpg' : 'png'}`;
  await p.screenshot({ path: f, type: fmt, quality: fmt === 'jpeg' ? 60 : undefined });
  files.push([id, f, !!opt.retake]);
  await p.close();
}
const page = await (await b.newContext({ viewport: { width: 1300, height: 1000 } })).newPage();
await page.goto('file://' + root + '/dist/self-check.html');
await page.check('input[name=rt][value=departure]');
await page.fill('#famName', 'Rossi');
let fail = 0;
for (const [id, f, retake] of files) {
  const t0 = Date.now();
  await page.setInputFiles('#inShot', f);
  await page.waitForFunction((n) => { const t = document.querySelector('#shotResult').innerText; return t.includes(n) && !t.includes('Reading your screenshot'); }, f.split('/').pop(), { timeout: 120000 });
  console.log('  seconds', ((Date.now() - t0) / 1000).toFixed(1));
  const t = await page.locator('#shotResult').innerText();
  const ok = t.includes(D[2]) && t.includes('is visible') && (retake ? t.includes('Possible retake') : !t.includes('Possible retake'));
  if (!ok) fail++;
  console.log(ok ? 'PASS' : 'FAIL', id, '|', t.replace(/\n+/g, ' | ').slice(0, 200));
}
await b.close();
process.exit(fail ? 1 : 0);
