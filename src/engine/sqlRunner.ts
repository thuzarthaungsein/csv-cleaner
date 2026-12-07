export type Row = Record<string, unknown>

export interface SqlRunner {
    all(sql: string): Promise<Row[]>
    exec(sql: string): Promise<void>
    registerFile(name: string, bytes: Uint8Array): Promise<void>
    readFile(name: string): Promise<Uint8Array>
    dropFile(name: string): Promise<void>
    path(name: string): string
}

export type ClosableSqlRunner = SqlRunner & { close(): Promise<void> }

export function quoteIdent(identifier: string): string {
    return `"${identifier.replaceAll('"', '""')}"`
}

export function quoteLiteral(value: string): string {
    return `'${value.replaceAll("'", "''")}'`
}

export async function scalar(runner: SqlRunner, sql: string): Promise<number> {
    const [row] = await runner.all(sql)
    return Number(Object.values(row)[0] ?? 0)
}

export async function describeColumns(
    runner: SqlRunner,
    source: string,
): Promise<{ names: string[], types: Map<string, string> }> {
    const columns = await runner.all(`DESCRIBE SELECT * FROM ${source}`)
    return {
        names: columns.map((c) => String(c.column_name)),
        types: new Map(columns.map((c) => [String(c.column_name), String(c.column_type)])),
    }
}
