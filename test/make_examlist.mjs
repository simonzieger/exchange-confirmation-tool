// Example exam list screenshot (invented layout: header, name at the top right, table of exams)
import { chromium } from 'playwright-core';
const [out, name, rows] = [process.argv[2], process.argv[3], JSON.parse(process.argv[4])];
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await (await b.newContext({ viewport: { width: 1366, height: 680 } })).newPage();
await p.setContent(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{margin:0;font:14px Arial,Helvetica,sans-serif;color:#222;background:#fff}
.top{display:flex;justify-content:space-between;align-items:center;background:#e9edf2;padding:10px 24px;border-bottom:1px solid #c8d0da}
.top b{font-size:18px;color:#1f4e8c}
.user{font-size:14px;color:#333}
h1{font-size:20px;margin:22px 24px 6px;font-weight:600}
.sub{margin:0 24px 14px;color:#555}
table{border-collapse:collapse;margin:0 24px;width:calc(100% - 48px)}
th{background:#f3f5f8;text-align:left;padding:8px;border-bottom:2px solid #c8d0da;font-weight:600}
td{padding:8px;border-bottom:1px solid #e1e5ea}
</style></head><body>
<div class="top"><b>Campus portal</b><span class="user">${name} &nbsp;|&nbsp; Logout</span></div>
<h1>My exams</h1><div class="sub">Winter semester 2026/27 – all registered exams</div>
<table><tr><th>Date</th><th>Exam</th><th>Semester</th><th>Grade</th><th>ECTS</th></tr>
${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>W 2026/27</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join('')}
</table></body></html>`);
await p.screenshot({ path: out });
await b.close();
