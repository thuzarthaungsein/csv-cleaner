import * as duckdb from "@duckdb/duckdb-wasm"
import type { ClosableSqlRunner, Row } from "./sqlRunner"

export async function createWasmRunner(): Promise<ClosableSqlRunner> {
    const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles())
    const workerUrl = URL.createObjectURL(
        new Blob([`importScripts(${JSON.stringify(bundle.mainWorker)});`], { type: "text/javascript" }),
    )
    const worker = new Worker(workerUrl)
    const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker)
    let connection: duckdb.AsyncDuckDBConnection
    try {
        // jsDelivr bundles are mvp/eh only, so there is no pthread worker and no COOP/COEP requirement
        await db.instantiate(bundle.mainModule, null)
        connection = await db.connect()
        await connection.query("SET autoinstall_known_extensions = false")
        await connection.query("SET autoload_known_extensions = false")
    } catch (error) {
        worker.terminate()
        throw error
    } finally {
        URL.revokeObjectURL(workerUrl)
    }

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
        close: () => db.terminate(),
    }
}
