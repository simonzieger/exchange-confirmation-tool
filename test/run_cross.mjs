// checks for the checkbox anchor #X#: text, :ARR / :DEP over two phases, fields
import fs from 'fs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { processDocument, parseAnchors } from '../src/core.js';
const fontBytes = fs.readFileSync('fonts/LiberationSans-Regular.ttf'); const mf = fontkit.create(fontBytes);
const env = { pdfjsLib, fontkit, fontBytes, measure: (s) => mf.layout(s).advanceWidth, today: '2026-12-10' };
const settings = { hostUni: 'Example Host University', place: 'Example City', profiles: [{ name: 'N', position: 'P' }], activeProfile: 0, ownerPassword: 'x',
  stampDataUrl: 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64'), stampWidthMm: 40 };
const base = { firstName: 'Giulia', lastName: 'Rossi', homeUni: 'Politecnico di Milano', requestType: 'both', arrival: '2026-10-07', departure: '2027-02-15' };
let fail = 0;
const check = (name, cond, info = '') => { if (!cond) fail++; console.log(cond ? 'PASS' : 'FAIL', name, info); };
check('parse #X#, #x# and #X:DEP#', JSON.stringify(parseAnchors('#X# #x# #X:DEP#').map((a) => a.key + a.mods.join(''))) === '["X","X","XDEP"]');
check('single letters other than X are no anchors', parseAnchors('#A# #B#').length === 0);

const K = new Uint8Array(fs.readFileSync('test/fixtures/K_word_checkbox_split.pdf'));
const r1 = await processDocument(K, base, settings, env);
check('phase 1: arrival part done', r1.status === 'ok' && r1.phase === 'arrival-done', r1.status + ' ' + r1.reasons.join(' | '));
check('phase 1: one cross written', r1.marks.filter((m) => m.label === 'X').length === 1);
const r2 = await processDocument(r1.output, { ...base, requestType: 'departure' }, settings, { ...env, today: '2027-02-16' });
check('phase 2: departure part done', r2.status === 'ok' && r2.phase === 'departure-done', r2.status + ' ' + r2.reasons.join(' | '));
check('phase 2: second cross written', r2.marks.filter((m) => m.label === 'X').length === 1);
if (r2.output) fs.writeFileSync('test/out/K_phase2.out.pdf', r2.output);

const I = new Uint8Array(fs.readFileSync('test/fixtures/I_word_checkboxes.pdf'));
const ri = await processDocument(I, { ...base, requestType: 'arrival', departure: '' }, settings, env);
check('text: two crosses', ri.status === 'ok' && ri.marks.filter((m) => m.label === 'X').length === 2);

const J = new Uint8Array(fs.readFileSync('test/fixtures/J_acroform_checkboxes.pdf'));
const rj = await processDocument(J, { ...base, requestType: 'arrival', departure: '' }, settings, env);
check('form: ticked checkbox reported for review', rj.warnings.some((w) => w.includes('Ticked checkbox') && w.includes('studies')));
check('form: field with #X# gets an X', rj.marks.some((m) => m.label === 'X'));
process.exit(fail ? 1 : 0);
