# csv-cleaner

Static Vite + TypeScript site. Runs entirely in the browser on DuckDB-WASM: picks CSV → validates → cleans → enriches → shows chart report.

## Commands

- Dev: `npm run dev`
- Build: `npm run build`
- Preview: `npm run preview`
- Test (unit, Node DuckDB): `npm test`
- Test (e2e, Playwright): `npm run test:e2e`

## Architecture

- SQL steps in `src/steps/` — validate, clean, enrich; run SQL only through `SqlRunner`
- Runners in `src/engine/` — `SqlRunner` implementations (DuckDB-WASM in the browser, Node DuckDB in tests)
- Pipeline orchestration in `src/pipeline.ts`
- Report building in `src/report.ts` — pure, no DOM
- `src/main.ts` — the only DOM code

## ETL Pipeline Order

1. validate (data-validate skill) → 2. clean (csv-data-normalizer agent) → 3. enrich → 4. report

Never skip validation. Always run data-validate before cleaning.

## Skills

- data-validate: `.claude/skills/data-validate/SKILL.md` — run before any clean step

## Agents

- csv-data-normalizer: `.claude/agents/csv-data-normalizer.md` — runs after validate
- code-reviewer: `.claude/agents/code-reviewer.md` — run after each feature, before commit

## Plugins

- code-review@claude-plugins-official — general quality + security checks
- commit-commands@claude-plugins-official — Conventional Commits formatting

## Key Rules

- CSV contents, file names and derived values must never be sent over the network
- Never put file data in `document.title` or the URL
- Enrichment is optional — skip gracefully if no country column detected in CSV
- snake_case for SQL/CSV column names, camelCase for variables, PascalCase for classes
- 4 spaces indent, no semicolons, trailing commas allowed

## Do Not Touch

- The File the user picks — never modify it

## Skills and Agents — important note

Skills and agents in `.claude/` are development-time blueprints for Claude Code.
They are NOT imported or called at runtime.

- data-validate/SKILL.md → blueprint for `src/steps/validate.ts`
- csv-data-normalizer.md → blueprint for `src/steps/clean.ts`
  Implement the logic described in each file as regular TypeScript services.

## Workflow rule

After each feature:

1. Run code-reviewer agent (ETL architecture check)
2. Run code-review plugin (general quality check)
3. Use commit-commands plugin to format and commit

## README

Always keep README.md up to date when:

- A new feature is implemented
- The ETL pipeline flow changes

README.md must include:

- Project overview and ETL pipeline diagram
- Setup instructions with exact commands
- Local run commands
- Privacy section
