// checks for the problems found in the deep test before go-live (1.3.0)
import fs from 'fs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { processDocument, selfCheckCode, parseDate, parseAnchors, semesterStart, semesterEnd, noAnchorsTicked } from '../src/core.js';
const fontBytes = fs.readFileSync('fonts/LiberationSans-Regular.ttf'); const mf = fontkit.create(fontBytes);
const env = { pdfjsLib, fontkit, fontBytes, measure: (s) => mf.layout(s).advanceWidth, today: '2026-12-10' };
const S = { hostUni: 'Example Host University', erasmus: 'D X', place: 'Example City', profiles: [{ name: 'N', position: 'P' }], activeProfile: 0, ownerPassword: 'x', requireSelfCheckCode: true,
  stampDataUrl: 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64'), stampWidthMm: 40 };
const base = { firstName: 'Giulia', lastName: 'Rossi', homeUni: 'Politecnico di Milano', homeId: '1', expDeparture: '2027-02-28', requestType: 'both', arrival: '2026-10-07', departure: '', screenshot: 'x_y.png' };
const A = new Uint8Array(fs.readFileSync('test/fixtures/A_word_arrival.pdf')); const B = new Uint8Array(fs.readFileSync('test/fixtures/B_word_both_split.pdf'));
let fail = 0; const check = (n, c, i = '') => { if (!c) fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
const why = (r) => `${r.status} ${[...r.reasons, ...r.staffErrors, ...r.warnings].join(' | ')}`;
const rec = { ...base, selfCheckCode: selfCheckCode(B, 'both') };
const r1 = await processDocument(B, rec, S, env);
const later = { ...env, today: '2027-02-16' };
const r2 = await processDocument(r1.output, { ...rec, departure: '2027-02-15', status: 'depsubmitted' }, S, later);
check('departure part: the old code in the web form is fine', r2.phase === 'departure-done', why(r2));
const r3 = await processDocument(r1.output, { ...rec, lastName: 'Kowalski', departure: '2027-02-15' }, S, later);
check('departure part: PDF of another student is noticed', r3.warnings.some((w) => w.includes('Kowalski')), why(r3));
const r4 = await processDocument(r1.output, { ...rec, requestType: 'departure', departure: '2027-02-15' }, S, later);
check('departure part: request type changed to departure', r4.phase === 'departure-done', why(r4));
const c = { ...base, requestType: 'arrival' };
const r5 = await processDocument(B, { ...c, departure: '2026-12-01', selfCheckCode: selfCheckCode(B, 'arrival') }, S, env);
check('request for an arrival: an old departure date in a hidden field is ignored', r5.phase === 'arrival-done', why(r5));
const r6 = await processDocument(A, { ...c, arrival: '', unreadable: { arrival: '32nd of May' }, selfCheckCode: selfCheckCode(A, 'arrival') }, S, env);
check('unreadable date: the team gets the note', r6.status === 'error' && /32nd of May/.test(r6.staffErrors.join()), why(r6));
for (const [v, want, mf1] of [['12. Okt. 2026', '2026-10-12'], ['3. März 2026', '2026-03-03'], ['12-Dec-2026', '2026-12-12'], ['12.10.26', '2026-10-12'], ['31.02.2026', ''], ['10/13/2026', ''], ['10/13/2026', '2026-10-13', true], ['2026/10/12', '2026-10-12'], ['2026-10-12 00:00', '2026-10-12'], ['12 Oct 2026', '2026-10-12'], ['Oct 12, 2026', '2026-10-12'], ['tomorrow', '']]) check(`date ${v}`, parseDate(v, mf1) === want, parseDate(v, mf1));
for (const [t, want] of [['#LAST NAME#', 'LASTNAME'], ['#DATE-ARR#', 'DATE:ARR'], ['#STAMP:DEPARTURE#', 'STAMP:DEP'], ['\uff03FULLNAME\uff03', 'FULLNAME'], ['#1 Full Name #', ''], ['#FIRST THING#', '']]) { const g = parseAnchors(t).map((a) => [a.key, ...a.mods].join(':')).join(); check(`anchor ${t}`, g === want, g); }
const sem = { winterStart: '10-01', summerStart: '04-01' };
check('"Academic year (winter + summer)" is the whole year', semesterStart('Academic year (winter + summer)', '2026/27', sem) === '2026-10-01' && semesterEnd('Academic year (winter + summer)', '2026/27', sem) === '2027-09-30');
check('an empty checkbox "[]" is not ticked', !noAnchorsTicked({ noAnchors: '[]' }) && noAnchorsTicked({ noAnchors: 'true' }));
process.exit(fail ? 1 : 0);
