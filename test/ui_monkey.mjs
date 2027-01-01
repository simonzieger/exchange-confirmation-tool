// Random clicks and keys in practice mode. After every step the state must be consistent.
// Usage: node test/ui_monkey.mjs [steps] [seed]
import { open } from './ui_lib.mjs';
const STEPS = +(process.argv[2] || 250); let seed = +(process.argv[3] || 5);
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return ((seed >>> 8) % 1000003) / 1000003; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const size = pick([{ width: 1440, height: 900 }, { width: 1280, height: 640 }, { width: 800, height: 900 }]);
const t = await open({ viewport: size }); const { page, expect } = t; await page.click('#btnPractice'); await t.idle();
page.on('download', (d) => d.cancel().catch(() => {})); page.on('filechooser', () => {});
const state = () => page.evaluate(() => window.__tool.entries.map((e) => [e.uid, window.__tool.cat(e), e.checked, !!(e.result && e.result.output), e.result && e.result.status, e.file && e.file.name]));
const log = []; const bad = [];
const keys = ['Enter', 'Enter', 'ArrowDown', 'ArrowUp', 'Control+z', 'Control+Shift+z', 'Escape', 'Tab', 'Control+f', 'Control+,'];
for (let i = 0; i < STEPS && !bad.length; i++) {
  let what = '';
  const before = await state();
  if (rnd() < 0.4) { what = pick(keys); await page.keyboard.press(what); }
  else {
    const scope = (await page.locator('dialog[open]').count()) ? 'dialog[open]' : (await page.locator('.menu, .pop').count()) ? '.menu, .pop' : 'body';
    const box = page.locator(scope).locator('button:visible:not(:disabled), summary:visible, select:visible, textarea:visible'); const n = await box.count(); if (!n) continue;
    const el = box.nth(Math.floor(rnd() * n)); what = ((await el.innerText({ timeout: 500 }).catch(() => '')) || await el.getAttribute('aria-label').catch(() => '') || '').slice(0, 40).replace(/\n/g, ' ');
    if (/End practice|Load…|Unlock/.test(what)) continue;
    const tag = await el.evaluate((x) => x.tagName).catch(() => ''); if (tag === 'TEXTAREA') await el.fill(pick(['', 'Reason one\nReason two', '- x'])).catch(() => {}); else await el.click({ timeout: 800, button: rnd() < 0.06 ? 'right' : 'left' }).catch(() => {});
  }
  log.push(what); await page.waitForTimeout(rnd() < 0.3 ? 420 : 30);
  if (!(await page.evaluate(() => !!document.querySelector('#main')))) bad.push('the page is gone');
  const now = await state();
  for (const e of now) {
    if (e[2] && !e[3]) bad.push(`entry ${e[0]} is approved without a PDF`);
    if (e[1] === 'approved' && !e[2]) bad.push(`entry ${e[0]} approved?`);
  }
  if (new Set(now.map((e) => e[0])).size !== now.length) bad.push('an entry is in the list twice');
  const newly = now.filter((e) => e[2] && !before.find((b) => b[0] === e[0])?.[2]); if (newly.length > 1 && !/z$|Undo|Redo|Fill|Save|Use|arrival|departure/i.test(what)) bad.push(`one step approved ${newly.length} entries`);
  const shown = await page.locator('#list .row').count(); const open_ = await page.evaluate(() => window.__tool.selected && !window.__tool.entries.includes(window.__tool.selected) && window.__tool.selected.record); if (open_) bad.push('the selected entry does not exist any more');
  void shown;
}
while (await page.locator('dialog[open]').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(80); }
await page.keyboard.press('Escape'); await t.idle().catch(() => bad.push('the tool never gets idle'));
for (let i = 0; i < 400 && await page.evaluate(() => { const b = document.querySelector('#btnMenu'); b.click(); const m = [...document.querySelectorAll('.menu button')][0]; const on = m && !m.disabled; if (on) m.click(); else b.click(); return on; }); i++) await page.waitForTimeout(8);
await t.idle(); const end = await state();
expect(!bad.length, `${STEPS} random steps, window ${size.width} (${bad.join('; ')})`); if (bad.length) console.log('   last steps:', log.slice(-15).join(' > '));
// a new signer or new settings fill in everything again and clear the undo list: deleted entries stay deleted then
const cleared = log.slice(Math.max(0, log.indexOf('Delete entry'))).some((x) => /^(Save|Team member|Responsible person)/.test(x));
if (end.length < 7) console.log('   steps:', log.join(' > '));
expect(end.length >= 7 || cleared, `after undoing everything the entries are back (${end.map((e) => e[1]).join(',')})`);
await t.end();
