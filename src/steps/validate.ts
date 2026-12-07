import { quoteIdent, quoteLiteral, type SqlRunner } from "../engine/sqlRunner"

export interface ValidationError {
    column: string
    issue: string
    count: number
}

export interface ValidationWarning {
    column: string
    issue: string
    count?: number
}

export interface ValidationResult {
    valid: boolean
    rowCount: number
    errors: ValidationError[]
    warnings: ValidationWarning[]
}

async function scalar(runner: SqlRunner, sql: string): Promise<number> {
    const [row] = await runner.all(sql)
    return Number(Object.values(row)[0] ?? 0)
}

export async function validateCsv(runner: SqlRunner, filePath: string): Promise<ValidationResult> {
    const errors: ValidationError[] = []
    const warnings: ValidationWarning[] = []

    const source = `read_csv_auto(${quoteLiteral(filePath)})`
    const columns = await runner.all(
        `DESCRIBE SELECT * FROM ${source}`,
    )
    const columnNames = columns.map((c) => String(c.column_name))
    const columnTypes = new Map(
        columns.map((c) => [String(c.column_name), String(c.column_type)]),
    )

    const rowCount = await scalar(runner, 
        `SELECT COUNT(*)::INT AS "rowCount" FROM ${source}`,
    )

    for (const column of columnNames) {
        const quoted = quoteIdent(column)
        const isVarchar = columnTypes.get(column) === "VARCHAR"
        const nullCondition = isVarchar
            ? `${quoted} IS NULL OR ${quoted} = ''`
            : `${quoted} IS NULL`
        const nullCount = await scalar(runner, 
            `SELECT COUNT(*)::INT AS "nullCount" FROM ${source} WHERE ${nullCondition}`,
        )

        if (nullCount === rowCount && rowCount > 0) {
            errors.push({ column, issue: "empty_column", count: nullCount })
        } else if (nullCount > rowCount / 2) {
            warnings.push({ column, issue: "high_null_ratio", count: nullCount })
        }
    }

    const quotedColumnList = columnNames.map(quoteIdent).join(", ")
    const dupCount = await scalar(runner, `
        SELECT SUM(group_count)::INT AS "dupCount" FROM (
            SELECT COUNT(*) AS group_count FROM ${source}
            GROUP BY ${quotedColumnList}
            HAVING COUNT(*) > 1
        ) AS dups
    `)
    if (dupCount > 0) {
        errors.push({ column: "*", issue: "duplicate_row", count: dupCount })
    }

    for (const [column, type] of columnTypes) {
        if (type !== "VARCHAR") {
            continue
        }
        const quoted = quoteIdent(column)

        if (column.toLowerCase().includes("date")) {
            warnings.push({ column, issue: "type_mismatch" })
        }

        const nonNullCount = await scalar(runner, 
            `SELECT COUNT(*)::INT AS "nonNullCount" FROM ${source} WHERE ${quoted} IS NOT NULL AND ${quoted} != ''`,
        )
        if (nonNullCount === 0) {
            continue
        }
        const numericCount = await scalar(runner, `
            SELECT COUNT(*)::INT AS "numericCount" FROM ${source}
            WHERE regexp_matches(${quoted}, '^-?\\d+(\\.\\d+)?$')
        `)
        const numericRatio = numericCount / nonNullCount
        if (numericRatio >= 0.9 && numericCount < nonNullCount) {
            warnings.push({ column, issue: "numeric_mismatch", count: nonNullCount - numericCount })
        }
    }

    return {
        valid: errors.length === 0,
        rowCount,
        errors,
        warnings,
    }
}
