# Browser-Only Processing — Design

Date: 2026-12-07
Status: Draft, awaiting approval

## Intent

Most CSV Cleaner users want to clean financial CSVs and do not want to upload them to anyone's server. We want to put this promise on the landing page and have it be literally true:

> "Your CSV is processed entirely in your browser. We never see your data. No account required."

Today every file is POSTed to a Hono server, written to `uploads/`, processed with Node DuckDB, written to `outputs/`, and tracked in a Postgres `jobs` table. We will move all processing into the browser and remove the backend.

## Goals

- The CSV's contents never leave the user's browser. No request carries file contents, file names, or values derived from them.
- Users see the same results as today: validation findings, cleaning, optional country enrichment, a report with charts, and downloads of the cleaned and enriched files.
- No Postgres and no server process. The app is a static site.
- The privacy promise is shown on the landing page.

## Non-goals

- A programmatic or curl API.
- Saving, sharing, or revisiting reports later.
- Upload history or per-job usage stats.
- Self-hosting third-party scripts. Tailwind, Chart.js, and DuckDB-WASM stay on CDNs; GoatCounter stays as it is (decided: outside script calls are fine for now).
- Bundling the country list. It can still be fetched from GitHub (decided).
- Changing the validation or cleaning rules themselves.

## Anti-goals

- Any network request that carries CSV contents, file names, or values derived from them (row counts included). That includes analytics events.
- Wording that overstates the promise. The landing page must not claim "no third-party requests", only that the data stays in the browser.

## Decisions made (by the user)

| Topic | Decision |
|---|---|
| `POST /upload` API and curl examples | Remove |
| `/report/:id` links | Remove; the report lives only in the open tab, and a refresh loses it |
| `jobs` table, Postgres, `init.sql`, `pg` | Remove |
| Tailwind / GoatCounter / Chart.js / DuckDB-WASM CDNs | Keep loading from CDNs |
| Country list from `raw.githubusercontent.com` (mledoze/countries) | Keep fetching it at runtime |
| Very large files | Show a clear message |
| Architecture | Static Vite + TypeScript site using DuckDB-WASM (Approach A) |
| Hosting | Vercel |
| Old Render URL | Let it stop working; README points to the Vercel URL |

## Approaches considered

**A. Static Vite site + DuckDB-WASM — chosen.** Services become browser modules running nearly the same SQL on DuckDB-WASM. Hono, `pg`, `duckdb-async` (runtime), Docker, and Postgres go away. Deployed as a static site. With no server code at all, "we never see your data" is credible and easy to check. Cost: the deploy target changes, and the architecture sections of CLAUDE.md and the README get rewritten.

**B. Keep Hono only to serve static files.** Same browser processing, and the Render setup stays the same. Rejected: it pays for and maintains a server that does nothing, and leaves room for a data endpoint to come back by accident.

**C. Drop DuckDB; use Papa Parse + hand-written TS.** Much smaller download (~50 KB vs a few MB of WASM). Rejected: all validate/clean/dedupe logic would be rewritten and re-verified by hand, and it is slower on large files.

**Hosting:** Vercel was picked for the easiest Vite setup and per-PR preview URLs. Its Hobby plan is non-commercial; if the project becomes commercial, Cloudflare Pages is a drop-in alternative (no code changes).

## Design

### Shape

```
Browser
  index.html + main.ts (Vite bundle, served by Vercel)
    ├─ file picker / drag-drop  → File object (in memory)
    ├─ size check               → reject over limit with a clear message
    ├─ DuckDB-WASM (from jsDelivr) — file registered as an in-memory buffer
    │    validate → clean → enrich (optional)
    ├─ report rendered into the page (summary table + Chart.js)
    └─ downloads built as Blobs (URL.createObjectURL)

Network requests: static assets (own origin), CDN scripts, DuckDB WASM bundle,
countries.json from GitHub, GoatCounter page-view ping. None carry CSV data.
```

### Code layout (proposed)

```
src/
  sql/            pure functions that build SQL strings — no I/O, shared by browser and tests
    validate.ts
    clean.ts
    enrich.ts
  engine/
    duckdb.ts     DuckDB-WASM setup: pick bundle from jsDelivr, start worker, register file buffer
  pipeline.ts     orchestrates validate → clean → enrich; returns a PipelineResult (in memory)
  report.ts       renders summary table + charts into the DOM from a PipelineResult
  ui.ts           file picker, drag-drop, size check, loading/error states, download buttons
  main.ts         entry point
index.html
```

This replaces `src/routes/`, `src/repositories/`, `src/agents/dataCleaner.ts`, and `src/index.ts`. The project rule "thin handlers / services / repository" no longer applies; the new rule is "SQL builders are pure; only `engine/` and `pipeline.ts` run queries; only `ui.ts`/`report.ts` touch the DOM".

### Pipeline (in memory)

Order stays the same, and validation is never skipped:

1. **Read**: `file.arrayBuffer()` → register with DuckDB-WASM as a virtual file (e.g. `input.csv`). The original `File` is never modified (keeps the "never mutate source" rule).
2. **Validate**: same checks as today's `validator.ts` (empty column, high null ratio, duplicate rows, date-like type mismatch, numeric mismatch). Findings only refer to columns in the uploaded file.
3. **Clean**: same SQL as today's `cleaner.ts` (trim, NULLIF empty, lowercase emails, TRY_CAST date columns, dedupe keeping first occurrence, preserve order). Output written to a virtual file `cleaned.csv`, then read back as a buffer.
4. **Enrich (optional)**: if a country-like column exists and the country list loaded, add `region` and `cca3`. If the GitHub fetch fails or no country column exists, skip silently and say so in the report, as today. The country list is fetched once per page load and cached in memory.
5. **Report**: built from the in-memory `PipelineResult`: row counts before/after, validation findings, enrichment coverage, charts.
6. **Download**: "Download Cleaned CSV" and, if enriched, "Download Enriched CSV", each built from the virtual file buffer as a Blob. File names keep today's pattern: `<original>_cleaned.csv`, `<original>_cleaned_enriched.csv`.

The DuckDB instance is reused across files in one page session; virtual files are dropped after each run.

### Large files

- Before processing, check `file.size`. Over the limit: don't start, and show "This file is X MB. CSV Cleaner works in your browser and supports files up to N MB. Try splitting the file." (Builder's call: **N = 100 MB**, a conservative cap for browser memory, since data is held as the raw buffer plus DuckDB's copy plus output buffers.)
- If DuckDB still throws an out-of-memory error during processing, show the same style of friendly message instead of a raw error.

### Landing page

- Add the promise near the upload area: *"Your CSV is processed entirely in your browser. We never see your data. No account required."*
- Add a short, honest note in the "How it works" area: processing happens on your device; the page loads libraries from public CDNs and a public country list, and counts page visits anonymously (GoatCounter); none of these receive your file.
- The existing onboarding text (what gets validated, what formats work) stays.
- The report appears in-page below the form, as it does today. There's no URL change. "Upload another file" resets the view.
- Keep the current slate/indigo design, dark mode, and mobile-responsive summary table.

### Analytics

GoatCounter stays as the page-view counter. No custom events with file details are sent. Because Postgres is gone, there are no processing stats.

### Removed

- `src/routes/*`, `src/repositories/job.ts`, `src/agents/dataCleaner.ts`, `src/index.ts`
- Dependencies: `hono`, `@hono/node-server`, `pg`, `@types/pg`; `duckdb-async` moves to devDependencies (tests only)
- `Dockerfile`, `docker-compose.yml`, `docker-compose copy.yml`, `init.sql`, `.env` usage
- `uploads/` and `outputs/` runtime directories
- Tests: `upload.test.ts`, `report.test.ts` (route), `job.test.ts`, `health.test.ts`, `landing.test.ts` (route)

`init.sql` is on CLAUDE.md's "do not touch" list; removing it was explicitly decided in this design discussion.

### Testing

- SQL builders in `src/sql/` are pure. Existing service tests (`validator`, `cleaner`, `enricher`, `dataCleaner`) are ported to run the **same SQL** on Node `duckdb-async` against `test/fixtures/*.csv`, so the rule coverage carries over.
- A small browser smoke test (Playwright or Vitest browser mode — builder's call) loads the built site, drops `test/fixtures/dirty.csv`, checks the report renders, the download works, and **no request carries file contents** (assert that no request has a body and no request is sent to an unexpected origin).

### Deploy

- Vercel project imported from the GitHub repo; Vite preset (`npm run build`, output `dist/`). No environment variables.
- Use the DuckDB-WASM single-threaded ("eh"/"mvp") bundles, so no COOP/COEP headers are needed.
- **Rollout order (builder's call, safe whether or not Render auto-deploys from `main`):** do all the work on a feature branch and check it on a Vercel preview URL → publish the Vercel production site → update the README URL → merge to `main` → shut down the Render web service and its Postgres. The live site is never down in between.
- Old URL `csv-cleaner-qrqn.onrender.com` (decided): let it stop working when Render is shut down. No redirect, no custom domain. The README points to the new Vercel URL.

### Docs to update

- **README**: overview, the promise, a new pipeline diagram (browser-only), setup (`npm install`, `npm run dev`, `npm run build`, `npm test`), the deploy section (Vercel), and removal of curl examples and the env var table (replaced by a line that says no env vars are needed).
- **CLAUDE.md**: commands, architecture, key rules (remove DB/uploads/outputs/env rules, add "CSV data must never be sent over the network"), the do-not-touch list, and the README requirements (curl examples and the env var table no longer apply).
- `.claude/skills/data-validate.md` and `.claude/agents/csv-data-normalizer.md` stay as blueprints; point them to `src/sql/validate.ts` and `src/sql/clean.ts`.
- `.claude/agents/code-reviewer.md` (builder's call): rewrite its checklist for the new layout rule (pure SQL builders; only `engine/` and `pipeline.ts` run queries; only `ui.ts`/`report.ts` touch the DOM; nothing sends CSV data over the network). Otherwise it would flag the new structure after every feature.

### Privacy details (builder's calls)

- Never put the file name or any CSV value in `document.title` or the URL. GoatCounter's page-view ping includes the title and path.
- DuckDB-WASM may download extensions at runtime (e.g. JSON). Prefer an enrichment approach that doesn't need them. If one is needed, add its origin to the smoke test's allowlist; these requests carry no CSV data.
- `pipeline.ts` takes the DuckDB connection as a parameter, so the ported `dataCleaner` test can run the full pipeline on Node DuckDB, not just the SQL builders.

## Left to the builder

- Exact DuckDB-WASM version and bundle-selection code.
- How enrichment joins the lookup in WASM (register a JSON buffer, or compute `region`/`cca3` in a SQL `CASE`/`VALUES` table). Any approach is fine if output matches today's.
- Choice of browser test tool.
- Whether to keep Tailwind via CDN script as today (yes by default) or move to the Tailwind Vite plugin.
