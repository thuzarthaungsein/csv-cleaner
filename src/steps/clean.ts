import { quoteIdent, quoteLiteral, scalar, type SqlRunner } from "../engine/sqlRunner"

export interface CleanResult {
    rowCountBefore: number
    rowCountAfter: number
}

const EMAIL_COLUMN_NAMES = ["email", "e_mail", "email_address"]

export async function cleanCsv(runner: SqlRunner, inPath: string, outPath: string): Promise<CleanResult> {
    const source = `read_csv_auto(${quoteLiteral(inPath)})`

    const rowCountBefore = await scalar(
        runner,
        `SELECT COUNT(*)::INT AS "rowCountBefore" FROM ${source}`,
    )

    const columns = await runner.all(`DESCRIBE SELECT * FROM ${source}`)
    const columnNames = columns.map((c) => String(c.column_name))
    const columnTypes = new Map(
        columns.map((c) => [String(c.column_name), String(c.column_type)]),
    )

    const selectParts = columnNames.map((column) => {
        const lower = column.toLowerCase()
        const isVarchar = columnTypes.get(column) === "VARCHAR"
        const quoted = quoteIdent(column)
        if (EMAIL_COLUMN_NAMES.includes(lower)) {
            return isVarchar
                ? `NULLIF(LOWER(TRIM(${quoted})), '') AS ${quoted}`
                : quoted
        }
        if (lower.includes("date")) {
            return isVarchar
                ? `TRY_CAST(TRIM(${quoted}) AS DATE) AS ${quoted}`
                : quoted
        }
        return isVarchar
            ? `NULLIF(TRIM(${quoted}), '') AS ${quoted}`
            : quoted
    })

    const outputColumns = columnNames.map(quoteIdent).join(", ")

    await runner.exec(`
        COPY (
            SELECT ${outputColumns}
            FROM (
                SELECT ${selectParts.join(", ")}, ROW_NUMBER() OVER () AS __rn
                FROM ${source}
            )
            QUALIFY ROW_NUMBER() OVER (PARTITION BY ${outputColumns} ORDER BY __rn) = 1
            ORDER BY __rn
        ) TO ${quoteLiteral(outPath)} (HEADER, DELIMITER ',')
    `)

    const rowCountAfter = await scalar(
        runner,
        `SELECT COUNT(*)::INT AS "rowCountAfter" FROM read_csv_auto(${quoteLiteral(outPath)})`,
    )

    return { rowCountBefore, rowCountAfter }
}
