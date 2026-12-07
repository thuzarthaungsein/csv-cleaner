import { test } from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createNodeRunner } from "./helpers/nodeRunner"
import { buildCountryCache } from "../src/steps/enrich"
import type { CountryRecord } from "../src/steps/enrich"
import { MAX_FILE_BYTES, checkFileSize, downloadNames, friendlyError, isCsvParseError, runPipeline } from "../src/pipeline"

const FIXTURE_COUNTRIES: CountryRecord[] = [
    { name: "United States", cca2: "US", cca3: "USA", region: "Americas" },
    { name: "France", cca2: "FR", cca3: "FRA", region: "Europe" },
]

const cache = buildCountryCache(FIXTURE_COUNTRIES)
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const headerOf = (bytes: Uint8Array) => decode(bytes).split("\n")[0].trim()

async function run(fixture: string, countryCache = cache) {
    const runner = await createNodeRunner()
    try {
        const bytes = new Uint8Array(await readFile(`test/fixtures/${fixture}`))
        return await runPipeline(runner, { fileName: fixture, bytes }, countryCache)
    } finally {
        await runner.close()
    }
}

test("runPipeline returns validation, row counts, and a cleaned CSV for dirty.csv", async () => {
    const result = await run("dirty.csv")
    const inputHeader = headerOf(new Uint8Array(await readFile("test/fixtures/dirty.csv")))

    assert.ok(result.rowCountBefore > result.rowCountAfter)
    assert.equal(headerOf(result.cleanedCsv), inputHeader)
    assert.equal(result.validation.rowCount, result.rowCountBefore)
})

test("runPipeline cleaned CSV never contains enrichment columns", async () => {
    const result = await run("with_country.csv")

    assert.ok(!/region|cca3/.test(headerOf(result.cleanedCsv)))
    assert.ok(result.enrichment.enriched)
    assert.ok(headerOf(result.enrichment.enrichedCsv!).endsWith("region,cca3"))
})

test("runPipeline skips enrichment when the cache is empty", async () => {
    const result = await run("with_country.csv", buildCountryCache([]))

    assert.equal(result.enrichment.enriched, false)
    assert.equal(result.enrichment.enrichedCsv, null)
})

test("runPipeline still completes and records findings for empty-column.csv and multi-duplicate.csv", async () => {
    const emptyColumn = await run("empty-column.csv")
    const emptyError = emptyColumn.validation.errors.find((e) => e.column === "notes" && e.issue === "empty_column")
    assert.equal(emptyError?.count, 3)
    assert.ok(emptyColumn.cleanedCsv.length > 0)

    const multiDuplicate = await run("multi-duplicate.csv")
    const dupError = multiDuplicate.validation.errors.find((e) => e.column === "*" && e.issue === "duplicate_row")
    assert.equal(dupError?.count, 5)
    assert.ok(multiDuplicate.cleanedCsv.length > 0)
})

test("runPipeline handles a header-only CSV", async () => {
    const result = await run("header-only.csv")

    assert.equal(result.rowCountBefore, 0)
    assert.equal(result.rowCountAfter, 0)
})

test("runPipeline rejects garbage bytes and leaves no virtual files behind", async () => {
    const runner = await createNodeRunner()
    try {
        const bytes = new Uint8Array(await readFile("test/fixtures/garbage.csv"))
        await assert.rejects(runPipeline(runner, { fileName: "garbage.csv", bytes }, cache))
        for (const name of ["input.csv", "cleaned.csv", "enriched.csv"]) {
            await assert.rejects(runner.readFile(name))
        }
    } finally {
        await runner.close()
    }
})

test("runPipeline can run twice on one runner without leaking the first file", async () => {
    const runner = await createNodeRunner()
    try {
        const first = new Uint8Array(await readFile("test/fixtures/with_country.csv"))
        const second = new Uint8Array(await readFile("test/fixtures/valid.csv"))
        await runPipeline(runner, { fileName: "with_country.csv", bytes: first }, cache)
        const result = await runPipeline(runner, { fileName: "valid.csv", bytes: second }, cache)

        assert.equal(headerOf(result.cleanedCsv), headerOf(second))
    } finally {
        await runner.close()
    }
})

test("checkFileSize allows exactly 100 MB and rejects one byte more with the exact message", () => {
    assert.equal(checkFileSize(MAX_FILE_BYTES), null)
    assert.equal(
        checkFileSize(MAX_FILE_BYTES + 1),
        "This file is 100.0 MB. CSV Cleaner works in your browser and supports files up to 100 MB. Try splitting the file.",
    )
})

test("friendlyError maps out-of-memory errors to the size message and parse errors to a CSV message", () => {
    assert.ok(friendlyError(new Error("Out of Memory Error: x")).includes("too large to process in your browser"))
    assert.equal(
        friendlyError(new Error("Invalid Input Error: CSV Error on Line: 1")),
        "We couldn't read this file as a CSV. Check that it's a comma-separated file with a header row.",
    )
    assert.equal(friendlyError(new Error("boom")), "Something went wrong while processing your file.")
    assert.equal(friendlyError("boom"), "Something went wrong while processing your file.")
    assert.equal(friendlyError(undefined), "Something went wrong while processing your file.")
})

test("friendlyError maps WASM allocation and abort errors to the size message", () => {
    const messages = [
        "Array buffer allocation failed",
        "RangeError: Maximum call stack size exceeded",
        "RuntimeError: memory access out of bounds",
        "Aborted(). Build with -sASSERTIONS for more info.",
    ]
    for (const message of messages) {
        assert.ok(friendlyError(new Error(message)).includes("too large to process in your browser"), message)
    }
    assert.ok(friendlyError(new RangeError("Invalid typed array length")).includes("too large to process in your browser"))
})

test("isCsvParseError is true only for CSV parse errors", () => {
    assert.equal(isCsvParseError(new Error("Invalid Input Error: CSV Error on Line: 1")), true)
    assert.equal(isCsvParseError(new Error("Invalid unicode (byte sequence mismatch) detected")), true)
    assert.equal(isCsvParseError(new Error("Out of Memory Error: x")), false)
    assert.equal(isCsvParseError(new Error("Aborted()")), false)
    assert.equal(isCsvParseError(new Error("boom")), false)
    assert.equal(isCsvParseError("CSV Error"), false)
})

test("downloadNames strips the extension and appends the suffixes", () => {
    assert.deepEqual(downloadNames("q3 report.csv"), {
        cleaned: "q3 report_cleaned.csv",
        enriched: "q3 report_cleaned_enriched.csv",
    })
})
