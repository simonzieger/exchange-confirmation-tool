// Does the web form block exactly what the tool would send back? Rules are read from the page XML.
// Usage: node test/form_rules.mjs page-team.xml (the page with the form definition, in Confluence storage format)
import fs from 'fs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { processDocument, selfCheckCode, FIRST_ACTIVITIES, LAST_ACTIVITIES, DEPARTMENTS } from '../src/core.js';
process.env.TZ = 'Europe/Berlin';
const xml = fs.readFileSync(process.argv[2], 'utf8'); const un = (t) => t.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const macros = (n) => [...xml.matchAll(new RegExp(`<ac:structured-macro ac:name="${n}"[^>]*>(.*?)</ac:structured-macro>`, 'gs'))].map((m) => Object.fromEntries([...m[1].matchAll(/<ac:parameter ac:name="([^"]+)">(.*?)<\/ac:parameter>/gs)].map((p) => [p[1], un(p[2])])));
const rules = macros('confiform-field-definition-rules').filter((r) => r.action === 'Validation rule'); const defs = Object.fromEntries(macros('confiform-field-definition').map((d) => [d.fieldName, d]));
console.log(rules.length, 'validation rules;', Object.keys(defs).length, 'fields');
const opts = (f) => Object.fromEntries(defs[f].values.replace(/^false\[|\]$/g, '').split('|').filter(Boolean).map((x) => x.split('=')));
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
console.log('choices like in the tool:', 'activity', same(opts('activitytype'), FIRST_ACTIVITIES), '| last activity', Object.keys(opts('lastactivity')).join() === Object.keys(LAST_ACTIVITIES).join(), '| departments', same(opts('department'), DEPARTMENTS));
const ms = (iso) => new Date(iso + 'T00:00:00').getTime();
function test(cond, e, today) {
  const tok = cond.match(/\(|\)|\bAND\b|\bOR\b|!?[A-Za-z_]+:(?:\[[^\]]*\]|[<>](?:\[[^\]]*\]|\d+)|[^\s()]+)/g); let i = 0;
  const val = (t) => { const neg = t[0] === '!'; const [f, v] = [t.slice(neg ? 1 : 0, t.indexOf(':')), t.slice(t.indexOf(':') + 1)]; if (!(f in defs)) throw new Error('field ' + f); const x = e[f] || ''; let r;
    if (v === '[empty]') r = !x; else if (/^[<>]/.test(v)) { const o = v.slice(1); const num = o === '[entry._today]' ? ms(today) : o.startsWith('[entry.') ? ms(e[o.slice(7, -1)]) : +o; r = !!x && (v[0] === '>' ? ms(x) > num : ms(x) < num); } else r = x === v; return neg ? !r : r; };
  const atom = () => { if (tok[i] === '(') { i++; const r = or(); i++; return r; } return val(tok[i++]); }; const and = () => { let r = atom(); while (tok[i] === 'AND') { i++; const b = atom(); r = r && b; } return r; }; const or = () => { let r = and(); while (tok[i] === 'OR') { i++; const b = and(); r = r || b; } return r; };
  const r = or(); if (i !== tok.length) throw new Error('not read: ' + cond); return r;
}
const fontBytes = fs.readFileSync('fonts/LiberationSans-Regular.ttf'); const mf = fontkit.create(fontBytes); const doc = { arrival: 'A_word_arrival', departure: 'C_word_both_single', both: 'B_word_both_split' }; for (const k in doc) doc[k] = new Uint8Array(fs.readFileSync(`test/fixtures/${doc[k]}.pdf`));
const S = { hostUni: 'H', erasmus: 'D', place: 'C', faculty: 'F', address: 'A', contact: 'c', phone: '1', profiles: [{ name: 'N', position: 'P' }], activeProfile: 0, lock: false, stampDataUrl: 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64'), winterStart: '10-01', summerStart: '04-01', requireExamProof: true, requireSelfCheckCode: true, requireFileNames: true };
let seed = 9; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return ((seed >>> 8) % 1000003) / 1000003; }; const int = (a, b) => a + Math.floor(rnd() * (b - a + 1)); const pick = (a) => a[int(0, a.length - 1)];
const add = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const LABEL = { winter: 'Winter semester', summer: 'Summer semester', year: 'Academic year' }; const n = {}; let bad = 0; const fired = new Set();
for (let k = 0; k < 2500; k++) {
  const y = int(2025, 2028); const dur = pick(['winter', 'summer', 'year']); const start = dur === 'summer' ? `${y + 1}-04-01` : `${y}-10-01`; const end = dur === 'winter' ? `${y + 1}-03-31` : `${y + 1}-09-30`; const type = pick(['arrival', 'departure', 'both']);
  const edge = (i) => add(i, pick([0, 0, 1, -1, int(-60, 60), int(-320, 320)])); const today = add(pick([start, end, end]), int(-10, 360));
  const e = { requesttype: type, department: 'informatics', durationstay: dur, year: String(y), arrivaldate: rnd() < 0.06 ? '' : rnd() < 0.6 ? add(start, int(0, 25)) : edge(start), departuredate: rnd() < 0.15 ? '' : rnd() < 0.5 ? add(end, -int(0, 40)) : edge(end), activitytype: rnd() < 0.95 ? 'language' : '', lastactivity: rnd() < 0.9 ? pick(['exam', 'other', 'thesis']) : '', comment: rnd() < 0.6 ? 'x' : '', screenshot: rnd() < 0.85 ? 'Rossi_Giulia_exams.png' : '', selfcheckcode: rnd() < 0.95 ? selfCheckCode(doc[type], type) : '', noanchors: '', noanchorsreason: '' };
  const hit = rules.filter((r) => test(r.condition, e, today)); hit.forEach((r) => fired.add(r.condition)); const blocked = hit.length > 0;
  const r = await processDocument(doc[type], { firstName: 'Giulia', lastName: 'Rossi', homeUni: 'U', homeId: '1', country: 'I', programme: 'P', studentId: '1', email: 'e', expDeparture: '2027-02-01', requestType: type, semester: LABEL[dur], acadYear: `${y}/${(y + 1) % 100}`, arrival: e.arrivaldate, departure: e.departuredate, screenshot: e.screenshot, selfCheckCode: e.selfcheckcode, fileName: 'Rossi_Giulia.pdf' }, S, { pdfjsLib, fontkit, fontBytes, measure: (s) => mf.layout(s).advanceWidth, today });
  const back = r.status === 'rejected'; const key = `${blocked ? 'form blocks' : 'form accepts'}, ${back ? 'tool sends back' : 'tool is fine'}`; n[key] = (n[key] || 0) + 1;
  if (!blocked && back && !/web form has no value for "Arrival date/.test(r.reasons.join()) /* optional, the self-check says it */) { if (bad++ < 6) console.log('GAP', type, dur, y, e.arrivaldate, e.departuredate, 'today', today, r.reasons.join(' | ').slice(0, 220)); }
  // hidden fields must never block an arrival
  if (type === 'arrival' && hit.some((x) => /departure|lastactivity|screenshot/.test(x.condition.replace('!requesttype:arrival', '')))) { bad++; console.log('HIDDEN', hit.map((x) => x.condition)); }
}
console.log(n); console.log('rules that never fired:', rules.filter((r) => !fired.has(r.condition)).map((r) => r.condition)); console.log(bad ? `${bad} problems` : 'PASS');
