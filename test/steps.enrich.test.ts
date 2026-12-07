import { test } from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createNodeRunner } from "./helpers/nodeRunner"
import { buildCountryCache, enrichCsv } from "../src/steps/enrich"
import type { CountryRecord } from "../src/steps/enrich"

const FIXTURE_COUNTRIES: CountryRecord[] = [
    { name: "United States", cca2: "US", cca3: "USA", region: "Americas" },
    { name: "France", cca2: "FR", cca3: "FRA", region: "Europe" },
]

async function runEnrich(fixture: string, cache: Map<string, CountryRecord>) {
    const runner = await createNodeRunner()
    try {
        await runner.registerFile("input.csv", await readFile(fixture))
        const result = await enrichCsv(runner, runner.path("input.csv"), runner.path("enriched.csv"), cache)
        const contents = result.enriched
            ? new TextDecoder().decode(await runner.readFile("enriched.csv"))
            : ""
        const lookupLeft = await runner.readFile("lookup.csv").then(() => true, () => false)
        return { result, contents, lookupLeft }
    } finally {
        await runner.close()
    }
}

test("enrichCsv joins on country name or ISO code and tracks skipped rows", async () => {
    const { result, contents } = await runEnrich("test/fixtures/with_country.csv", buildCountryCache(FIXTURE_COUNTRIES))

    assert.equal(result.enriched, true)
    assert.equal(result.matchedRows, 2)
    assert.equal(result.skippedRows, 1)
    assert.deepEqual(result.enrichedColumns, ["region", "cca3"])
    assert.ok(contents.includes("Americas"))
    assert.ok(contents.includes("Europe"))
})

test("enrichCsv skips gracefully when no country column is present", async () => {
    const { result } = await runEnrich("test/fixtures/no_country.csv", buildCountryCache(FIXTURE_COUNTRIES))

    assert.equal(result.enriched, false)
    assert.equal(result.matchedRows, 0)
    assert.equal(result.skippedRows, 0)
    assert.deepEqual(result.enrichedColumns, [])
})

test("enrichCsv skips gracefully when the cache is empty", async () => {
    const { result } = await runEnrich("test/fixtures/with_country.csv", buildCountryCache([]))

    assert.equal(result.enriched, false)
    assert.equal(result.matchedRows, 0)
})

test("enrichCsv keeps row order and appends region and cca3 as the last two columns", async () => {
    const { contents } = await runEnrich("test/fixtures/with_country.csv", buildCountryCache(FIXTURE_COUNTRIES))

    const lines = contents.trim().split("\n")
    assert.ok(lines[0].endsWith(",region,cca3"))
    assert.deepEqual(lines.slice(1), [
        "1,Alice,United States,Americas,USA",
        "2,Bob,FR,Europe,FRA",
        "3,Carol,Wakanda,,",
    ])
})

test("enrichCsv leaves no lookup file registered after it runs", async () => {
    const { lookupLeft } = await runEnrich("test/fixtures/with_country.csv", buildCountryCache(FIXTURE_COUNTRIES))

    assert.equal(lookupLeft, false)
})

test("enrichCsv enriches country values containing commas and quotes and keeps row order", async () => {
    const cache = buildCountryCache([
        ...FIXTURE_COUNTRIES,
        { name: 'Korea, Republic of "South"', cca2: "KR", cca3: "KOR", region: "Asia" },
    ])
    const { result, contents } = await runEnrich("test/fixtures/country_special_chars.csv", cache)

    assert.equal(result.matchedRows, 3)
    assert.equal(result.skippedRows, 0)
    assert.deepEqual(contents.trim().split("\n").slice(1), [
        "1,Alice,United States,Americas,USA",
        '2,Bob,"Korea, Republic of ""South""",Asia,KOR',
        "3,Carol,France,Europe,FRA",
    ])
})

test("enrichCsv handles a file where no country matches the cache", async () => {
    const { result, contents } = await runEnrich("test/fixtures/country_no_match.csv", buildCountryCache(FIXTURE_COUNTRIES))

    assert.equal(result.matchedRows, 0)
    assert.equal(result.skippedRows, 3)
    assert.deepEqual(contents.trim().split("\n").slice(1), [
        "1,Alice,Atlantis,,",
        "2,Bob,Wakanda,,",
        "3,Carol,Narnia,,",
    ])
})

test("enrichCsv does not multiply rows for repeated, blank, unmatched, and case-variant countries", async () => {
    const { result, contents } = await runEnrich("test/fixtures/country_mixed.csv", buildCountryCache(FIXTURE_COUNTRIES))

    assert.equal(result.matchedRows, 3)
    assert.equal(result.skippedRows, 2)
    assert.deepEqual(contents.trim().split("\n").slice(1), [
        "1,Alice,France,Europe,FRA",
        "2,Bob,FRANCE,Europe,FRA",
        "3,Carol,,,",
        "4,Dan,Wakanda,,",
        "5,Eve,France,Europe,FRA",
    ])
})
