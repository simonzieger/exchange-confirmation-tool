# Exchange Confirmation Tool

An offline tool for international offices that sign *Confirmation of Arrival / Departure / Stay* forms for exchange students.

Every home university sends its own form. Instead of filling in each form by hand, students type short **anchors** such as `#FULLNAME#`, `#ARRIVAL#` or `#STAMP#` where the information belongs. Then they upload the PDF together with a web form. The tool checks the anchors, fills in the data from the web form export, adds the date, the stamp with signature and (optionally) a real digital signature, and shows each result for review.

- **One HTML file.** No installation, no server. Open `dist/confirmation-tool.html` in Edge, Chrome or Firefox.
- **Offline and private.** A Content Security Policy blocks all network access. Student data never leaves the computer.
- **Runs on old laptops.** No AI model, no GPU: anchors make the job deterministic.

## Features

- Detects anchors in page text (Word → PDF), in PDF form fields and in text boxes added with free PDF viewers (Edge, Firefox, Acrobat Reader, macOS Preview), also on scanned forms.
- Automatic rejection with a clear reason for the student: missing or misspelled anchors, missing data, dates in the future, departure before arrival, arrival before the semester start or dates after the semester end (configurable start dates for winter and summer semester; "academic year" covers both), a departure without proof of the last exam (optional), or a single signature for a stay that has not ended yet.
- `:FILLED` for fields that are already filled in, `:ARR` / `:DEP` for forms with separate arrival and departure parts. The arrival part is signed first. After the stay, the same PDF is completed.
- Fits values into table cells and next to punctuation, chooses a stamp position that covers as little text as possible, and adds "p.p." for people who sign on behalf of someone else.
- Unicode names (for example Łukasz, Ğür) with an embedded font.
- Output: digitally signed PDF (PKCS#7 detached, SHA-256, from a `.p12` / `.pfx` certificate) **or** a PDF locked with an owner password (AES-256).
- Review screen with all written values marked. Results as a ZIP file plus `results.csv`.

## Quick start

1. Open `dist/confirmation-tool.html`.
2. **Settings:** enter your institution's data, add signer profiles and upload the stamp image (PNG with transparent background, signature inside the image). Set an owner password. Use *Export settings* to keep a backup. The file contains the stamp and the password, so store it safely.
3. Optional: **Certificates** → choose your `.p12` / `.pfx` → password → *Use*. The certificate stays only in the open tab and is never stored.
4. Drop the CSV export of your web form and the uploaded PDFs, then click **Check and fill all**.
5. Review each document, mark it as checked, and download the ZIP.

To try it, use `test/fixtures/export.csv`, the PDFs in `test/fixtures/` and `test/fixtures/sample_stamp.png`. Set the processing date to 2026-12-10.

## Anchors

| Group | Anchors |
|---|---|
| Student (from the web form) | `#FULLNAME#` or `#FIRSTNAME#` + `#LASTNAME#`, `#STUDENTID#`, `#HOMEID#`, `#EMAIL#`, `#HOMEUNI#`, `#COUNTRY#`, `#PROGRAMME#`, `#SEMESTER#`, `#ACADYEAR#` |
| Dates | `#ARRIVAL#`, `#DEPARTURE#`, `#EXPDEPARTURE#` (expected end, may be in the future), `#DATE#` (date of signature) |
| Host university (settings) | `#HOSTUNI#`, `#ERASMUS#`, `#FACULTY#`, `#ADDRESS#`, `#CONTACT#`, `#PHONE#`, `#PLACE#`, `#SIGNER#`, `#POSITION#`, `#STAMP#` |
| Options | `#KEY:FILLED#` (already filled), `#KEY:ARR#` / `#KEY:DEP#` (arrival / departure part) |

Always required: the name, `#DATE#` and `#STAMP#`, plus `#ARRIVAL#` and/or `#DEPARTURE#`. A template for the student page is in [`docs/student-guide.md`](docs/student-guide.md). Example PDFs are in [`examples/`](examples/).

## Web form

Any form tool that exports CSV works. The column mapping is guessed and can be changed in the tool. [`docs/confluence-confiforms-setup.md`](docs/confluence-confiforms-setup.md) describes a setup with Confluence and ConfiForms.

## Limits

- For PDFs without form fields, the tool cannot know whether every field of the form has an anchor. The visual review stays necessary.
- Covered anchors remain invisible in the PDF text layer (they can be found with Ctrl+F).
- Long values are made smaller, not wrapped.
- Trust in the digital signature depends on the certificate authority. There is no timestamp server: the signing time is the computer's clock.
- After the departure part is added, the document has one new signature for the whole document. The signature time of the arrival part is not kept.
- Without a certificate, the lock is a permission lock only.

## Development

```sh
npm install
npm run build      # dist/confirmation-tool.html
npm run cert       # self-signed test certificate in test/cert (password: test123)
npm test           # core tests (Node)
npm run test:ui    # browser tests (needs Chrome; set CHROME=/path/to/chrome)
npm run fixtures   # rebuild test PDFs (needs Python, python-docx, LibreOffice, poppler)
```

Code: `src/core.js` (detection, checks, filling, signing; runs in Node and in the browser) and `src/app.js` (user interface). `build.mjs` bundles everything with the PDF.js worker and the font into one HTML file.

## License

MIT, see [LICENSE](LICENSE). The built file contains third-party software and a font, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
