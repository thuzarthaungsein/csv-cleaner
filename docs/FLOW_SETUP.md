# Technical overview

CSV Cleaner is a static Vite + TypeScript site. All processing runs in the
browser on DuckDB-WASM; there is no server, database, or upload API.

## Module layout

| Path | Role |
| ---- | ---- |
| `index.html` | Page markup (Tailwind, Chart.js and GoatCounter load from CDNs) |
| `src/main.ts` | The only DOM code: file picking, progress, report rendering, downloads |
| `src/pipeline.ts` | Orchestrates the steps, enforces the size limit, builds download names |
| `src/report.ts` | Pure functions that turn a pipeline result into report data |
| `src/steps/` | `validate.ts`, `clean.ts`, `enrich.ts` — SQL steps |
| `src/engine/` | `SqlRunner` interface and its runners (`sqlRunner.ts`, `wasmRunner.ts`) |
| `test/` | Unit tests (Node DuckDB) and Playwright smoke tests |

## SqlRunner

Steps never talk to DuckDB directly. They run SQL through the `SqlRunner`
interface (`all`, `exec`, `registerFile`, `readFile`, `dropFile`, `path`).
In the browser the implementation is `wasmRunner.ts` (DuckDB-WASM, single-threaded
`mvp`/`eh` bundles from jsDelivr, so no COOP/COEP headers are needed). In unit
tests the implementation is Node DuckDB, so the same step code is tested
without a browser. In `wasmRunner.ts`, DuckDB extension autoload and
autoinstall are disabled.

## Pipeline

Order is fixed and validation is never skipped:

1. validate — findings are reported but never stop processing
2. clean — trim, normalize dates and emails, nulls, remove duplicate rows
3. enrich (optional) — only if a country column is detected; country list is
   fetched from the public mledoze/countries JSON
4. report — row counts, findings, charts

## Virtual files

The picked `File` is never modified. Its bytes are registered inside DuckDB as
the in-memory virtual file `input.csv`. Cleaned output is written to
`cleaned.csv` and enriched output to `enriched.csv`; these are read back and
offered as downloads named `<original>_cleaned.csv` and
`<original>_cleaned_enriched.csv`. The cleaned file keeps only the original
columns; the enriched file adds `region` and `cca3`. Virtual files are dropped
after each run.

## Limits and privacy

- Files over 100 MB are rejected before processing with a message suggesting
  to split the file.
- CSV contents, file names and derived values are never sent over the network,
  and never placed in `document.title` or the URL.

## Running the tests

```
npm test                                              # unit tests
npx playwright install chromium && npm run test:e2e   # browser smoke tests (needs internet for the CDNs)
PLAYWRIGHT_BASE_URL=<url> npx playwright test         # smoke tests against a deployed site
```
