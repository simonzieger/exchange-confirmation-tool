// A full batch: 200 entries in one ZIP. Time, memory, and every PDF with the right student.
import fs from 'fs';
import { zipSync, unzipSync, strFromU8 } from 'fflate';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { open, base } from './ui_lib.mjs';
const N = +(process.argv[2] || 200); const O = 'test/out/batch'; fs.mkdirSync(O, { recursive: true });
const A = new Uint8Array(fs.readFileSync('test/fixtures/A_word_arrival.pdf')); const H = new Uint8Array(fs.readFileSync('test/fixtures/H_scan_with_textboxes.pdf'));
const L = ['Rossi', 'Müller', 'García', 'Kowalski', 'Li', 'Ng', 'Nguyễn', 'Ødegård', 'De Luca', 'Novák']; const F = ['Giulia', 'Jörg', 'Lucía', 'Jan', 'Wei', 'An', 'Anh', 'Ola', 'Marco', 'Petr'];
const files = {}; const lines = ['id;requesttype;department;surname;firstname;matrnum;email;partneruni;country;homeid;durationstay;year;formupload;arrivaldate;activitytype;expdeparturedate;Status'];
const who = [];
for (let i = 0; i < N; i++) { const l = `${L[i % 10]}${String.fromCharCode(97 + Math.floor(i / 10) % 26)}`; const f = F[(i * 3) % 10]; const fn = `${l}_${f}.pdf`.replace(/ /g, '_'); files[fn.normalize(i % 3 ? 'NFC' : 'NFD')] = i % 2 ? A : H; who.push([l, f, '0371' + String(1000 + i)]); lines.push([i + 1, 'arrival', 'informatics', l, f, '0371' + String(1000 + i), `s${i}@example.edu`, `University ${i}`, 'Italy', `S-${i}`, 'winter', 2026, fn, '2026-10-07', 'language', '2027-02-28', 'new'].join(';')); }
for (let i = 0; i < 100; i++) files[`Alt_Student${i}.pdf`] = A;
fs.writeFileSync(`${O}/export.csv`, lines.join('\n')); fs.writeFileSync(`${O}/all.zip`, zipSync(files, { level: 0 }));
const t = await open(); const { page, expect } = t; await t.use({ ...base, department: '', autoCheck: true, emlDrafts: true, requireFileNames: true, winterStart: '10-01', summerStart: '04-01' }, '2027-01-04');
const t0 = Date.now(); await page.setInputFiles('#inAll', [`${O}/export.csv`, `${O}/all.zip`]); await page.waitForTimeout(500); await page.waitForFunction(() => window.__tool.idle, null, { timeout: 600000 }); const sec = (Date.now() - t0) / 1000;
const c = await page.evaluate(() => window.__tool.entries.map((e) => window.__tool.cat(e))); const n = (k) => c.filter((x) => x === k).length;
console.log(`${N} entries in ${sec.toFixed(1)} s, approved ${n('approved')}, to review ${n('review')}, other ${c.length - n('approved') - n('review')}`);
expect(n('approved') + n('review') === N, 'every entry has its file and is filled in');
await page.click('#btnMenu'); await page.click('.menu button:has-text("Include unreviewed")').catch(() => page.keyboard.press('Escape'));
await t.save(`${O}/out.zip`); const z = unzipSync(new Uint8Array(fs.readFileSync(`${O}/out.zip`))); const pdfs = Object.keys(z).filter((x) => x.endsWith('.pdf'));
expect(pdfs.length === N && Object.keys(z).filter((x) => x.endsWith('.eml')).length === N, `ZIP: ${pdfs.length} PDFs and as many emails`);
let wrong = 0; const res = strFromU8(z['results.csv']).split('\r\n').slice(1);
for (let i = 0; i < N; i++) { const name = res[i].split(';')[8].replace(/"/g, ''); const d = await pdfjsLib.getDocument({ data: z[name].slice(0), password: '' }).promise; const txt = (await (await d.getPage(1)).getTextContent()).items.map((x) => x.str).join(' ').normalize('NFC'); await d.destroy(); if (!txt.includes(`${who[i][1]} ${who[i][0]}`.normalize('NFC'))) wrong++; }
expect(!wrong, `the right name is on every PDF (${wrong} wrong)`);
await t.end();
