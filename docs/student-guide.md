# Confirmation of Arrival / Departure / Stay – How to submit your form

> Template for the page that students see. Replace the parts in [square brackets].

We sign the confirmation form of your home university. We fill in the data for you, so please **do not fill in the form yourself**. Instead, type short codes called **anchors** into the form. The anchors show us where each piece of information goes. Our system then fills in your data from this web form, adds the dates, the stamp and the signature, and sends you the signed PDF.

## Before you start

- **Arrival** is the day of your first academic activity at [host university] (for example orientation week, language course or welcome event). It is not the day you arrive in the city.
- **Departure** is the day of your last academic activity at [host university] (for example your last exam or the end of your thesis). It is not the day you leave the city.
- **We never sign in advance.** We sign only on or after the date that we confirm. Requests with dates in the future are rejected automatically.
- Get the form from your **home university**. We do not provide our own form. The form must be in English or German.

## Step 1 – Type anchors instead of your data

Type the anchor exactly where the information belongs: on the line, in the box or in the table cell. Leave everything else in these places empty.

**About you** (taken from your web form entry)

| Anchor | What we fill in |
|---|---|
| `#FULLNAME#` | Your full name. If the form has separate fields, use `#FIRSTNAME#` and `#LASTNAME#`. |
| `#STUDENTID#` | Your student number at [host university] |
| `#HOMEID#` | Your student ID at your home university |
| `#EMAIL#` | Your email address |
| `#HOMEUNI#` | Your home university |
| `#COUNTRY#` | Country of your home university |
| `#PROGRAMME#` | Your study programme |
| `#SEMESTER#` | Duration of your stay (semester) |
| `#ACADYEAR#` | Academic year |

**Dates**

| Anchor | What we fill in |
|---|---|
| `#ARRIVAL#` | Your arrival date (first academic activity) |
| `#DEPARTURE#` | Your departure date (last academic activity) |
| `#EXPDEPARTURE#` | Your *expected* end of stay. Use this only on arrival forms that ask for it. |

**Our part** (please also anchor these – do not fill them in yourself)

| Anchor | What we fill in |
|---|---|
| `#HOSTUNI#` | Name of [host university] |
| `#ERASMUS#` | Erasmus code of [host university] |
| `#FACULTY#` | School / department |
| `#ADDRESS#` | Address of our office |
| `#CONTACT#` | Our email address |
| `#PHONE#` | Our phone number |
| `#PLACE#` | Place of signature |
| `#DATE#` | Date of signature |
| `#SIGNER#` | Name of the person who signs |
| `#POSITION#` | Position of the person who signs |
| `#STAMP#` | Stamp and signature |

**Checkboxes**

| Anchor | What we fill in |
|---|---|
| `#X#` | A cross in a checkbox, for example "Studies" or "Traineeship". Type it at the box that applies to you. We write an X there. |

**Always required:** your name, `#DATE#` and `#STAMP#`. For an arrival also `#ARRIVAL#`, for a departure also `#DEPARTURE#`.

If your form asks for something that is **not** in these lists (for example "purpose of stay"), fill it in yourself.

### Rules for anchors

1. Every anchor starts **and** ends with `#`, for example `#LASTNAME#`. Do not add spaces.
2. Anchors must be **typed on the computer**. Handwritten anchors do not work.
3. Every field that asks for one of the values above needs its anchor, also when the field appears twice.
4. If you use an anchor, the value must be in your web form entry. Example: if you type `#HOMEID#`, enter your home student ID in the web form.

### Special cases

**Something is already filled in.** Sometimes your home university already printed your name or its own data on the form. Do not delete it. Add the anchor with `:FILLED` next to it, for example `#HOMEUNI:FILLED#`. We then know that this field is complete and we write nothing there.

**Your form has an arrival part and a departure part, each with its own signature.** Add `:ARR` to the date and stamp of the arrival part and `:DEP` to the date and stamp of the departure part:

- Arrival part: `#ARRIVAL#` … `#DATE:ARR#` … `#STAMP:ARR#`
- Departure part: `#DEPARTURE#` … `#DATE:DEP#` … `#STAMP:DEP#`

Choose "Arrival and departure (one document)" in the web form. We sign the arrival part first and send you the PDF. **After your last academic activity**, edit your entry, enter your departure date, add the screenshot of your exam list and upload exactly the PDF that we sent you. Do not change it. You do not need a new self-check code for it: leave the code as it is. We then sign the departure part.

**Your form has checkboxes** (for example "Studies" or "Traineeship"). Type `#X#` at the box that applies to you: replace the empty box ☐ with `#X#`, or type it directly on the box. We write an X there. Do not tick the box yourself. Your PDF has real checkboxes that you can click? Then click the correct box yourself. In a form with an arrival part and a departure part, use `#X:ARR#` or `#X:DEP#`.

**A field is too short for the anchor, or it accepts only a date.** Leave the field empty. Put the anchor on top of it with the "Add text" function of your PDF viewer. In a narrow table cell, use a smaller font size: an anchor must stay on one line.

**Your scan is sideways or upside down.** Turn the page upright first and save the PDF (scanner app, Adobe Acrobat Reader, Preview on a Mac). Then type the anchors.

**You really cannot add anchors** (for example, the PDF is protected and your home university has no editable version). Upload the form without anchors, tick "I could not add anchors" in the web form and tell us why. We then fill it in by hand. This takes longer.

**Your form has only one signature for the whole stay** (for example "from … to …"). We can sign it only after your last academic activity. Submit it then, as a confirmation of departure / stay.

## Step 2 – How to type anchors (free tools)

| Your document | How to add anchors |
|---|---|
| PDF with form fields (you can click into the fields) | Click into the field and type the anchor, then save. Any PDF viewer works, for example Adobe Acrobat Reader, Firefox, Microsoft Edge or Preview on a Mac. |
| PDF without form fields, or a scan | Use the "Add text" function of a free PDF viewer: Adobe Acrobat Reader ("Fill & Sign"), Firefox, Microsoft Edge, or Preview on a Mac ("Tools" → "Annotate" → "Text"). Click at the right place, type the anchor, save. |
| Your home university sent a Word file | Type the anchors into the Word file (Word, LibreOffice or Google Docs all work). Then save or export it **as PDF**. Upload only the PDF. |

Do not protect the PDF with a password.

## Step 3 – Check and upload

**Use the Anchor Self-Check.** Download it from the web form page, open it in your browser and drop your PDF into it. It shows at once what is missing or misspelled, and how your form will look after we fill it in. Your PDF stays on your computer. The box **“For the web form”** shows everything you need: your **self-check code** (for example `SC-7K3M-Q9XA`) and, for a departure, your departure date – each with a Copy button. When it says **“Ready – you can submit”**, fill in the web form. Without the code you cannot submit. The code belongs to exactly this PDF: if you change or save the PDF again, check it again.

Also check:

- [ ] All anchors are visible and upright in the saved file.
- [ ] Each anchor has a `#` at the start and at the end.
- [ ] Your name, `#DATE#` and `#STAMP#` are there, plus `#ARRIVAL#` and/or `#DEPARTURE#`.
- [ ] Our part has anchors too, and you did not sign or date it yourself.
- [ ] The file is a PDF named `Familyname_Firstname.pdf`, for example `Rossi_Giulia.pdf`.

**Departure / stay: your exam list screenshot.** Open your exam list in TUMonline, show all exams of your stay with your name at the top right, and take a screenshot of the whole browser window (Windows: `Windows + Shift + S`, Mac: `Cmd + Shift + 4`). Save it as `Familyname_Firstname_exams.png`. Check it in the self-check (step 3 there): it shows the date of your last regular exam. If your last activity was this exam, enter exactly this date as your departure date. A retake does not count as your last academic activity. Thesis or seminar paper submitted after the end of the semester? Enter 31 March (winter semester) or 30 September (summer semester / academic year).

Then fill in the web form below and upload your files.

## What happens next

- **We check your PDF automatically.** If an anchor is missing or a date is in the future, you receive an email with the exact reason. **Edit your existing entry** and upload a corrected PDF. Please do not create a new entry.
- **If everything is correct**, we fill in the form, sign and stamp it, and send you the signed PDF by email. The PDF is protected against changes.
- Make sure that your email address is correct.

## Questions

Please write to [office email address].
