# Exchange Confirmation Tool

An offline tool for international offices that sign *Confirmation of Arrival / Departure / Stay* forms for exchange students.

Every home university sends its own form. Instead of filling in each form by hand, students type short **anchors** such as `#FULLNAME#`, `#ARRIVAL#` or `#STAMP#` where the information belongs. Then they upload the PDF together with a web form. The tool checks the anchors, fills in the data from the web form export, adds the date, the stamp with signature and (optionally) a real digital signature, and shows each result for review.

- **One HTML file.** No installation, no server. Open `dist/confirmation-tool.html` in Edge, Chrome or Firefox.
- **Offline and private.** A Content Security Policy blocks all network access. Student data never leaves the computer.
- **Runs on old laptops.** No AI model, no GPU: anchors make the job deterministic.
- **Automatic check.** Optional: a document is marked as checked without review when nothing is to note and, for arrival, the first activity is one of the choices of the web form; for departure, the exam list screenshot – read offline with Tesseract OCR inside the HTML file – shows the family name and a last exam date that fits the departure date. Anything unclear stays for a person; OCR never rejects a student.
- **Several departments.** One web form for several departments (column "Department at TUM"). With a department in the settings, the tool loads only that team's entries. Modules of Electrical and Computer Engineering (EI…) hold retakes with the next semester's regular exams, so an EI module as last exam is always checked by hand.
- **Retakes.** A retake is never the last academic activity. Exam lines with a word like "Wiederholung", "retake", "2. Termin" or a date in the retake period (computed from the TUM lecture start: Monday two weeks before until the Saturday of the first lecture week, as in the official periods 2026/27; add new lecture starts from the president's circular once a year) go to "Check by hand".
- **File names.** Optional rule: form `Familyname_Firstname.pdf`, screenshot `Familyname_Firstname_exams.png` (any `text_text` with the right ending). The self-check gives no code without the right name; the tool rejects other names.
- **Locked PDFs.** With a certificate the signature is a *certification* signature (DocMDP, level 2): PDF viewers block changes to the content; only filling form fields and adding further signatures stay possible, and any other change makes the certification invalid. Without a certificate the PDF is locked with an owner password (AES-256) – a weaker lock that PDF tools can remove.
- **Outlook drafts.** Optional: the ZIP gets one `.eml` file per student (signed PDF attached, or the rejection reasons). Double-click: Outlook opens it as an unsent draft.
- **Self-check for students.** `dist/self-check.html` runs the same checks in the student's browser, with example data, before the upload. Fewer rejections, fewer emails.

## Features

- Detects anchors in page text (Word → PDF), in PDF form fields and in text boxes added with free PDF viewers (Edge, Firefox, Acrobat Reader, macOS Preview), also on scanned forms.
- Automatic rejection with a clear reason for the student: missing or misspelled anchors, missing data, dates in the future, departure before arrival, arrival before the semester start or dates after the semester end (configurable start dates for winter and summer semester; "academic year" covers both), a departure without proof of the last exam (optional), or a single signature for a stay that has not ended yet.
- Small mistakes are tolerated: a clear typo in an anchor name (`#LASNAME#`) or a missing `#` at the end (`#ARRIVAL`) is read correctly and marked for review. Unclear cases are still rejected.
- Escape hatch: if the web form says the student could not add anchors, the entry is shown as *By hand – no anchors* with the reason, not rejected.
- `#X#` for checkboxes: the student types it at the box that applies, the tool writes an X. Real checkboxes in fillable PDFs are ticked by the student and kept; the review lists them.
- `:FILLED` for fields that are already filled in, `:ARR` / `:DEP` for forms with separate arrival and departure parts. The arrival part is signed first. After the stay, the same PDF is completed.
- Fits values into table cells and next to punctuation, chooses a stamp position that covers as little text as possible, and adds "p.p." for people who sign on behalf of someone else.
- Unicode names (for example Łukasz, Ğür) with an embedded font.
- Output: **digitally signed PDF** (PKCS#7 detached, SHA-256, from your personal `.p12` / `.pfx` certificate). Optional setting to refuse processing without a certificate. Fallback without certificate: PDF locked with an owner password (AES-256).
- Review screen with all written values marked: go through the documents one after the other (**Enter** = checked, next; **←/→** = previous/next). Lists by status (to review, checked, rejected, staff action), search, and a ZIP file with the PDFs, `results.csv` and optional Outlook email drafts.
- Easy setup: a checklist shows what is missing; a team imports one settings file and is ready.

## Student self-check

`dist/self-check.html` is a second single HTML file for students. They choose the request type, drop their PDF, and see at once which anchors are missing or misspelled, plus a preview of the filled form with example data. The box **For the web form** collects everything the student needs: the **self-check code** (e.g. `SC-7K3M-Q9XA`, computed from exactly this file and request type), and for a departure the date of the last regular exam, read from the exam list screenshot – each with a Copy button. With *Require self-check code* in the settings, the staff tool rejects PDFs whose code is missing or does not match – so every upload has really passed the self-check. It uses the same checking code as the staff tool and works offline; the PDF never leaves the student's computer. Offer it as a download on your web form page.

## Quick start

1. Open `dist/confirmation-tool.html` in Edge, Chrome or Firefox.
2. **Set up** (the checklist at the top shows what is missing): import your team's settings file, or open **Settings** and enter your institution's data, the signer profiles and the stamp image (PNG with transparent background, signature inside the image). Turn on **Require a digital signature**. *Import / export* keeps a backup (it contains the stamp and the owner password, so store it safely).
3. **Certificate:** choose your personal certificate (`.p12` / `.pfx`), enter its password, click *Use*. Every finished PDF is then **digitally signed and certified** (PKCS#7 detached, SHA-256, DocMDP): PDF readers show who signed it and block changes, and any change makes the signature visibly invalid. The certificate and its password stay only in the open tab and are never stored – after reloading the page, choose them again.
4. Drop everything at once – the CSV export, the uploaded PDFs and the exam list screenshots – anywhere on the page, then click **Check and fill all**.
5. Click **Review**: check each document, press **Enter** for the next one, then download the ZIP.

**Without a certificate** (fallback): untick *Require digital signature* and set an owner password. The PDFs are then only locked with the owner password (AES-256): everyone can open and print, changes need the password. This is a permission lock, not a signature.

**To try it:** use `test/fixtures/export.csv`, the PDFs in `test/fixtures/` and `test/fixtures/sample_stamp.png`, and set the processing date to 2026-12-10. For a test signature, create a self-signed test certificate with `npm run cert` (`test/cert/test.p12`, password `test123`). PDF readers show it as "not trusted" – that is expected for a test certificate.

## Anchors

| Group | Anchors |
|---|---|
| Student (from the web form) | `#FULLNAME#` or `#FIRSTNAME#` + `#LASTNAME#`, `#STUDENTID#`, `#HOMEID#`, `#EMAIL#`, `#HOMEUNI#`, `#COUNTRY#`, `#PROGRAMME#`, `#SEMESTER#`, `#ACADYEAR#` |
| Dates | `#ARRIVAL#`, `#DEPARTURE#`, `#EXPDEPARTURE#` (expected end, may be in the future), `#DATE#` (date of signature) |
| Host university (settings) | `#HOSTUNI#`, `#ERASMUS#`, `#FACULTY#`, `#ADDRESS#`, `#CONTACT#`, `#PHONE#`, `#PLACE#`, `#SIGNER#`, `#POSITION#`, `#STAMP#` |
| Checkboxes | `#X#` (the tool writes an X there; the student types it at the box that applies) |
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
