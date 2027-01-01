// Real-life input: many kinds of CSV files, folders, wrong files, mixed-up states
import fs from 'fs';
import { unzipSync, strFromU8 } from 'fflate';
import { open, base } from './ui_lib.mjs';
const O = 'test/out/robust'; fs.rmSync(O, { recursive: true, force: true }); fs.mkdirSync(O, { recursive: true });
let seed = +(process.argv[2] || 7); const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return ((seed >>> 8) % 1000003) / 1000003; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1)); const pick = (a) => a[int(0, a.length - 1)];
const t = await open(); const { page, expect } = t;
await t.use({ ...base, department: '', autoCheck: false, emlDrafts: true, requireSelfCheckCode: false, winterStart: '10-01', summerStart: '04-01' }, '2027-03-01');
const load = async (...files) => { await page.setInputFiles('#inAll', files); await t.idle(); };
const recs = () => page.evaluate(() => window.__tool.entries.map((e) => ({ ...e.record, cat: window.__tool.cat(e), file: e.file?.name, reasons: e.result?.reasons, staff: e.result?.staffErrors })));
const clear = async () => { await page.click('#btnMenu'); const b = page.locator('.menu button:has-text("Remove all entries")'); if (await b.isEnabled()) await b.click(); else await page.keyboard.press('Escape'); await page.waitForTimeout(100); };

// 1. random CSV dialects with the field names of the BayernCollab form
const H = ['id', 'requesttype', 'department', 'surname', 'firstname', 'matrnum', 'email', 'partneruni', 'country', 'homeid', 'programme', 'durationstay', 'year', 'formupload', 'selfcheckcode', 'noanchors', 'noanchorsreason', 'arrivaldate', 'activitytype', 'departuredate', 'lastactivity', 'expdeparturedate', 'screenshot', 'comment', 'Status'];
const dates = { iso: (d) => d, de: (d) => d.split('-').reverse().join('.'), slash: (d) => d.split('-').reverse().join('/'), us: (d) => { const [y, m, x] = d.split('-'); return `${m}/${x}/${y}`; }, ms: (d) => String(new Date(d + 'T00:00:00').getTime()), word: (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace('Sept', 'Sep'), german: (d) => new Date(d + 'T12:00:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' }), utc: (d) => new Date(d + 'T00:00:00').toISOString(), time: (d) => `${d} 00:00:00.0` };
let ok = 0; const problems = [];
for (let n = 0; n < 60; n++) {
  const fmt = Object.keys(dates)[n % Object.keys(dates).length]; const delim = pick([',', ';', '\t', '|']); const quote = pick(['all', 'needed']); const nl = pick(['\r\n', '\n']); const enc = pick(['utf8', 'bom', 'utf16', 'latin1']); const extra = pick(['', '', 'sep']);
  const rows = Array.from({ length: int(2, 6) }, (_, i) => ({ id: String(i + 1), requesttype: pick(['arrival', 'departure', 'both', 'Confirmation of Arrival', 'Confirmation of Departure / Stay', 'Arrival and departure in one document (two signature fields)']), department: 'informatics', surname: pick(['Müller', 'O"Neil', 'de la Cruz, Jr.', 'Rossi; M.', 'Strauß']), firstname: pick(['Zoë', 'Ana\tMaría', 'Jörg']), matrnum: '0371234' + i, email: `a${i}@x.de`, partneruni: pick(['ETH Zürich', 'Univ. "La Sapienza", Roma', 'École; Paris']), country: 'Italy', homeid: '', programme: '', durationstay: pick(['winter', 'summer', 'year', 'Academic year (winter + summer)']), year: pick(['2026', '2026/27']), formupload: `A_${i}.pdf`, selfcheckcode: 'SC-AAAA-BBBB', noanchors: pick(['', 'false', '[]']), noanchorsreason: '', arrivaldate: `2026-10-${i === 0 ? 31 : 10 + i}`, activitytype: 'language', departuredate: pick(['', '2027-02-13']), lastactivity: '', expdeparturedate: '', screenshot: '', comment: pick(['', 'line one\nline two', 'say "hi"; ok, bye', '5" long']), Status: 'new' }));
  const q = (v) => (quote === 'all' || /["\n\r]/.test(v) || v.includes(delim) ? `"${v.replace(/"/g, '""')}"` : v);
  const cell = (r, h) => (/date$/.test(h) && r[h] ? dates[fmt](r[h]) : r[h]);
  const text = (extra ? `sep=${delim}${nl}` : '') + [H.map(q).join(delim), ...rows.map((r) => H.map((h) => q(cell(r, h))).join(delim))].join(nl) + pick(['', nl, nl + nl]);
  const buf = enc === 'utf16' ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]) : enc === 'latin1' ? Buffer.from(text, 'latin1') : Buffer.from((enc === 'bom' ? '\ufeff' : '') + text);
  fs.writeFileSync(`${O}/export.csv`, buf); await page.setInputFiles('#inAll', `${O}/export.csv`); await page.waitForTimeout(40);
  const got = await recs(); const why = [];
  if (got.length !== rows.length) why.push(`${got.length} instead of ${rows.length} entries`);
  else rows.forEach((r, i) => { const g = got[i]; const ty = /^(both|Arrival and)/.test(r.requesttype) ? 'both' : /arrival/i.test(r.requesttype) ? 'arrival' : 'departure';
    const want = { lastName: r.surname, firstName: r.firstname, studentId: r.matrnum, homeUni: r.partneruni, requestType: ty, arrival: r.arrivaldate, departure: r.departuredate, semester: { w: 'Winter semester', s: 'Summer semester' }[r.durationstay[0]] || 'Academic year', acadYear: '2026/27', fileName: r.formupload, comment: r.comment.trim(), activityType: 'Language course' };
    for (const [k, v] of Object.entries(want)) if (g[k] !== v) why.push(`${k}: ${JSON.stringify(g[k])} instead of ${JSON.stringify(v)}`); });
  if (why.length) problems.push(`${fmt} ${JSON.stringify(delim)} ${quote} ${enc} ${extra}: ${why.slice(0, 3).join('; ')}`); else ok++;
}
expect(!problems.length, `60 random CSV files are read correctly (${ok})`); problems.slice(0, 8).forEach((p) => console.log('   ', p));
await clear();

// 2. states of the web form, unreadable date, sending back an entry that needs help
const row = (o) => H.map((h) => `"${String(o[h] ?? '').replace(/"/g, '""')}"`).join(';');
const r0 = { department: 'informatics', requesttype: 'arrival', matrnum: '03712345', email: 'x@example.edu', partneruni: 'Example University', country: 'Italy', homeid: 'S-1', durationstay: 'winter', year: '2026', arrivaldate: '2026-10-07', activitytype: 'language', expdeparturedate: '2027-02-28', Status: 'new' };
const A = fs.readFileSync('test/fixtures/A_word_arrival.pdf');
fs.mkdirSync(`${O}/folder/sub`, { recursive: true });
fs.writeFileSync(`${O}/folder/export.csv`, [H.join(';'), row({ ...r0, id: 1, surname: 'Rossi', firstname: 'Giulia', formupload: 'Rossi_Giulia.pdf' }), row({ ...r0, id: 2, surname: 'Rossi', firstname: 'Giulia', formupload: 'Rossi_Giulia2.pdf' }), row({ ...r0, id: 3, surname: 'Kim', firstname: 'Min', formupload: 'Kim_Min.pdf', Status: 'rejected' }), row({ ...r0, id: 4, surname: 'Silva', firstname: 'Ana', formupload: 'Silva_Ana.pdf', arrivaldate: 'next week' }), row({ ...r0, id: 5, surname: '=1+1', firstname: '@Evil', formupload: 'Evil_X.pdf', email: 'e@example.edu\nBcc: y@example.edu' }), row({ ...r0, id: 6, surname: 'Done', firstname: 'D', formupload: 'D_D.pdf', Status: 'Signed' })].join('\n'));
for (const n of ['Rossi_Giulia.pdf', 'sub/Rossi_Giulia2.pdf', 'Kim_Min.pdf', 'Silva_Ana.pdf', 'Evil_X.pdf']) fs.writeFileSync(`${O}/folder/${n}`, A);
fs.writeFileSync(`${O}/folder/.DS_Store`, 'x');
// a folder is dropped (as after unpacking a ZIP)
const cdp = await page.context().newCDPSession(page); const drop = async (...files) => { const data = { items: [], files: files.map((f) => process.cwd() + '/' + f), dragOperationsMask: 1 }; for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 700, y: 400, data }); await page.waitForTimeout(600); await t.idle(); };
await drop(`${O}/folder`);
let g = await recs(); const by = (id) => g.find((x) => x.id === String(id));
expect(g.length === 4 && g.every((x) => x.file), `a dropped folder gives the export and all files (${g.map((x) => x.lastName + ':' + x.file)})`);
expect((await page.locator('#list').innerText()).includes('1 entry sent back earlier') && (await page.locator('#list').innerText()).includes('1 entry already signed'), 'sent back and signed entries are not filled in again');
expect(by(4).cat === 'staff' && /next week/.test(by(4).staff.join()), `an unreadable date goes to the team, not to the student (${by(4).cat})`);
await page.click('#list button:has-text("Show") >> nth=1'); await t.idle(); g = await recs(); expect(by(3) && by(3).cat === 'review' && by(3).file === 'Kim_Min.pdf', 'Show takes the entry into the list');
await page.click('.row:has-text("Silva")'); await page.click('.ifoot button:has-text("Send back")'); await page.fill('dialog textarea', 'Please write the date like 07.10.2026.'); await page.click('dialog .primary'); await t.idle(); g = await recs();
expect(by(4).cat === 'rejected' && by(4).reasons[0].startsWith('Please write'), 'an entry that needs help can go back to the student');
await page.keyboard.press('Control+z'); await t.idle(); g = await recs(); expect(by(4).cat === 'staff', 'undo of it');
await page.click('.row:has-text("Silva")'); await page.click('.ifoot button:has-text("Edit data")'); await page.fill('dialog label:has-text("Arrival date") input', '2026-10-07'); await page.click('dialog .primary'); await t.idle(); g = await recs(); expect(by(4).cat === 'review', `the date typed by hand counts (${by(4).cat})`);
// approve everything and look into the ZIP
for (let i = 0; i < 6 && await page.locator('.row.k-review').count(); i++) { await page.click('.row.k-review >> nth=0'); await page.waitForTimeout(500); await page.click('#btnApprove'); await page.waitForTimeout(150); }
await t.save(`${O}/out.zip`); const z = unzipSync(new Uint8Array(fs.readFileSync(`${O}/out.zip`))); const names = Object.keys(z); const res = strFromU8(z['results.csv']);
expect(names.includes('Rossi_Giulia_Arrival_signed.pdf') && names.includes('Rossi_Giulia_Arrival_signed_2.pdf') && res.includes('"Rossi_Giulia_Arrival_signed_2.pdf"'), 'two entries of one student: different names, also in results.csv');
expect(res.includes(`"'=1+1"`) && !/"=1/.test(res), 'results.csv has no formulas');
const mail = names.find((n) => n.startsWith('email-drafts/1_1')); expect(mail && !/^Bcc:/m.test(strFromU8(z[mail]).split('\r\n\r\n')[0]), `no extra lines in the email header (${mail})`);
// 3. wrong files give a clear message
for (const [n, want] of [['export.xlsx', 'Excel file'], ['form.docx', 'Word file'], ['photo.heic', 'only PDF']]) { fs.writeFileSync(`${O}/${n}`, 'x'); await page.setInputFiles('#inAll', `${O}/${n}`); await page.waitForTimeout(200); expect((await page.locator('.toast').innerText()).includes(want), `${n}: "${want}"`); }
// 4. only finished entries in the export
await clear(); fs.writeFileSync(`${O}/export.csv`, [H.join(';'), row({ ...r0, id: 6, surname: 'Done', firstname: 'D', Status: 'Signed' })].join('\n')); await load(`${O}/export.csv`);
expect((await page.locator('#main').innerText()).includes('No open entries'), 'an export without open entries is explained');
await t.end();
