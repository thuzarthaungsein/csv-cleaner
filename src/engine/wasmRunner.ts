import * as duckdb from "@duckdb/duckdb-wasm"
import type { Row, SqlRunner } from "./sqlRunner"

export async function createWasmRunner(): Promise<SqlRunner> {
    const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles())
    const workerUrl = URL.createObjectURL(
        new Blob([`importScripts(${JSON.stringify(bundle.mainWorker)});`], { type: "text/javascript" }),
    )
    const worker = new Worker(workerUrl)
    const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker)
    // jsDelivr bundles are mvp/eh only, so there is no pthread worker and no COOP/COEP requirement
    await db.instantiate(bundle.mainModule, null)
    URL.revokeObjectURL(workerUrl)
    const connection = await db.connect()

    return {
        all: async (sql) => {
            const table = await connection.query(sql)
            return table.toArray().map((row) => row.toJSON() as Row)
        },
        exec: async (sql) => {
            await connection.query(sql)
        },
        registerFile: (name, bytes) => db.registerFileBuffer(name, bytes),
        readFile: (name) => db.copyFileToBuffer(name),
        dropFile: async (name) => {
            await db.dropFile(name)
        },
        path: (name) => name,
    }
}
