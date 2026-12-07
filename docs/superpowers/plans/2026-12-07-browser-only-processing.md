# Browser-Only Processing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the CSV Cleaner pipeline (validate → clean → enrich → report → download) into the browser on DuckDB-WASM and remove the Hono server and Postgres, so the landing page can truthfully say "Your CSV is processed entirely in your browser. We never see your data. No account required."

**Architecture:** A static Vite + TypeScript site. Each pipeline step runs SQL through a small `SqlRunner` interface. In the browser it's backed by DuckDB-WASM; in Node tests it's backed by `duckdb-async`, so the same SQL is tested on both. Results stay in memory as a `PipelineResult`; the report is rendered into the page and downloads are Blobs.

**Tech Stack:** TypeScript, Vite, `@duckdb/duckdb-wasm` (jsDelivr bundles), Chart.js (CDN), Tailwind (CDN script), `duckdb-async` (dev only, for tests), `node:test` via `tsx`, `@playwright/test` (browser smoke test), Vercel.

**Spec:** `docs/superpowers/specs/2026-12-07-browser-only-processing-design.md`

## Global Constraints

- CSV contents, file names, and values derived from them (row counts included) are never sent in any network request, analytics included.
- Never put the file name or any CSV value in `document.title` or the URL.
- Landing page promise, exact copy: "Your CSV is processed entirely in your browser. We never see your data. No account required."
- File size limit: 100 MB (`100 * 1024 * 1024` bytes). Over the limit: "This file is X MB. CSV Cleaner works in your browser and supports files up to 100 MB. Try splitting the file."
- Use the DuckDB-WASM single-threaded bundles (`mvp`/`eh`) from jsDelivr; no COOP/COEP headers.
- Tailwind, Chart.js, GoatCounter (`https://csv-cleaner.goatcounter.com/count`), and DuckDB-WASM stay on CDNs. Country list stays fetched from `https://raw.githubusercontent.com/mledoze/countries/master/countries.json`.
- Validation is never skipped; order is validate → clean → enrich.
- The `File` the user picks is never modified.
- Download names: `<original-base>_cleaned.csv` and `<original-base>_cleaned_enriched.csv`.
- The cleaned download contains only the original columns; enrichment adds `region` and `cca3` to the enriched download only.
- Code style: 4-space indent, no semicolons, trailing commas allowed, camelCase variables, PascalCase types. Comments only for complex code.
- Pin new dependencies to exact versions, as `package.json` already does.
- All work happens on the `feat/browser-only-processing` branch. Do not merge to `main` until Task 9.

## Review Focus

1. **Header-only CSV (0 data rows):** the pipeline completes, the report shows 0/0 rows, coverage is 0 (no divide-by-zero / NaN), and no crash. Test in Task 5.
2. **Malformed or non-CSV file** (e.g. binary bytes renamed `.csv`): the user sees a friendly error banner, not a stack trace, and can pick another file. Tests in Task 5 (`friendlyError`) and Task 7 (smoke).
3. **Second file in the same tab:** the previous report and download URLs are replaced/revoked, and virtual files from the first run don't leak into the second. Tests in Task 5 (two sequential runs on one runner) and Task 7 (smoke).
4. **Country list failed or still loading when the user clicks Process:** the UI waits for the pending fetch; if it failed, enrichment is skipped with the "Not enriched" message. Test in Task 5 (empty cache) and handled in Task 7 (await the promise).
5. **File name with HTML/quote characters** (`<img src=x onerror=alert(1)>.csv`): escaped in the report, not in the title, and the download name stays usable. Tests in Task 6 and Task 7.

---

## File Structure

```
index.html                     page markup (ported from src/routes/landing.ts on main)
vite.config.ts
src/
  engine/
    sqlRunner.ts               SqlRunner interface + quoteIdent/quoteLiteral helpers
    wasmRunner.ts              DuckDB-WASM implementation (browser only)
  steps/
    validate.ts                validateCsv(runner, path) — ported from services/validator.ts
    clean.ts                   cleanCsv(runner, inPath, outPath) — ported from services/cleaner.ts
    enrich.ts                  enrichCsv(...), buildCountryCache, fetchCountryCache — ported from services/enricher.ts
  pipeline.ts                  runPipeline, checkFileSize, friendlyError, download names
  report.ts                    renderReport(result) → { html, chartData }  (pure, no DOM)
  main.ts                      DOM wiring: picker, drag-drop, loading, errors, charts, downloads
test/
  helpers/nodeRunner.ts        SqlRunner on duckdb-async + temp dir (tests only)
  steps.validate.test.ts
  steps.clean.test.ts
  steps.enrich.test.ts
  pipeline.test.ts
  report.test.ts               (replaces the old route test)
  e2e/smoke.spec.ts            Playwright
  fixtures/                    existing, plus header-only.csv and garbage.csv
playwright.config.ts
```

Deleted: `src/routes/`, `src/repositories/`, `src/agents/`, `src/services/` (after porting), `src/index.ts`, `Dockerfile`, `docker-compose.yml`, `docker-compose copy.yml`, `init.sql`, and the server-only tests (`upload`, `job`, `health`, `landing`, old `report`, `dataCleaner`).

---

### Task 1: Scaffold Vite, the SqlRunner interface, and remove the server stack

**Files:**
- Create: `vite.config.ts`, `src/engine/sqlRunner.ts`, `test/helpers/nodeRunner.ts`, `test/nodeRunner.test.ts`
- Modify: `package.json`, `tsconfig.json`
- Delete: `src/routes/`, `src/repositories/`, `src/agents/`, `src/index.ts`, `Dockerfile`, `docker-compose.yml`, `docker-compose copy.yml`, `init.sql`, `test/upload.test.ts`, `test/job.test.ts`, `test/health.test.ts`, `test/landing.test.ts`, `test/report.test.ts`, `test/dataCleaner.test.ts`

**Interfaces:**
- Produces, in `src/engine/sqlRunner.ts`:

```ts
export type Row = Record<string, unknown>
export interface SqlRunner {
    all(sql: string): Promise<Row[]>
    exec(sql: string): Promise<void>
    registerFile(name: string, bytes: Uint8Array): Promise<void>
    readFile(name: string): Promise<Uint8Array>
    dropFile(name: string): Promise<void>
    path(name: string): string   // the string to embed in SQL for a registered file
}
export function quoteIdent(identifier: string): string    // "a""b"
export function quoteLiteral(value: string): string       // 'it''s'
```

- Produces, in `test/helpers/nodeRunner.ts`: `createNodeRunner(): Promise<SqlRunner & { close(): Promise<void> }>`. Uses one `duckdb-async` in-memory DB and a `mkdtemp` directory; `path(name)` returns `join(dir, name)`; `close()` closes the DB and removes the dir.

- [ ] **Step 1: Write the failing test** `test/nodeRunner.test.ts`

```ts
test("node runner registers a file, queries it by path, reads COPY output back, and drops it", async () => {
    const runner = await createNodeRunner()
    try {
        await runner.registerFile("in.csv", new TextEncoder().encode("a,b\n1,2\n3,4\n"))
        const [{ n }] = await runner.all(`SELECT COUNT(*)::INT AS n FROM read_csv_auto(${quoteLiteral(runner.path("in.csv"))})`)
        assert.equal(n, 2)
        await runner.exec(`COPY (SELECT a FROM read_csv_auto(${quoteLiteral(runner.path("in.csv"))})) TO ${quoteLiteral(runner.path("out.csv"))} (HEADER, DELIMITER ',')`)
        assert.equal(new TextDecoder().decode(await runner.readFile("out.csv")).trim(), "a\n1\n3")
        await runner.dropFile("in.csv")
        await assert.rejects(runner.readFile("in.csv"))
    } finally {
        await runner.close()
    }
})
test("quoteIdent and quoteLiteral escape embedded quotes", () => {
    assert.equal(quoteIdent('a"b'), '"a""b"')
    assert.equal(quoteLiteral("it's"), "'it''s'")
})
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx tsx --test test/nodeRunner.test.ts`
Expected: FAIL, cannot find module `../src/engine/sqlRunner`

- [ ] **Step 3: Delete the server stack and update config**

- Delete the files listed above. Keep `src/services/*` and their tests for now; Tasks 2–4 port and delete them.
- `.gitignore`: keep it as is. In particular, keep `.env` ignored so an old local `.env` can never be committed. Don't delete the user's local `uploads/`, `outputs/`, or `.env`; mention them in the task report so the user can clear them.
- `package.json`: remove `hono`, `@hono/node-server`, `pg`, `@types/pg`; move `duckdb-async` to devDependencies; add `vite`, `@duckdb/duckdb-wasm` (dependency), and `@playwright/test` (dev). Scripts: `"dev": "vite"`, `"build": "tsc --noEmit && vite build"`, `"preview": "vite preview"`, `"test": "tsx --test test/*.test.ts"`, `"test:e2e": "playwright test"`.
- `tsconfig.json`: `"module": "ESNext"`, `"moduleResolution": "Bundler"`, `"lib": ["ES2022", "DOM", "DOM.Iterable"]`, `"noEmit": true`, include `src/**/*.ts`, `test/**/*.ts`, and `vite.config.ts`. New imports are extensionless.
- `vite.config.ts`: default config; `build.outDir: "dist"`.

- [ ] **Step 4: Implement `src/engine/sqlRunner.ts` and `test/helpers/nodeRunner.ts`**

- [ ] **Step 5: Run the tests to see them pass**

Run: `npm test`
Expected: `nodeRunner` tests pass. The old `validator`/`cleaner`/`enricher` service tests still pass (they use `duckdb-async`, now a dev dependency).

- [ ] **Step 6: Commit**

```bash
git add -A package.json package-lock.json tsconfig.json vite.config.ts src test Dockerfile docker-compose.yml init.sql
git commit -m "chore: scaffold vite and SqlRunner, remove server and postgres stack"
```

(Don't commit `docker-compose copy.yml`. It was never tracked; just delete it.)

---

### Task 2: Port validation to a SqlRunner step

**Files:**
- Create: `src/steps/validate.ts`, `test/steps.validate.test.ts`
- Delete: `src/services/validator.ts`, `test/validator.test.ts`

**Interfaces:**
- Consumes: `SqlRunner`, `quoteIdent`, `quoteLiteral` (Task 1); `createNodeRunner` (tests).
- Produces: `validateCsv(runner: SqlRunner, path: string): Promise<ValidationResult>`, with `ValidationError`, `ValidationWarning`, and `ValidationResult` exported unchanged from today's `src/services/validator.ts`.

- [ ] **Step 1: Write the failing tests.** Port all six tests from `test/validator.test.ts` with the same names and assertions. Each test registers the fixture bytes (`readFile("test/fixtures/<name>.csv")`) as `input.csv` on a node runner and calls `validateCsv(runner, runner.path("input.csv"))`.

- [ ] **Step 2: Run** `npx tsx --test test/steps.validate.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement `validateCsv`.** Same queries and thresholds as `src/services/validator.ts` (empty_column, high_null_ratio > 50%, duplicate_row summed across groups, type_mismatch for VARCHAR columns named like `date`, numeric_mismatch at ≥ 90% numeric), executed through `runner.all`. Embed the path with `quoteLiteral`. Do not open or close databases inside the step.

- [ ] **Step 4: Run** `npx tsx --test test/steps.validate.test.ts`. Expected: PASS (6 tests).

- [ ] **Step 5: Commit** `git commit -m "refactor: run validation through SqlRunner"` (include the deletions).

---

### Task 3: Port cleaning to a SqlRunner step

**Files:**
- Create: `src/steps/clean.ts`, `test/steps.clean.test.ts`
- Delete: `src/services/cleaner.ts`, `test/cleaner.test.ts`

**Interfaces:**
- Produces: `cleanCsv(runner: SqlRunner, inPath: string, outPath: string): Promise<CleanResult>`, with `CleanResult = { rowCountBefore: number, rowCountAfter: number }`. The output is written to `outPath` with COPY; the caller reads it back.

- [ ] **Step 1: Write the failing tests.** Port the three tests from `test/cleaner.test.ts` with the same names and assertions. Read the output with `runner.readFile("cleaned.csv")` instead of from disk.

- [ ] **Step 2: Run** `npx tsx --test test/steps.clean.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `cleanCsv`.** Same SELECT/QUALIFY/ORDER BY SQL as `src/services/cleaner.ts` (trim, NULLIF empty, lowercase exact `email`/`e_mail`/`email_address`, TRY_CAST VARCHAR `*date*` columns, dedupe keeping first occurrence, preserve order).

- [ ] **Step 4: Run** `npx tsx --test test/steps.clean.test.ts`. Expected: PASS (3 tests).

- [ ] **Step 5: Commit** `git commit -m "refactor: run cleaning through SqlRunner"`.

---

### Task 4: Port enrichment to a SqlRunner step, without the JSON extension

**Files:**
- Create: `src/steps/enrich.ts`, `test/steps.enrich.test.ts`
- Delete: `src/services/enricher.ts`, `test/enricher.test.ts`, then the now-empty `src/services/`

**Interfaces:**
- Produces:
  - `CountryRecord` (unchanged), `buildCountryCache(countries: CountryRecord[]): Map<string, CountryRecord>` (unchanged), and `fetchCountryCache(): Promise<Map<string, CountryRecord>>` (unchanged behavior: an empty Map on any failure; uses the global `fetch`, so it works in the browser).
  - `enrichCsv(runner: SqlRunner, inPath: string, outPath: string, cache: Map<string, CountryRecord>): Promise<EnrichResult>`, with `EnrichResult = { enriched: boolean, enrichedColumns: string[], matchedRows: number, skippedRows: number }`. If `enriched` is false, nothing is written to `outPath`.

- [ ] **Step 1: Write the failing tests.** Port the three tests from `test/enricher.test.ts` with the same names and assertions, reading output via `runner.readFile("enriched.csv")`. Add:

```ts
test("enrichCsv keeps row order and appends region and cca3 as the last two columns", async () => {
    // with_country.csv: output header ends with ",region,cca3"; the unmatched row has empty region/cca3;
    // the data rows' country values appear in the same order as in the input
})
test("enrichCsv leaves no lookup file registered after it runs", async () => {
    // after enrichCsv, await assert.rejects(runner.readFile("lookup.csv"))
})
```

- [ ] **Step 2: Run** `npx tsx --test test/steps.enrich.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `enrichCsv`.** Same country-column detection as today (`country`, `country_name`, `country_code`, `iso_code`, `iso2`, `iso3`; case-insensitive). Read `SELECT ROW_NUMBER() OVER () AS __rn, <country col>` and look each value up in the cache in JS. Build a CSV string `__rn,region,cca3` and `registerFile("lookup.csv", …)`. Then COPY `src.* EXCLUDE (__rn), lookup.region, lookup.cca3` from the source (with `ROW_NUMBER() OVER () AS __rn`) `LEFT JOIN read_csv_auto(lookup, all_varchar=true)` on `__rn`, `ORDER BY __rn`, to `outPath`. Drop `lookup.csv` in a `finally`. This uses only the core CSV reader, so DuckDB-WASM never fetches the JSON extension.

- [ ] **Step 4: Run** `npm test`. Expected: all tests pass.

- [ ] **Step 5: Commit** `git commit -m "refactor: run enrichment through SqlRunner with a CSV lookup"`.

---

### Task 5: In-memory pipeline, size check, and friendly errors

**Files:**
- Create: `src/pipeline.ts`, `test/pipeline.test.ts`, `test/fixtures/header-only.csv` (`name,email,country\n`), `test/fixtures/garbage.csv` (512 random bytes, generated once and committed)

**Interfaces:**
- Consumes: `validateCsv`, `cleanCsv`, `enrichCsv` (Tasks 2–4).
- Produces:

```ts
export const MAX_FILE_BYTES = 100 * 1024 * 1024
export interface PipelineInput { fileName: string, bytes: Uint8Array }
export interface PipelineResult {
    fileName: string
    validation: ValidationResult
    rowCountBefore: number
    rowCountAfter: number
    cleanedCsv: Uint8Array
    enrichment: EnrichResult & { enrichedCsv: Uint8Array | null }
    downloadNames: { cleaned: string, enriched: string }
}
export function runPipeline(runner: SqlRunner, input: PipelineInput, cache: Map<string, CountryRecord>): Promise<PipelineResult>
export function checkFileSize(sizeBytes: number): string | null   // null = OK, otherwise the exact over-limit message
export function friendlyError(error: unknown): string
export function downloadNames(fileName: string): { cleaned: string, enriched: string }
```

The virtual file names are fixed: `input.csv`, `cleaned.csv`, `enriched.csv`. `runPipeline` drops all three in a `finally`, whether it succeeds or fails. Enrichment reads `cleaned.csv`.

- [ ] **Step 1: Write the failing tests** in `test/pipeline.test.ts`. Use a node runner and a two-country cache (as in the enrich test).

```ts
test("runPipeline returns validation, row counts, and a cleaned CSV for dirty.csv")
    // rowCountBefore > rowCountAfter; cleanedCsv decodes to a header equal to the input header
test("runPipeline cleaned CSV never contains enrichment columns")
    // with_country.csv: cleaned header has no region/cca3; enrichedCsv header ends with region,cca3
test("runPipeline skips enrichment when the cache is empty")
    // enrichment.enriched === false, enrichedCsv === null
test("runPipeline still completes and records findings for empty-column.csv and multi-duplicate.csv")
test("runPipeline handles a header-only CSV")
    // header-only.csv: rowCountBefore === 0, rowCountAfter === 0, no throw
test("runPipeline rejects garbage bytes and leaves no virtual files behind")
    // await assert.rejects(runPipeline(...garbage...)); then readFile of input/cleaned/enriched all reject
test("runPipeline can run twice on one runner without leaking the first file")
    // run with_country.csv, then valid.csv; second result's cleaned header equals valid.csv's header
test("checkFileSize allows exactly 100 MB and rejects one byte more with the exact message")
    // checkFileSize(MAX_FILE_BYTES) === null
    // checkFileSize(MAX_FILE_BYTES + 1) ===
    //   "This file is 100.0 MB. CSV Cleaner works in your browser and supports files up to 100 MB. Try splitting the file."
test("friendlyError maps out-of-memory errors to the size message and parse errors to a CSV message")
    // new Error("Out of Memory Error: ...") → includes "too large to process in your browser"
    // new Error("Invalid Input Error: CSV Error ...") → "We couldn't read this file as a CSV. Check that it's a comma-separated file with a header row."
    // anything else → "Something went wrong while processing your file."
test("downloadNames strips the extension and appends the suffixes")
    // "q3 report.csv" → { cleaned: "q3 report_cleaned.csv", enriched: "q3 report_cleaned_enriched.csv" }
```

- [ ] **Step 2: Run** `npx tsx --test test/pipeline.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `src/pipeline.ts`.** Order: register → validate → clean → read `cleaned.csv` → enrich → read `enriched.csv` if enriched. The full out-of-memory message: "This file is too large to process in your browser. Try splitting it into smaller files." Match on `/out of memory/i` and `/csv error|could not convert|invalid unicode|sniff/i`.

- [ ] **Step 4: Run** `npm test`. Expected: all pass.

- [ ] **Step 5: Commit** `git commit -m "feat: add in-memory pipeline with size check and friendly errors"`.

---

### Task 6: Pure report rendering

**Files:**
- Create: `src/report.ts`, `test/report.test.ts`

**Interfaces:**
- Consumes: `PipelineResult` (Task 5).
- Produces: `renderReport(result: PipelineResult): { html: string, chartData: ReportChartData }`, with `ReportChartData = { rowBefore: number, rowAfter: number, wasEnriched: boolean, coverage: number }`. The HTML includes two download buttons, `<button data-download="cleaned">Download Cleaned CSV</button>` and, only when enriched, `<button data-download="enriched">Download Enriched CSV</button>`. `main.ts` wires them up. The HTML contains no links to `/report/…`.

- [ ] **Step 1: Write the failing tests**, building `PipelineResult` objects by hand:

```ts
test("renderReport shows file name, row counts, enriched columns and skipped rows")
test("renderReport escapes HTML-dangerous file names")
    // fileName '<img src=x onerror=alert(1)>.csv' → html contains "&lt;img" and not "<img src=x"
test("renderReport shows validation error and warning rows with labels and column names")
    // empty_column on "notes" → "Empty column" and "notes"; high_null_ratio → "High null ratio"
test("renderReport shows the not-enriched message and no enriched download when enrichment skipped")
    // contains "Not enriched (no country column detected)", no data-download="enriched", chartData.wasEnriched === false
test("renderReport computes coverage as matched over rows after, rounded")
    // rowCountAfter 3, matchedRows 2 → coverage 67
test("renderReport reports 0 coverage for zero rows without NaN")
    // rowCountAfter 0, enriched true → coverage 0; html does not contain "NaN"
```

- [ ] **Step 2: Run** `npx tsx --test test/report.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `renderReport`.** Port the markup, `ISSUE_LABELS`, `describeFinding`, `escapeHtml`, and the findings rows from `git show main:src/routes/report.ts` (`renderReportFragment`). Keep the Tailwind classes, the mobile-responsive table, and dark mode exactly. Status is always `done`. Coverage = `round(matchedRows / rowCountAfter * 100)`, or 0 when not enriched or when `rowCountAfter` is 0. Reformat to 4 spaces, no semicolons.

- [ ] **Step 4: Run** `npm test`. Expected: all pass.

- [ ] **Step 5: Commit** `git commit -m "feat: render report from in-memory pipeline result"`.

---

### Task 7: DuckDB-WASM runner, page, and UI wiring with browser smoke test

**Files:**
- Create: `src/engine/wasmRunner.ts`, `src/main.ts`, `index.html`, `playwright.config.ts`, `test/e2e/smoke.spec.ts`

**Interfaces:**
- Consumes: `SqlRunner` (Task 1), `runPipeline`, `checkFileSize`, `friendlyError` (Task 5), `renderReport` (Task 6), `fetchCountryCache` (Task 4).
- Produces: `createWasmRunner(): Promise<SqlRunner>`. It selects a bundle with `duckdb.getJsDelivrBundles()` + `selectBundle`, starts the worker from a `Blob` that calls `importScripts(bundle.mainWorker)`, and keeps one connection open for the page's lifetime. `registerFile` → `db.registerFileBuffer`; `readFile` → `db.copyFileToBuffer`; `dropFile` → `db.dropFile`; `path(name)` returns `name`.

- [ ] **Step 1: Write the failing smoke test** `test/e2e/smoke.spec.ts`. `playwright.config.ts` runs Chromium only. When `PLAYWRIGHT_BASE_URL` is set, it uses that as `baseURL` and starts no server. Otherwise it runs `npm run build && npm run preview -- --port 4173` as `webServer` with `baseURL` `http://localhost:4173`.

```ts
test("processes a CSV in the browser and sends no file data over the network", async ({ page }) => {
    // record every request: page.on("request", r => requests.push(r))
    // goto "/"; expect the exact promise copy to be visible
    // setInputFiles("#fileInput", "test/fixtures/with_country.csv"); click "#processButton"
    // expect "Summary" visible; expect Download Cleaned CSV and Download Enriched CSV buttons
    // click cleaned download → download.suggestedFilename() === "with_country_cleaned.csv"; contents have no "region"
    // every request: r.postData() is null or does not contain any fixture value ("France")
    // every request URL host is in ALLOWED_HOSTS: localhost, cdn.tailwindcss.com, cdn.jsdelivr.net,
    //   raw.githubusercontent.com, gc.zgo.at, csv-cleaner.goatcounter.com
    // no request URL contains "with_country"
    // document.title === "CSV Cleaner"
})
test("a second file replaces the first report", async ({ page }) => {
    // process with_country.csv, then valid.csv → only one "Summary" section; file name cell shows valid.csv
})
test("a malformed file shows a friendly error and the page recovers", async ({ page }) => {
    // garbage.csv → error banner shows "We couldn't read this file as a CSV..."; then valid.csv processes fine
})
test("a file over 100 MB is rejected before processing", async ({ page }) => {
    // setInputFiles with { name: "big.csv", mimeType: "text/csv", buffer: Buffer.alloc(100 * 1024 * 1024 + 1, 97) }
    // banner shows "supports files up to 100 MB"; the process button stays disabled
})
test("an HTML-like file name is shown escaped and not put in the title", async ({ page }) => {
    // setInputFiles({ name: "<b>x</b>.csv", buffer: valid.csv bytes }) → report shows the literal "<b>x</b>.csv" text; title === "CSV Cleaner"
})
```

- [ ] **Step 2: Run** `npx playwright install chromium && npm run test:e2e`. Expected: FAIL (no `index.html`).

- [ ] **Step 3: Build `index.html`.** Port the markup from `git show main:src/routes/landing.ts`: same `<head>` CDN scripts (Tailwind, Chart.js, GoatCounter), `<title>CSV Cleaner</title>`, and the four step cards. Changes:
  - The subtitle becomes "Validate, clean, and enrich your CSV, right in your browser".
  - Put the promise as its own line directly above the dropzone, with a lock icon: "Your CSV is processed entirely in your browser. We never see your data. No account required."
  - Add one paragraph to the onboarding box, exact copy: "**Privacy:** your file is read and processed on your device and is never uploaded. To work, this page loads open-source libraries from public CDNs and a public country list, and counts page visits anonymously. None of these receive your file. Results stay in this tab; refreshing the page clears them."
  - Rename the button to `id="processButton"` with the label "Process". The error banner heading becomes "Couldn't process this file".
  - `<script type="module" src="/src/main.ts"></script>`.

- [ ] **Step 4: Implement `src/main.ts`.**
  - On load, start `fetchCountryCache()` and keep the promise. Start `createWasmRunner()` lazily on the first process click and reuse it.
  - On file select/drop, call `checkFileSize`. Over the limit: show the message and keep the button disabled. `formatFileSize` gains an MB branch.
  - On Process: hide the error, clear `#resultContainer`, set loading ("Processing…"), `await` the cache promise, read `file.arrayBuffer()`, `runPipeline`, `renderReport`, insert the HTML, and render the two charts (port `renderChartsInto`; destroy previous `Chart` instances).
  - Download buttons: create Blob URLs from `cleanedCsv`/`enrichedCsv` with `type: "text/csv"`, and trigger an `<a download=downloadNames…>` click. Revoke the previous run's URLs before creating new ones.
  - On error: `showError(friendlyError(err))` and log the raw error to the console.
  - Never set `document.title`, and never write the file name or data to `location` or `history`.

- [ ] **Step 5: Run** `npm run build && npm run test:e2e`. Expected: all 5 pass. Also run `npm test`. Expected: all unit tests pass.

- [ ] **Step 6: Commit** `git commit -m "feat: process CSVs in the browser with DuckDB-WASM"`.

---

### Task 8: Docs, project rules, and agent blueprints

**Files:**
- Modify: `README.md`, `CLAUDE.md`, `.claude/agents/code-reviewer.md`, `.claude/skills/data-validate.md`, `.claude/agents/csv-data-normalizer.md`

- [ ] **Step 1: README.md**
  - Under the title, add the promise line.
  - "What is this?": add one sentence that processing happens on the user's device.
  - Add a "How it works" section with this diagram:

```
Your browser
  pick CSV → size check → DuckDB-WASM: validate → clean → enrich (optional)
           → report + charts → download cleaned / enriched CSV
Nothing is uploaded. The page loads libraries from public CDNs and a public country list.
```

  - Steps: "Upload" becomes "Process"; "Upload another file" becomes "Process another file".
  - Replace "A note on file storage" with "Privacy": the paragraph from `index.html`, plus a note that GoatCounter counts page views only.
  - Add a "Run it locally" section: `npm install`, `npm run dev`, `npm test`, `npx playwright install chromium && npm run test:e2e`, `npm run build`.
  - Add a "Deploy" section: Vercel, Vite preset, no environment variables.
  - Remove any curl examples and the environment variable table; state "No environment variables are needed."
  - Keep the live URL line as `**Live:** _(updated in Task 9)_`.
- [ ] **Step 2: CLAUDE.md**
  - Commands: dev, build, preview, test, test:e2e. Remove the DB commands.
  - Architecture: `src/steps/` (SQL steps via `SqlRunner`), `src/engine/` (runners), `src/pipeline.ts`, `src/report.ts` (pure), `src/main.ts` (only DOM code).
  - ETL order unchanged; "save job" removed.
  - Key rules: add "CSV contents, file names and derived values must never be sent over the network" and "never put file data in `document.title` or the URL". Remove the `uploads/`/`outputs/`/`.env`/DB rules; keep the naming and style rules.
  - Do-not-touch: remove `init.sql`, `.env`, and `uploads/`.
  - README requirements: replace "curl examples for every endpoint" and "Environment variables table" with "local run commands" and "privacy section".
  - Blueprint mapping: `data-validate.md` → `src/steps/validate.ts`; `csv-data-normalizer.md` → `src/steps/clean.ts`.
- [ ] **Step 3: `.claude/agents/code-reviewer.md`** — replace the Architecture checklist with: steps only run SQL through `SqlRunner`; `pipeline.ts` orchestrates; `report.ts` is pure; only `main.ts` touches the DOM; pipeline order validate → clean → enrich; no `fetch`/`XMLHttpRequest`/`sendBeacon` carrying file data; no file data in title/URL. Remove the DB/secrets items that no longer apply; keep code-quality and TypeScript items.
- [ ] **Step 4: Update path references** in `.claude/skills/data-validate.md` and `.claude/agents/csv-data-normalizer.md` from `src/services/…` to `src/steps/…`. Leave the rule content unchanged.
- [ ] **Step 5: Verify**

Run: `grep -rn "postgres\|/upload\|init.sql\|src/services\|src/routes\|curl " README.md CLAUDE.md .claude/agents .claude/skills`
Expected: no matches (other than historical mentions you deliberately kept, if any, explained in the commit message).

- [ ] **Step 6: Commit** `git commit -m "docs: document browser-only processing and update project rules"`.

---

### Task 9: Deploy to Vercel and retire Render (needs the user)

This task needs the user's Vercel, GitHub, and Render accounts. The executor prepares and verifies; the user clicks.

- [ ] **Step 1:** Push the branch: `git push -u origin feat/browser-only-processing`. Ask the user to import the repo in Vercel (Framework preset: Vite, build `npm run build`, output `dist`, no env vars).
- [ ] **Step 2:** Get the preview URL for the branch from the user. Run the smoke suite against it: `PLAYWRIGHT_BASE_URL=<preview-url> npx playwright test` (`playwright.config.ts` uses `PLAYWRIGHT_BASE_URL` when set and skips `webServer`). Expected: all pass.
- [ ] **Step 3:** The user promotes the deployment to production and shares the production URL. Update the README `**Live:**` line, then commit: `git commit -m "docs: point README to the Vercel site"`.
- [ ] **Step 4:** Open the PR to `main`; the user reviews and merges.
- [ ] **Step 5:** The user deletes the Render web service and its Postgres database. The old `csv-cleaner-qrqn.onrender.com` address then stops working (decided; no redirect).
