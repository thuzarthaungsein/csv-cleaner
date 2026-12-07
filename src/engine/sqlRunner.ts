export type Row = Record<string, unknown>

export interface SqlRunner {
    all(sql: string): Promise<Row[]>
    exec(sql: string): Promise<void>
    registerFile(name: string, bytes: Uint8Array): Promise<void>
    readFile(name: string): Promise<Uint8Array>
    dropFile(name: string): Promise<void>
    path(name: string): string
}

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
