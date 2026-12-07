import type { SqlRunner } from "./engine/sqlRunner"
import { validateCsv, type ValidationResult } from "./steps/validate"
import { cleanCsv } from "./steps/clean"
import { enrichCsv, type CountryRecord, type EnrichResult } from "./steps/enrich"

export const MAX_FILE_BYTES = 100 * 1024 * 1024

const INPUT = "input.csv"
const CLEANED = "cleaned.csv"
const ENRICHED = "enriched.csv"

export interface PipelineInput {
    fileName: string
    bytes: Uint8Array
}

export interface PipelineResult {
    fileName: string
    validation: ValidationResult
    rowCountBefore: number
    rowCountAfter: number
    cleanedCsv: Uint8Array
    enrichment: EnrichResult & { enrichedCsv: Uint8Array | null }
    downloadNames: { cleaned: string, enriched: string }
}

export async function runPipeline(
    runner: SqlRunner,
    input: PipelineInput,
    cache: Map<string, CountryRecord>,
): Promise<PipelineResult> {
    try {
        await runner.registerFile(INPUT, input.bytes)
        const validation = await validateCsv(runner, runner.path(INPUT))
        const { rowCountBefore, rowCountAfter } = await cleanCsv(runner, runner.path(INPUT), runner.path(CLEANED))
        const cleanedCsv = await runner.readFile(CLEANED)
        const enrichResult = await enrichCsv(runner, runner.path(CLEANED), runner.path(ENRICHED), cache)
        const enrichedCsv = enrichResult.enriched ? await runner.readFile(ENRICHED) : null
        return {
            fileName: input.fileName,
            validation,
            rowCountBefore,
            rowCountAfter,
            cleanedCsv,
            enrichment: { ...enrichResult, enrichedCsv },
            downloadNames: downloadNames(input.fileName),
        }
    } finally {
        for (const name of [INPUT, CLEANED, ENRICHED]) {
            try {
                await runner.dropFile(name)
            } catch {
                // dropping a never-registered file throws; cleanup must not mask the original error
            }
        }
    }
}

export function checkFileSize(sizeBytes: number): string | null {
    if (sizeBytes <= MAX_FILE_BYTES) {
        return null
    }
    const megabytes = (sizeBytes / (1024 * 1024)).toFixed(1)
    return `This file is ${megabytes} MB. CSV Cleaner works in your browser and supports files up to 100 MB. Try splitting the file.`
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : ""
}

function isOutOfMemoryError(error: unknown): boolean {
    return /out of memory|allocation failed|RangeError|memory access out of bounds|Aborted/i.test(errorMessage(error))
        || error instanceof RangeError
}

export function isCsvParseError(error: unknown): boolean {
    return !isOutOfMemoryError(error) && /csv error|could not convert|invalid unicode|sniff/i.test(errorMessage(error))
}

export function friendlyError(error: unknown): string {
    if (isOutOfMemoryError(error)) {
        return "This file is too large to process in your browser. Try splitting it into smaller files."
    }
    if (isCsvParseError(error)) {
        return "We couldn't read this file as a CSV. Check that it's a comma-separated file with a header row."
    }
    return "Something went wrong while processing your file."
}

export function downloadNames(fileName: string): { cleaned: string, enriched: string } {
    const base = fileName.replace(/\.[^./\\]*$/, "")
    return { cleaned: `${base}_cleaned.csv`, enriched: `${base}_cleaned_enriched.csv` }
}
