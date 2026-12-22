// rules of the automatic check (without OCR: text as OCR would give it)
import { verifyExamList, autoCheck, datesInText, acceptedFirstActivity, inRetakePeriod } from '../src/core.js';
let fail = 0;
const t = (name, cond, info = '') => { if (!cond) fail++; console.log(cond ? 'PASS' : 'FAIL', name, info); };
const list = 'Campus portal Giulia Rossi | Logout\nMy exams\nDate Exam Semester Grade\n03.02.2027 Analysis 2,3\n10.02.2027 Databases 1,7\n15.02.2027 Networks 2,0';
const rec = { lastName: 'Rossi', arrival: '2026-10-07', departure: '2027-02-15', lastActivity: 'Last exam in the regular exam period' };
t('dates found', JSON.stringify(datesInText(list)) === '["2027-02-03","2027-02-10","2027-02-15"]');
t('dates: also 3.2.2027, 2027-02-03 and OCR spaces', JSON.stringify(datesInText('3.2.2027 / 2027-02-04 / 05. 02.2027 / 31.02.2027')) === '["2027-02-03","2027-02-05","2027-02-04"]');
let r = verifyExamList(list, rec, '2027-03-01');
t('exam: last exam = departure -> verified', r.verified && r.lastExam === '2027-02-15');
r = verifyExamList(list, { ...rec, departure: '2027-02-20' }, '2027-03-01');
t('exam: departure after last exam -> not verified', !r.verified && /should be the same/.test(r.notes.join()));
r = verifyExamList(list, { ...rec, departure: '2027-02-20', lastActivity: 'thesis' }, '2027-03-01');
t('thesis: exams before departure -> list verified', r.verified);
t('thesis: never checked automatically', !autoCheck({ ...rec, requestType: 'departure', lastActivity: 'thesis' }, { status: 'ok', output: new Uint8Array(1), phase: 'done' }, r).auto);
r = verifyExamList(list, { ...rec, departure: '2027-02-12', lastActivity: 'course' }, '2027-03-01');
t('course: exam after departure -> not verified', !r.verified);
r = verifyExamList(list.replace('Rossi', 'Bianchi'), rec, '2027-03-01');
t('other name -> not verified', !r.verified && !r.nameFound);
t('name with one OCR error (5+ letters) is accepted', verifyExamList(list.replace('Rossi', 'Rossl'), rec, '2027-03-01').nameFound);
t('name with accents: Żółkiewski', verifyExamList('Lukasz Zolkiewski 15.02.2027', { ...rec, lastName: 'Żółkiewski' }, '2027-03-01').verified);
t('dates in the future are ignored', verifyExamList(list + '\nprinted 01.03.2099', rec, '2027-03-01').verified);
t('no dates -> not verified', !verifyExamList('Giulia Rossi', rec, '2027-03-01').verified);

t('first activity by id or label', acceptedFirstActivity('language') && acceptedFirstActivity('Language course') && acceptedFirstActivity('Picking up the student card') && acceptedFirstActivity('Orientation week'));
t('first activity "Other" / empty not accepted', !acceptedFirstActivity('other') && !acceptedFirstActivity('Other') && !acceptedFirstActivity(''));

const ok = { status: 'ok', output: new Uint8Array(1) };
t('arrival + accepted activity -> auto', autoCheck({ requestType: 'arrival', activityType: 'Language course' }, { ...ok, phase: 'done' }, null).auto);
t('arrival + Other -> by hand', !autoCheck({ requestType: 'arrival', activityType: 'Other' }, { ...ok, phase: 'done' }, null).auto);
t('arrival with notes (warning) -> by hand', !autoCheck({ requestType: 'arrival', activityType: 'language' }, { ...ok, status: 'warning', phase: 'done' }, null).auto);
t('both, arrival part -> needs only activity', autoCheck({ requestType: 'both', activityType: 'lecture' }, { ...ok, phase: 'arrival-done' }, null).auto);
const ex = verifyExamList(list, rec, '2027-03-01');
t('both, departure part + verified list -> auto', autoCheck({ ...rec, requestType: 'both' }, { ...ok, phase: 'departure-done' }, ex).auto);
t('departure without exam list -> by hand', !autoCheck({ ...rec, requestType: 'departure' }, { ...ok, phase: 'done' }, null).auto);
t('departure, last activity Other -> by hand', !autoCheck({ ...rec, requestType: 'departure', lastActivity: 'Other' }, { ...ok, phase: 'done' }, ex).auto);
t('both in one signature after the stay -> needs activity and list', !autoCheck({ ...rec, requestType: 'both' }, { ...ok, phase: 'done' }, ex).auto
  && autoCheck({ ...rec, requestType: 'both', activityType: 'welcome' }, { ...ok, phase: 'done' }, ex).auto);
// retakes
t('retake period: winter from 29.03., summer from 28.09. (TUM variant A)', inRetakePeriod('2027-03-29') && !inRetakePeriod('2027-03-13') && inRetakePeriod('2026-09-28') && !inRetakePeriod('2026-09-05') && !inRetakePeriod('2027-05-10'));
t('retake period from a lecture start added in the settings (WiSe 2027/28)', inRetakePeriod('2027-09-27', { lectureStarts: '11.10.2027' }) && !inRetakePeriod('2027-09-27') && !inRetakePeriod('2027-09-26', { lectureStarts: '2027-10-11' }));
t('known periods: 30.03.-18.04.2026, 28.09.-17.10.2026, 29.03.-17.04.2027', ['2026-03-30', '2026-04-18', '2026-09-28', '2026-10-17', '2027-03-29', '2027-04-17'].every((d) => inRetakePeriod(d)) && !['2026-03-29', '2026-04-19', '2026-09-27', '2026-10-18', '2027-03-28', '2027-04-18'].some((d) => inRetakePeriod(d)));
const withRetake = list + '\n29.03.2027 Analysis (Wiederholungsprüfung) 1,7';
r = verifyExamList(withRetake, { ...rec, departure: '2027-03-31' }, '2027-04-30');
t('retake after the semester: not verified, last regular exam found', !r.verified && r.lastRegular === '2027-02-15' && r.retakes.length === 1);
r = verifyExamList(list + '\n12.02.2027 Linear Algebra – 2. Termin 3,0', rec, '2027-03-01');
t('retake word in February: not verified', !r.verified && r.retakes.length === 1 && r.lastRegular === '2027-02-15');
r = verifyExamList(list + '\n30.03.2027 Discrete Structures 2,3', { ...rec, departure: '2027-03-30' }, '2027-04-01');
t('exam in the retake period without word: not verified', !r.verified && /retake period/.test(r.notes.join()));
t('words: retake, resit, second attempt, Nachholtermin', ['Retake exam', 'resit', 'second attempt', 'Nachholtermin', 'Zweitversuch'].every((w) => verifyExamList(list + `\n11.02.2027 X ${w}`, rec, '2027-03-01').retakes.length === 1));
t('normal lines are no retake (grade 2,0 / 2. semester)', verifyExamList(list + '\n11.02.2027 Algorithms 2,0 2. Semester', rec, '2027-03-01').retakes.length === 0);
// Electrical and Computer Engineering module as last exam: check by hand
r = verifyExamList(list.replace('15.02.2027 Networks 2,0', '15.02.2027 Signal Processing [EI0620] 2,0'), rec, '2027-03-01');
t('last exam is an EI module -> not verified', !r.verified && r.eiLast && /Electrical and Computer Engineering/.test(r.notes.join()));
r = verifyExamList(list.replace('03.02.2027 Analysis 2,3', '03.02.2027 Circuit Theory [EI0001] 2,3'), rec, '2027-03-01');
t('EI module earlier, last exam IN -> verified', r.verified && !r.eiLast);
r = verifyExamList(list + '\n30.00.2026 Discrete Structures - Wiederholungsprifung [INOO15] 3,0 8', rec, '2027-03-01');
t('retake word on a line with an unreadable date -> not verified', !r.verified && r.retakes.length === 1 && /date not readable/.test(r.notes.join()));
process.exit(fail ? 1 : 0);
