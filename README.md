# CSV Cleaner

**Live:** https://my-csv-cleaner.vercel.app/

Your CSV is processed entirely in your browser. We never see your data. No account required.

## What is this?

CSV Cleaner is a free, browser-based tool that takes a messy CSV file and gives
you back a cleaned-up version — plus a visual report showing what changed.

Processing happens on your device: your file is never uploaded to a server.

No installation, no account, no command line. Just open the site, pick a
file, and see the results.

## How it works

```
Your browser
  pick CSV → size check → DuckDB-WASM: validate → clean → enrich (optional)
           → report + charts → download cleaned / enriched CSV
Nothing is uploaded. The page loads libraries from public CDNs and a public country list.
```

## Screenshots

The app supports both light and dark mode (see [step 1](#1-open-the-site) below).

### Landing page — choose a file

_These screenshots predate the browser-only version, which renamed the button from "Upload" to "Process"._

| View    | Light                                                        | Dark                                                      |
| ------- | ------------------------------------------------------------- | ------------------------------------------------------------ |
| Desktop | ![Landing page — light desktop](screenshots/light-desktop-0.png) | ![Landing page — dark desktop](screenshots/dark-desktop-0.png) |
| Mobile  | ![Landing page — light mobile](screenshots/light-mobile-0.png)   | ![Landing page — dark mobile](screenshots/dark-mobile-0.png)   |

### After processing — summary report and charts

| View    | Light                                                       | Dark                                                     |
| ------- | -------------------------------------------------------------- | ------------------------------------------------------------ |
| Desktop | ![Report view — light desktop](screenshots/light-desktop-1.png) | ![Report view — dark desktop](screenshots/dark-desktop-1.png) |
| Mobile  | ![Report view — light mobile](screenshots/light-mobile-1.png)   | ![Report view — dark mobile](screenshots/dark-mobile-1.png)   |

## What you get

When you process a CSV, the tool automatically:

1. **Checks your data for problems** — empty columns, mostly-empty columns,
   duplicate rows, and columns that look like they should be numbers or dates
   but have stray text in them.
2. **Cleans it up** — trims extra whitespace, fixes inconsistent date formats,
   lowercases email addresses, removes exact duplicate rows, and turns empty
   text into proper blanks.
3. **Enriches it (if it's about countries)** — if your file has a column with
   country names or country codes, the tool automatically looks each one up
   and adds region and ISO code information.
4. **Shows you a report** — row counts before and after cleaning, what got
   enriched, and easy-to-read charts.
5. **Lets you download the cleaned file** — one click to get the finished CSV,
   with only your original columns. If enrichment ran, a second button lets
   you download an enriched version with the added region/ISO columns.

You can process as many files as you like, one at a time.

## Step by Step

### 1. Open the site

Open the site in any web browser (Chrome, Safari, Firefox, Edge — no extensions
or sign-in needed).

The site automatically matches your device's light or dark mode setting — there's
no in-app switch, it just follows whatever your OS/browser is already set to.

### 2. Choose your CSV file

You'll see a dashed box in the middle of the page. Either:

- **Drag your CSV file** from your computer and drop it onto the box, or
- **Click the box** to open a file picker and select your CSV file.

Once a file is selected, the box turns green and shows the filename and size.

### 3. Click "Process"

The button becomes active once a file is selected. Click it. You'll see a
spinner and "Processing..." while the tool checks and cleans your file — this
usually takes a few seconds.

### 4. See your report

The page updates (no reload, no new tab) to show:

- A **status badge** (Done)
- A **summary table**: filename, row counts before/after, which columns got
  enriched, how many rows were skipped
- **Validation findings**, if any were found — for example a duplicate-row
  count or an empty column — shown as extra rows in the summary table (in red
  for more serious issues, amber for minor ones). Your file still gets
  cleaned even when findings are present; the findings are just there to tell
  you what was found and (where applicable) fixed.
- **Two charts**: one comparing row counts before and after cleaning, and one
  showing what percentage of rows were successfully enriched (if applicable)
- A **"Download Cleaned CSV" button** — click it to save the finished file to
  your computer, with only the columns from your original file
- A **"Download Enriched CSV" button**, shown only if country enrichment ran
  — the same file plus the added region and ISO code columns

### 5. If something goes wrong

A red error message appears on the same page only if something genuinely
prevents processing — for example the file is over the size limit or can't be
read as a CSV. Data-quality issues in your CSV (duplicate rows, an empty
column, and so on) do **not** stop processing — they're cleaned where possible
and shown as findings in the report instead (see step 4). The Process button
becomes available again after either outcome so you can try another file.

### 6. Process another file

No need to reload the page. Just select a new file and click Process again.

## What kind of CSV file works best?

Any CSV works — there's no required column names or fixed format, and the
tool always tries to clean and process your file rather than rejecting it
outright. A few things to know:

- **Completely empty columns** (every row blank) are flagged as a finding in
  your report, but your file still gets processed — the empty column just
  stays empty in the cleaned output.
- **Fully duplicate rows** (two or more rows identical in every column) are
  automatically removed during cleaning, and the report tells you how many
  duplicate rows were found and removed.
- **Country enrichment** only happens automatically if one of your columns is
  named something like `country`, `country_name`, `country_code`, `iso_code`,
  `iso2`, or `iso3` and contains country names or ISO codes.
- Files up to **100 MB** are supported. Larger files are rejected with a
  message suggesting you split the file. Big files take longer to process
  because everything runs on your device.

## Privacy

Your file is read and processed on your device and is never uploaded. To work,
this page loads open-source libraries from public CDNs and a public country
list, and counts page visits anonymously. None of these receive your file.
Results stay in this tab; refreshing the page clears them.

Page-view counting uses GoatCounter, which counts page views only. No CSV
contents, file names, or values derived from them are ever sent.

## Run it locally

```
npm install
npm run dev
```

Other commands:

```
npm test                                          # unit tests (Node DuckDB)
npx playwright install chromium && npm run test:e2e   # browser smoke tests
npm run build                                     # production build into dist/
npm run preview                                   # serve the production build
```

The end-to-end tests need internet access for the CDNs. To run the smoke tests
against a deployed site: `PLAYWRIGHT_BASE_URL=<url> npx playwright test`.

No environment variables are needed.

## Deploy

CSV Cleaner is a static site. Deploy it on Vercel with the Vite preset (build
command `npm run build`, output directory `dist`). No environment variables
are needed.

`vercel.json` sets the install command to `npm ci --ignore-scripts`. Without
it, Vercel compiles the Node DuckDB package (used only by the unit tests) from
source and exceeds the 45-minute build limit.

## Questions or issues?

This is a demo project. If something doesn't work as described above, the
underlying code and technical documentation are in this repository's
[Flow&Setup](docs/FLOW_SETUP.md).
