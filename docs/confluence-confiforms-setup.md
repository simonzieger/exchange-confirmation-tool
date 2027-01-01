# Example setup: Confluence + ConfiForms

This describes one way to build the web form with Confluence (Data Center) and the ConfiForms app. Any other form tool with a CSV export works too. Test the exact rule syntax in a test space before you go live.

## 1. Page and form

- One page, for example "Confirmation of Arrival / Departure / Stay".
- At the top: the student guide (`docs/student-guide.md`, or the HTML version from `npm run guide`, copied into the page) and the example PDFs as attachments.
- Below: **one** ConfiForms form definition, for example `confirmations`.

### Form definition settings

- **Turn on secure storage for attachments.** Without it, every logged-in user can see all uploads on the page. With it, ConfiForms stores the attachments on a separate, restricted sub-page. Check with a normal student account that nobody can open other people's uploads.
- **"Bypass attachment upload permission"**, so that students can upload without edit rights on the page. Test it.
- **Form admins:** your team. Only they see all entries and change status, reason and signed PDF.

## 2. Fields

| Field name | Label | Type | Required | Note |
|---|---|---|---|---|
| `requestType` | Request type | Radio | yes | `Arrival`, `Departure / Stay`, `Arrival and departure (one document)` |
| `lastName` | Family name / surname | Text | yes | |
| `firstName` | First name(s) | Text | yes | |
| `studentId` | Student number | Text | yes | |
| `homeId` | Student ID at home university | Text | no | for `#HOMEID#` |
| `email` | Email address for the signed form | Email | yes | prefill with the user's email |
| `homeUni` | Your home university | Dropdown + free text | yes | |
| `country` | Country of your home university | Dropdown | yes | |
| `programme` | Study programme | Text | no | for `#PROGRAMME#` |
| `semester` | Duration of stay | Dropdown | yes | |
| `acadYear` | Academic year | Dropdown | yes | |
| `arrival` | Arrival date (first academic activity) | Date | for arrival and both | |
| `departure` | Departure date (last academic activity) | Date | for departure | for "both" only after the stay |
| `expDeparture` | Expected departure date (only if your form asks for it) | Date | no | for `#EXPDEPARTURE#` |
| `formSheet` | Form sheet (PDF with anchors) | File | yes | accept `application/pdf` only |
| `comment` | Your comment | Text area | no | |
| `status` | Status | Dropdown | – | `New`, `Rejected`, `Arrival part signed`, `Signed`. Admins only, default `New` |
| `reason` | Reason | Text area | – | admins only; paste the reasons from the tool |
| `signedPdf` | Signed document | File | – | admins only |

## 3. Rules (Field Definition Rules)

- **Show / hide** fields depending on `requestType`.
- **Validation: dates in the future.** ConfiForms can block these already when the student submits. Examples (check the syntax):
  - error if `arrival:>[entry._today]`: "Your arrival date is in the future. Please submit on or after your first academic activity."
  - error if `requestType:Departure AND departure:>[entry._today]`
  - error if `departure:<[entry.arrival]`: "Departure is before arrival."
- The tool checks the same rules again.

## 4. Students edit their entry instead of uploading again

- A TableView / ListView shows each student **only their own entries** (filter on the owner) with an edit control. Non-admins cannot edit entries of other users.
- Allow editing only while `status` is `New`, `Rejected` or `Arrival part signed`.
- When a student edits an entry, set `status` back to `New` (IFTTT on modification, condition: the editor is not an admin). Test it.

## 5. Automatic emails (IFTTT)

| Trigger | Condition | Email to the student |
|---|---|---|
| on created | – | "We received your request." |
| on modified | `status:Rejected` | the reasons from `reason`, plus: "Please edit your entry and upload a corrected PDF." |
| on modified | `status:Arrival part signed` | signed PDF attached, plus: "After your last academic activity, edit your entry, enter your departure date and upload exactly this PDF." |
| on modified | `status:Signed` | signed PDF attached |

To attach the file, put a ConfiForms Field macro that points to `signedPdf` into the body of the IFTTT macro that sends the email.

## 6. Team workflow

1. Export the entries as CSV and download the PDFs, one by one or as a ZIP file.
2. Drop both into the tool. It matches PDFs to entries by file name. Entries with the status `Signed` are left out, and entries with the status `Rejected` until the student has corrected them. Assign the rest by hand.
3. The tool fills in every form by itself. Review each one and press Enter to approve it, then *Save PDFs*.
4. Turn on *Settings → Emails → Save email drafts with the PDFs*: the ZIP then has one Outlook draft for each student, with the signed PDF or the reasons. Check and send them.
5. Set the `status` of every entry: `Signed`, `Arrival part signed` or `Rejected`. Without the status, the same entries come back in the next export.

## 7. Things to test

- **Open the page without a login** (private window). Nobody may see other entries there. "Only own records" needs a login, so restrict the page to logged-in users.
- **How the team downloads all PDFs at once.** The tool accepts the ZIP of "Download all" as it is. Older files in it do no harm: exact file names are matched first. With secure storage, ConfiForms creates one storage page (`storage_…`) per entry. Confluence can download all attachments of one page as a ZIP, but not of many pages. Without secure storage, all uploads are on the page with the form definition. That page must then be restricted to the team. Test if students can still submit and upload in this case.
- What the CSV export writes into the file field column (file name, ID or link). Automatic matching depends on it.
- What happens when two students upload files with the same name.
- Secure storage permissions with a normal student account.
- The date format of the export. The tool reads `YYYY-MM-DD`, `DD.MM.YYYY`, `DD/MM/YYYY`, "12 Oct 2026" and timestamps. `MM/DD/YYYY` is recognised when one day is later than the 12th. A date that it cannot read goes to *Needs your help*, never to the student.
- A deletion period for entries and attachments, agreed with your data protection officer.
