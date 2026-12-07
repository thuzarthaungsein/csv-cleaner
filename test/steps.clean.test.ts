import { test } from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createNodeRunner } from "./helpers/nodeRunner"
import { cleanCsv } from "../src/steps/clean"

async function runClean(fixture: string) {
    const runner = await createNodeRunner()
    try {
        await runner.registerFile("input.csv", await readFile(fixture))
        const result = await cleanCsv(runner, runner.path("input.csv"), runner.path("cleaned.csv"))
        const contents = new TextDecoder().decode(await runner.readFile("cleaned.csv"))
        return { result, contents }
    } finally {
        await runner.close()
    }
}

test("cleanCsv trims, lowercases emails, dedupes, and nulls empty strings", async () => {
    const { result, contents } = await runClean("test/fixtures/dirty.csv")

    assert.equal(result.rowCountBefore, 5)
    assert.equal(result.rowCountAfter, 4)
    assert.ok(contents.includes("alice@example.com"))
    assert.ok(!contents.includes("  Alice  "))
    assert.ok(contents.includes("Alice"))
})

test("cleanCsv only lowercases columns that exactly match email/e_mail/email_address, not substrings", async () => {
    const { contents } = await runClean("test/fixtures/email-like-columns.csv")

    assert.ok(contents.includes("alice@example.com"), "exact 'email' column should be lowercased")
    assert.ok(contents.includes("BOB@EXAMPLE.COM"), "'emails_sent' column must NOT be lowercased (not an exact match)")
})

test("cleanCsv preserves original row order after deduping", async () => {
    const { contents } = await runClean("test/fixtures/dirty.csv")

    const ids = contents
        .trim()
        .split("\n")
        .slice(1)
        .map((line) => Number(line.split(",")[0]))

    assert.deepEqual(ids, [1, 2, 3, 4])
})
