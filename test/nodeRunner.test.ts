import { test } from "node:test"
import assert from "node:assert/strict"
import { createNodeRunner } from "./helpers/nodeRunner"
import { quoteIdent, quoteLiteral } from "../src/engine/sqlRunner"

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
