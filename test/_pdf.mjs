import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.goto('file:///home/claude/pdf/vorlage.html'); await p.waitForTimeout(500);
await p.pdf({ path: '/home/claude/pdf/Confirmations_mit_Ankern_Entscheidungsvorlage.pdf', format: 'A4', printBackground: true, preferCSSPageSize: true,
  displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: '<div style="font-size:8px;color:#888;width:100%;text-align:center;font-family:Arial">Seite <span class="pageNumber"></span> von <span class="totalPages"></span></div>' });
await b.close();
