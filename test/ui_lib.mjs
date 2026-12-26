// Shared helpers of the browser tests for the staff tool
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';

export const stamp = 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64');
export const base = { hostUni: 'Example Host University', erasmus: 'D EXAMPLE01', faculty: 'Faculty of Informatics', contact: 'incoming@example.edu', place: 'Example City', address: 'Example Street 1, 12345 Example City', stampDataUrl: stamp, ownerPassword: 'test-owner-pw',
  profiles: [{ label: 'Responsible person', name: 'Responsible Person', position: 'Exchange Coordinator', pp: false }, { label: 'Team member (p.p.)', name: 'Responsible Person', position: 'Exchange Coordinator', pp: true }] };
export async function open(opts = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...opts })).newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  await page.goto('file://' + path.resolve('dist/confirmation-tool.html'));
  await page.waitForSelector('#start h1');
  let fail = 0;
  return {
    browser, page, errors,
    expect: (cond, msg) => { if (!cond) fail++; console.log(cond ? 'PASS' : 'FAIL', msg); },
    use: (settings, date) => page.evaluate(([s, d]) => { window.__tool.settings = { ...window.__tool.settings, ...s }; if (d) window.__tool.date = d; }, [settings, date]),
    idle: async () => { await page.waitForTimeout(150); await page.waitForFunction(() => window.__tool.idle, null, { timeout: 180000 }); await page.waitForTimeout(500); },
    cats: () => page.evaluate(() => Object.fromEntries(window.__tool.entries.map((e) => [e.record.lastName, window.__tool.cat(e)]))),
    shot: (n) => page.screenshot({ path: `test/shots/${n}.png` }),
    save: async (file) => { const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnZip')]); await dl.saveAs(file); return fs.statSync(file).size; },
    end: async () => { console.log('errors', errors); await browser.close(); process.exit(fail || errors.length ? 1 : 0); },
  };
}
