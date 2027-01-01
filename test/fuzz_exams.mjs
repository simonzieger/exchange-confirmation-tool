// Random exam lists: the automatic check must never accept a wrong departure date
import { verifyExamList } from '../src/core.js';
let seed = +(process.argv[2] || 1); const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return ((seed >>> 8) % 1000003) / 1000003; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1)); const pick = (a) => a[int(0, a.length - 1)];
const add = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }; const de = (i) => i.split('-').reverse().join('.');
const names = ['Rossi', 'Müller', 'Żółkiewski-Ğür', 'de la Cruz', 'Li', 'O’Neil', 'Strauß']; let bad = 0; const n = { yes: 0, no: 0 };
for (let i = 0; i < 20000; i++) {
  const winter = rnd() < 0.5; // regular exams: Feb / early March and July / August; retakes from two weeks before the lectures
  const [from, len, rFrom, rLen, arrival] = winter ? ['2026-02-02', 35, '2026-03-30', 18, '2025-10-13'] : ['2026-07-13', 40, '2026-09-28', 18, '2026-04-13'];
  const name = pick(names); const shown = rnd() < 0.9 ? name : pick(names.filter((x) => x !== name));
  const ex = Array.from({ length: int(1, 5) }, () => ({ d: add(from, int(0, len)), ei: rnd() < 0.08, re: false, word: false }));
  if (rnd() < 0.2) ex.push({ d: add(rFrom, int(0, rLen)), ei: false, re: true }); if (rnd() < 0.1) ex[0].word = true;
  const last = ex.filter((e) => !e.re && !e.word).map((e) => e.d).sort().pop() || ''; const kind = rnd() < 0.85 ? 'exam' : pick(['thesis', 'other']);
  const dep = rnd() < 0.7 && last ? last : add(from, int(-5, len + 20)); const today = add(dep, int(0, 60));
  const text = [`TUMonline  My exams   ${shown === name && rnd() < 0.5 ? name.toUpperCase() : shown}, Anna`, ...ex.map((e) => `${e.ei ? 'EI' : 'IN'}${int(1000, 9999)} ${pick(['Algorithms', 'Analysis', 'Machine Learning', 'Databases'])} ${e.word ? pick(['(Wiederholung)', 'retake', '2. Termin']) : ''} ${de(e.d)} ${pick(['10:00', '2,0', 'registered'])}`)].join('\n');
  const r = verifyExamList(text, { lastName: name, lastActivity: kind, departure: dep, arrival }, today);
  const nameOk = shown === name; const past = ex.filter((e) => e.d <= today); const visibleLast = past.filter((e) => !e.re && !e.word).map((e) => e.d).sort().pop() || '';
  const want = nameOk && !past.some((e) => e.re || e.word) && !ex.some((e) => e.d > today) && past.length > 0 && !(visibleLast && ex.some((e) => e.ei && e.d === visibleLast)) && (kind === 'exam' ? visibleLast === dep : past.every((e) => e.d <= dep));
  n[r.verified ? 'yes' : 'no']++;
  if (r.verified !== want) { if (bad++ < 5) console.log('FAIL', { got: r.verified, want, dep, today, name, kind, notes: r.notes }, '\n' + text); }
}
console.log(bad ? `${bad} problems` : 'PASS', '20000 random exam lists', n); process.exit(bad ? 1 : 0);
