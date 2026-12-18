# Advisement

A student planning app for California State University, Northridge’s **Computer Science BS, 2026–27 catalog year**. It includes an eight-semester degree roadmap, prerequisite and corequisite checks, a GE and campus requirement checklist, and a PDF import for CSUN Degree Progress Reports (DPRs).

## Run locally

Install Node.js 24 or newer and Poppler’s `pdftotext`. On Debian or Ubuntu the package is `poppler-utils`. On macOS it is `poppler` in Homebrew. Confirm `pdftotext -v` works from your terminal.

```sh
npm ci
npm start
```

Open <http://127.0.0.1:3000>. Express serves the plain HTML, CSS, and JavaScript front end and the API. SQLite stores plans in `data/advisement.sqlite` by default. Set `PORT`, `HOST`, or `DB_PATH` to override the port, bind address, or database file. The default bind address is loopback.

Run `npm test` to check prerequisite and corequisite logic, GE links, DPR parsing, and the upload-to-save API using a synthetic PDF. Tests require `pdftotext`.

## Use the planner

1. Open **Import DPR** and upload a text-based CSUN DPR PDF up to 5 MB. Review the detected courses before saving. Letter grades with earned units are selected for review. Other credit types may need manual confirmation. Select any courses you are currently taking from the separate IP list. Future planned courses can also appear as IP in a DPR.
2. Open **Courses & prerequisites** to record more completions, mark current classes, or assign courses to semesters. Prerequisites must be completed in an earlier semester. Paired lectures and labs can share a semester.
3. Open **General education** to confirm areas satisfied by outside credit, substitutions, or courses outside the planner. Roadmap-linked courses satisfy their GE areas automatically. Use the same page to record approved senior elective units from courses outside the built-in list.
4. Review the next-semester suggestions on **Overview**, adjust the unit target, and add the suggested courses to a roadmap term. A suggested GE area is a slot to fill with an approved class. Suggestions assume any courses you marked in progress will be completed successfully.

## Catalog and data scope

The [CSUN 2025–Present four-year roadmap](https://catalog.csun.edu/resource/road-map/2025/computer-science-2025/) lists the 2026 Computer Science BS catalog and is the source for the semester sequence, 120-unit degree target, required course choices, and GE mapping. The app includes examples of senior electives and planning estimates for course-level prerequisites. Consult the [official program catalog](https://catalog.csun.edu/academics/comp/programs/bs-computer-science/) and your DPR to verify elective approval, grade minimums, placement, enrollment restrictions, residency, exceptions, and class availability before enrolling. The app does not calculate a graduation audit or OCR scanned PDFs.

Uploaded PDFs are processed in memory. SQLite stores only the selected course IDs, plan terms, requirement selections, and unit settings. A random key stored in your current browser gives access to that plan. Clearing browser storage loses access to it. This is a local development app with no campus sign-in.
