import { marked } from 'marked';
import fs from 'fs';
const md = fs.readFileSync('docs/student-guide.md', 'utf8');
const body = marked.parse(md).replace(/<li>\[ \] /g, '<li>☐ ');
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Student guide – anchors</title>
<style>body{font:16px/1.6 "Segoe UI",system-ui,Arial,sans-serif;max-width:72ch;margin:48px auto;padding:0 24px;color:#1d2733}
h1{font-size:30px;line-height:1.15;letter-spacing:-.4px;margin:0 0 16px}h2{font-size:20px;margin:36px 0 8px;padding-top:14px;border-top:1px solid #1d2733}h3{font-size:16px;margin:22px 0 6px}
p,li{color:#3d4957}a{color:#1f5a99}
table{border-collapse:collapse;margin:10px 0 18px;width:100%;font-size:15px}th,td{border-bottom:1px solid #dde2e7;padding:7px 10px 7px 0;text-align:left;vertical-align:top}th{font-weight:600;color:#1d2733;border-bottom-color:#1d2733}
code{font:inherit;font-weight:600;color:#1d2733}ul{padding-left:22px}li{margin:4px 0}</style></head><body>
<p style="border-left:3px solid #a25a00;padding:2px 0 2px 14px;font-size:14px;color:#66727f;margin-bottom:36px">For staff: copy everything below this note into your web page, for example a Confluence page. Select all, copy, and paste it in the page editor.</p>
${body}</body></html>`;
fs.writeFileSync('docs/student-guide.html', html);
console.log('ok');
