import type { PipelineResult } from "./pipeline"

export interface ReportChartData {
    rowBefore: number
    rowAfter: number
    wasEnriched: boolean
    coverage: number
}

interface Finding {
    column: string
    issue: string
    count?: number
}

const ISSUE_LABELS: Record<string, string> = {
    empty_column: "Empty column",
    duplicate_row: "Duplicate rows found",
    high_null_ratio: "High null ratio",
    numeric_mismatch: "Mostly numeric, has non-numeric values",
    type_mismatch: "Looks like a date but isn't",
}

const ROW_CLASS = "block md:table-row hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors py-2 md:py-0"
const TH_CLASS = "block md:table-cell px-5 pt-3 pb-0.5 md:p-3 md:px-5 text-xs md:text-sm font-medium text-slate-500 dark:text-slate-400 uppercase md:normal-case tracking-wide md:tracking-normal md:whitespace-nowrap md:w-px"
const TD_BASE = "block md:table-cell px-5 pb-3 pt-0.5 md:p-3 md:px-5"

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
}

function describeFinding(finding: Finding): string {
    const label = escapeHtml(ISSUE_LABELS[finding.issue] ?? finding.issue)
    const columnPart = finding.column === "*" ? "" : ` — <span class="font-mono">${escapeHtml(finding.column)}</span>`
    const countPart = finding.count !== undefined ? ` (<span class="font-mono">${finding.count}</span>)` : ""
    return `${label}${columnPart}${countPart}`
}

function renderFindingRow(finding: Finding, colorClass: string): string {
    return `<tr class="${ROW_CLASS}"><th class="${TH_CLASS}">Validation</th><td class="${TD_BASE} ${colorClass} font-medium">${describeFinding(finding)}</td></tr>`
}

function renderFindingsRows(result: PipelineResult): string {
    const errorRows = result.validation.errors.map((finding) => renderFindingRow(finding, "text-red-600 dark:text-red-400"))
    const warningRows = result.validation.warnings.map((finding) => renderFindingRow(finding, "text-amber-600 dark:text-amber-400"))
    return [...errorRows, ...warningRows].join("")
}

export function renderReport(result: PipelineResult): { html: string, chartData: ReportChartData } {
    const fileName = escapeHtml(result.fileName)
    const rowBefore = result.rowCountBefore
    const rowAfter = result.rowCountAfter
    const { enrichment } = result
    const skipped = enrichment.skippedRows
    const wasEnriched = enrichment.enriched
    const coverage = wasEnriched && rowAfter > 0 ? Math.round((enrichment.matchedRows / rowAfter) * 100) : 0
    const enrichedColumns = escapeHtml(wasEnriched ? enrichment.enrichedColumns.join(", ") : "none")
    const statusBadgeClass = "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-400"

    const html = `


        <div class="bg-white dark:bg-slate-900 dark:shadow-none rounded-xl shadow overflow-hidden border border-slate-200 dark:border-slate-800">
            <div class="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60">
                <h2 class="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide">Summary</h2>
            </div>
            <table class="w-full text-left block md:table">
                <tbody class="block md:table-row-group divide-y divide-slate-100 dark:divide-slate-800">
                    <tr class="${ROW_CLASS}"><th class="${TH_CLASS}">Status</th><td class="${TD_BASE} text-slate-900 dark:text-slate-100"><span class="px-3 py-1 rounded-full text-xs font-mono font-semibold uppercase tracking-wide ${statusBadgeClass}">done</span></td></tr>
                    <tr class="${ROW_CLASS}"><th class="${TH_CLASS}">Filename</th><td class="${TD_BASE} text-slate-900 dark:text-slate-100 font-mono text-sm break-all">${fileName}</td></tr>
                    <tr class="${ROW_CLASS}"><th class="${TH_CLASS}">Row count before</th><td class="${TD_BASE} text-slate-900 dark:text-slate-100 font-mono font-semibold">${rowBefore}</td></tr>
                    <tr class="${ROW_CLASS}"><th class="${TH_CLASS}">Row count after</th><td class="${TD_BASE} text-slate-900 dark:text-slate-100 font-mono font-semibold">${rowAfter}</td></tr>
                    <tr class="${ROW_CLASS}"><th class="${TH_CLASS}">Enriched columns</th><td class="${TD_BASE} text-slate-900 dark:text-slate-100 font-mono text-sm">${enrichedColumns}</td></tr>
                    <tr class="${ROW_CLASS}"><th class="${TH_CLASS}">Skipped rows</th><td class="${TD_BASE} text-red-600 dark:text-red-400 font-mono font-semibold">${skipped}</td></tr>
                    ${renderFindingsRows(result)}
                </tbody>
            </table>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div class="bg-white dark:bg-slate-900 dark:shadow-none rounded-lg shadow p-5 border border-slate-200 dark:border-slate-800">
            <div class="flex items-center gap-2 mb-3">
                <span class="inline-block w-2.5 h-2.5 rounded-full bg-indigo-500 dark:bg-indigo-400"></span>
                <h2 class="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide">Row Count</h2>
            </div>
            <canvas id="rowCountChart"></canvas>
        </div>
        <div class="bg-white dark:bg-slate-900 dark:shadow-none rounded-lg shadow p-5 border border-slate-200 dark:border-slate-800">
            <div class="flex items-center gap-2 mb-3">
                <span class="inline-block w-2.5 h-2.5 rounded-full bg-green-500 dark:bg-green-400"></span>
                <h2 class="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide">Enrichment Coverage</h2>
            </div>
            ${
                wasEnriched
                    ? `<canvas id="coverageChart"></canvas>`
                    : `<div class="flex items-center justify-center h-48 text-slate-400 dark:text-slate-600 italic text-sm">Not enriched (no country column detected)</div>`
            }
        </div>
        </div>

        <div class="flex flex-col sm:flex-row gap-3">
        <button type="button" data-download="cleaned" class="flex items-center justify-center gap-2 w-full px-4 py-2 rounded-lg bg-indigo-700 dark:bg-indigo-500 text-white text-sm font-semibold shadow hover:bg-indigo-800 dark:hover:bg-indigo-400 transition-colors">Download Cleaned CSV</button>
        ${
            wasEnriched
                ? `<button type="button" data-download="enriched" class="flex items-center justify-center gap-2 w-full px-4 py-2 rounded-lg bg-green-600 dark:bg-green-500 text-white text-sm font-semibold shadow hover:bg-green-700 dark:hover:bg-green-400 transition-colors">Download Enriched CSV</button>`
                : ""
        }
        </div>
        `

    return { html, chartData: { rowBefore, rowAfter, wasEnriched, coverage } }
}
