import { describeColumns, quoteIdent, quoteLiteral, type SqlRunner } from "../engine/sqlRunner"

export interface CountryRecord {
    name: string
    officialName?: string
    cca2: string
    cca3: string
    region: string
}

export interface EnrichResult {
    enriched: boolean
    enrichedColumns: string[]
    matchedRows: number
    skippedRows: number
}

const COUNTRY_COLUMN_NAMES = ["country", "country_name", "country_code", "iso_code", "iso2", "iso3"]

const NOT_ENRICHED: EnrichResult = { enriched: false, enrichedColumns: [], matchedRows: 0, skippedRows: 0 }

export function buildCountryCache(countries: CountryRecord[]): Map<string, CountryRecord> {
    const cache = new Map<string, CountryRecord>()
    for (const country of countries) {
        cache.set(country.name.toLowerCase(), country)
        if (country.officialName) {
            cache.set(country.officialName.toLowerCase(), country)
        }
        cache.set(country.cca2.toLowerCase(), country)
        cache.set(country.cca3.toLowerCase(), country)
    }
    return cache
}

export async function fetchCountryCache(): Promise<Map<string, CountryRecord>> {
    try {
        const response = await fetch("https://raw.githubusercontent.com/mledoze/countries/master/countries.json")
        if (!response.ok) {
            console.warn(`country data fetch failed with status ${response.status}; enrichment disabled`)
            return new Map()
        }
        const data = (await response.json()) as Array<{
            name: { common: string; official: string }
            cca2: string
            cca3: string
            region: string
        }>
        const countries: CountryRecord[] = data.map((entry) => ({
            name: entry.name.common,
            officialName: entry.name.official,
            cca2: entry.cca2,
            cca3: entry.cca3,
            region: entry.region,
        }))
        return buildCountryCache(countries)
    } catch (error) {
        console.warn("country data fetch threw; enrichment disabled:", error)
        return new Map()
    }
}

function csvField(value: string): string {
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

export async function enrichCsv(
    runner: SqlRunner,
    inPath: string,
    outPath: string,
    cache: Map<string, CountryRecord>,
): Promise<EnrichResult> {
    if (cache.size === 0) {
        return NOT_ENRICHED
    }

    const source = `read_csv_auto(${quoteLiteral(inPath)})`
    const { names } = await describeColumns(runner, source)
    const countryColumn = names.find((column) => COUNTRY_COLUMN_NAMES.includes(column.toLowerCase()))
    if (!countryColumn) {
        return NOT_ENRICHED
    }

    const rows = await runner.all(
        `SELECT ROW_NUMBER() OVER () AS __rn, ${quoteIdent(countryColumn)} AS __country FROM ${source}`,
    )

    let matchedRows = 0
    const lines = ["__rn,region,cca3"]
    for (const row of rows) {
        const match = cache.get(String(row.__country ?? "").toLowerCase())
        if (match) {
            matchedRows++
        }
        lines.push([String(row.__rn), match?.region ?? "", match?.cca3 ?? ""].map(csvField).join(","))
    }

    await runner.registerFile("lookup.csv", new TextEncoder().encode(lines.join("\n") + "\n"))
    try {
        await runner.exec(`
            COPY (
                SELECT src.* EXCLUDE (__rn), lookup.region, lookup.cca3
                FROM (
                    SELECT *, ROW_NUMBER() OVER () AS __rn FROM ${source}
                ) AS src
                LEFT JOIN read_csv_auto(${quoteLiteral(runner.path("lookup.csv"))}, all_varchar = true) AS lookup
                    ON src.__rn = CAST(lookup.__rn AS BIGINT)
                ORDER BY src.__rn
            ) TO ${quoteLiteral(outPath)} (HEADER, DELIMITER ',')
        `)
    } finally {
        await runner.dropFile("lookup.csv")
    }

    return {
        enriched: true,
        enrichedColumns: ["region", "cca3"],
        matchedRows,
        skippedRows: rows.length - matchedRows,
    }
}
