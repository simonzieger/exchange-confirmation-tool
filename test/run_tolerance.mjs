// small mistakes in anchors are corrected and marked; unclear ones are not
import { parseAnchors } from '../src/core.js';
let fail = 0;
const t = (name, text, want) => {
  const got = parseAnchors(text).map((a) => `${a.key}${a.mods.length ? ':' + a.mods.join(':') : ''}${a.fixed ? '*' : ''}`).join(' ');
  const ok = got === want; if (!ok) fail++;
  console.log(ok ? 'PASS' : 'FAIL', name, '->', JSON.stringify(got));
};
t('exact', '#LASTNAME# #ARRIVAL#', 'LASTNAME ARRIVAL');
t('letter missing', '#LASNAME#', 'LASTNAME*');
t('letters swapped', '#ARRIAVL#', 'ARRIVAL*');
t('long word, two mistakes', '#DEPATRURE#', 'DEPARTURE*');
t('alias', '#ARRIVALDATE# #NAME#', 'ARRIVAL FULLNAME');
t('modifier typo', '#STAMP:DPE#', 'STAMP:DEP*');
t('missing # at the end', 'Arrival: #ARRIVAL, Date: #DATE#', 'ARRIVAL* DATE');
t('missing # at the end of the text', 'Stamp: #STAMP', 'STAMP*');
t('unclear stays unknown', '#ABCDEF#', 'ABCDEF');
t('short words are not guessed', '#DAT#', 'DAT');
t('normal text with # is no anchor', 'Room #12, item #3', '');
t('unknown word after # is no anchor', 'see #hashtag here', '');
t('checkbox', '#X# Studies #x# no', 'X X');
process.exit(fail ? 1 : 0);
