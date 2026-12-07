import { describeColumns, quoteIdent, quoteLiteral, scalar, type SqlRunner } from "../engine/sqlRunner"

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
        const response = await fetch("https://raw.githubusercontent.com/mledoze/countries/master/countries.json", {
            signal: AbortSignal.timeout(10_000),
        })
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

    const quotedCountry = quoteIdent(countryColumn)
    const values = await runner.all(
        `SELECT CAST(${quotedCountry} AS VARCHAR) AS __country, COUNT(*) AS __n
         FROM ${source} WHERE ${quotedCountry} IS NOT NULL GROUP BY 1`,
    )
    const totalRows = await scalar(runner, `SELECT COUNT(*)::INT AS "totalRows" FROM ${source}`)

    let matchedRows = 0
    const lines = ["__country,region,cca3"]
    for (const row of values) {
        const country = String(row.__country)
        const match = cache.get(country.toLowerCase())
        if (match) {
            matchedRows += Number(row.__n)
            lines.push([country, match.region, match.cca3].map(csvField).join(","))
        }
    }

    await runner.registerFile("lookup.csv", new TextEncoder().encode(lines.join("\n") + "\n"))
    try {
        await runner.exec(`
            COPY (
                SELECT src.* EXCLUDE (__rn), lookup.region, lookup.cca3
                FROM (
                    SELECT *, ROW_NUMBER() OVER () AS __rn FROM ${source}
                ) AS src
                LEFT JOIN read_csv(
                    ${quoteLiteral(runner.path("lookup.csv"))},
                    header = true, delim = ',', quote = '"', escape = '"',
                    columns = {'__country': 'VARCHAR', 'region': 'VARCHAR', 'cca3': 'VARCHAR'}
                ) AS lookup
                    ON CAST(src.${quotedCountry} AS VARCHAR) = lookup.__country
                ORDER BY src.__rn
            ) TO ${quoteLiteral(outPath)} (HEADER, DELIMITER ',')
        `)
    } finally {
        try {
            await runner.dropFile("lookup.csv")
        } catch {
            // cleanup must not mask the original error
        }
    }

    return {
        enriched: true,
        enrichedColumns: ["region", "cca3"],
        matchedRows,
        skippedRows: totalRows - matchedRows,
    }
}
