import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Database } from "duckdb-async"
import type { Row, SqlRunner } from "../../src/engine/sqlRunner"

export async function createNodeRunner(): Promise<SqlRunner & { close(): Promise<void> }> {
    const db = await Database.create(":memory:")
    const dir = await mkdtemp(join(tmpdir(), "csv-cleaner-"))
    return {
        all: (sql) => db.all(sql) as Promise<Row[]>,
        exec: async (sql) => {
            await db.exec(sql)
        },
        registerFile: (name, bytes) => writeFile(join(dir, name), bytes),
        readFile: async (name) => new Uint8Array(await readFile(join(dir, name))),
        dropFile: (name) => rm(join(dir, name)),
        path: (name) => join(dir, name),
        close: async () => {
            await db.close()
            await rm(dir, { recursive: true, force: true })
        },
    }
}
