import { test } from "node:test"
import assert from "node:assert/strict"
import { renderReport } from "../src/report"
import type { PipelineResult } from "../src/pipeline"

function makeResult(overrides: Partial<PipelineResult> = {}): PipelineResult {
    return {
        fileName: "people.csv",
        validation: { valid: true, rowCount: 5, errors: [], warnings: [] },
        rowCountBefore: 5,
        rowCountAfter: 3,
        cleanedCsv: new Uint8Array(),
        enrichment: {
            enriched: true,
            enrichedColumns: ["region", "cca3"],
            matchedRows: 2,
            skippedRows: 1,
            enrichedCsv: new Uint8Array(),
        },
        downloadNames: { cleaned: "people_cleaned.csv", enriched: "people_cleaned_enriched.csv" },
        ...overrides,
    }
}

const notEnriched: PipelineResult["enrichment"] = {
    enriched: false,
    enrichedColumns: [],
    matchedRows: 0,
    skippedRows: 0,
    enrichedCsv: null,
}

test("renderReport shows file name, row counts, enriched columns and skipped rows", () => {
    const { html, chartData } = renderReport(makeResult())

    assert.ok(html.includes("people.csv"))
    assert.ok(html.includes(">5<"))
    assert.ok(html.includes(">3<"))
    assert.ok(html.includes("region, cca3"))
    assert.ok(html.includes(">1<"))
    assert.ok(html.includes('data-download="cleaned"'))
    assert.ok(html.includes('data-download="enriched"'))
    assert.ok(!html.includes("/report/"))
    assert.deepEqual(chartData, { rowBefore: 5, rowAfter: 3, wasEnriched: true, coverage: 67 })
})

test("renderReport escapes HTML-dangerous file names", () => {
    const { html } = renderReport(makeResult({ fileName: "<img src=x onerror=alert(1)>.csv" }))

    assert.ok(html.includes("&lt;img"))
    assert.ok(!html.includes("<img src=x"))
})

test("renderReport shows validation error and warning rows with labels and column names", () => {
    const { html } = renderReport(
        makeResult({
            validation: {
                valid: false,
                rowCount: 5,
                errors: [{ column: "notes", issue: "empty_column", count: 5 }],
                warnings: [{ column: "age", issue: "high_null_ratio", count: 3 }],
            },
        }),
    )

    assert.ok(html.includes("Empty column"))
    assert.ok(html.includes("notes"))
    assert.ok(html.includes("High null ratio"))
    assert.ok(html.includes("age"))
})

test("renderReport shows the not-enriched message and no enriched download when enrichment skipped", () => {
    const { html, chartData } = renderReport(makeResult({ enrichment: notEnriched }))

    assert.ok(html.includes("Not enriched (no country column detected)"))
    assert.ok(!html.includes('data-download="enriched"'))
    assert.ok(html.includes("none"))
    assert.equal(chartData.wasEnriched, false)
    assert.equal(chartData.coverage, 0)
})

test("renderReport computes coverage as matched over rows after, rounded", () => {
    const { chartData } = renderReport(makeResult({ rowCountAfter: 3 }))

    assert.equal(chartData.coverage, 67)
})

test("renderReport reports 0 coverage for zero rows without NaN", () => {
    const { html, chartData } = renderReport(
        makeResult({
            rowCountAfter: 0,
            enrichment: { ...makeResult().enrichment, matchedRows: 0, skippedRows: 0 },
        }),
    )

    assert.equal(chartData.coverage, 0)
    assert.ok(!html.includes("NaN"))
})
