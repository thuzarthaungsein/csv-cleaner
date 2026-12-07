import { createWasmRunner } from "./engine/wasmRunner"
import type { SqlRunner } from "./engine/sqlRunner"
import { checkFileSize, friendlyError, runPipeline, type PipelineResult } from "./pipeline"
import { renderReport, type ReportChartData } from "./report"
import { fetchCountryCache } from "./steps/enrich"

// Chart.js is loaded from its CDN <script> tag and has no local types
declare const Chart: any

const HOVER_CLASSES = ["border-indigo-700", "bg-indigo-50", "dark:border-indigo-500", "dark:bg-indigo-950/30"]
const SELECTED_CLASSES = ["border-green-500", "bg-green-50", "dark:border-green-500", "dark:bg-green-950/30"]

function byId<T extends HTMLElement>(id: string): T {
    return document.getElementById(id) as T
}

const dropzone = byId<HTMLDivElement>("dropzone")
const dropzoneIdle = byId<HTMLDivElement>("dropzoneIdle")
const dropzoneSelected = byId<HTMLDivElement>("dropzoneSelected")
const selectedFileName = byId<HTMLDivElement>("selectedFileName")
const selectedFileSize = byId<HTMLDivElement>("selectedFileSize")
const fileInput = byId<HTMLInputElement>("fileInput")
const processButton = byId<HTMLButtonElement>("processButton")
const processButtonSpinner = byId<HTMLSpanElement>("processButtonSpinner")
const processButtonText = byId<HTMLSpanElement>("processButtonText")
const errorBanner = byId<HTMLDivElement>("errorBanner")
const errorBannerMessage = byId<HTMLDivElement>("errorBannerMessage")
const resultContainer = byId<HTMLDivElement>("resultContainer")

const countryCachePromise = fetchCountryCache()
let runnerPromise: Promise<SqlRunner> | null = null
let selectedFile: File | null = null
let isProcessing = false
let charts: Array<{ destroy(): void }> = []
let downloadUrls: string[] = []

function getRunner(): Promise<SqlRunner> {
    if (!runnerPromise) {
        runnerPromise = createWasmRunner()
        runnerPromise.catch(() => {
            runnerPromise = null
        })
    }
    return runnerPromise
}

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function showError(message: string) {
    errorBannerMessage.textContent = message
    errorBanner.classList.remove("hidden")
}

function hideError() {
    errorBanner.classList.add("hidden")
}

function setFile(file: File) {
    if (isProcessing) return
    hideError()
    dropzone.classList.remove(...HOVER_CLASSES, ...SELECTED_CLASSES)

    const sizeError = checkFileSize(file.size)
    if (sizeError) {
        selectedFile = null
        dropzoneIdle.classList.remove("hidden")
        dropzoneSelected.classList.add("hidden")
        showError(sizeError)
    } else {
        selectedFile = file
        dropzoneIdle.classList.add("hidden")
        dropzoneSelected.classList.remove("hidden")
        selectedFileName.textContent = file.name
        selectedFileSize.textContent = `${formatFileSize(file.size)} · click to change`
        dropzone.classList.add(...SELECTED_CLASSES)
    }
    processButton.disabled = selectedFile === null
}

function setLoading(isLoading: boolean) {
    isProcessing = isLoading
    dropzone.setAttribute("aria-disabled", String(isLoading))
    dropzone.classList.toggle("cursor-not-allowed", isLoading)
    processButton.disabled = isLoading || selectedFile === null
    processButtonSpinner.classList.toggle("hidden", !isLoading)
    processButtonText.textContent = isLoading ? "Processing…" : "Process"
}

function destroyCharts() {
    for (const chart of charts) {
        chart.destroy()
    }
    charts = []
}

function renderChartsInto(chartData: ReportChartData) {
    charts.push(new Chart(byId("rowCountChart"), {
        type: "bar",
        data: {
            labels: ["Before", "After"],
            datasets: [{ label: "Row count", data: [chartData.rowBefore, chartData.rowAfter], backgroundColor: ["#94a3b8", "#818CF8"] }],
        },
    }))
    if (chartData.wasEnriched) {
        charts.push(new Chart(byId("coverageChart"), {
            type: "bar",
            data: {
                labels: ["Enrichment coverage %"],
                datasets: [{ label: "Coverage", data: [chartData.coverage], backgroundColor: ["#34d399"] }],
            },
            options: { scales: { y: { max: 100 } } },
        }))
    }
}

function revokeDownloads() {
    for (const url of downloadUrls) {
        URL.revokeObjectURL(url)
    }
    downloadUrls = []
}

function wireDownload(kind: "cleaned" | "enriched", bytes: Uint8Array | null, fileName: string) {
    const button = resultContainer.querySelector<HTMLButtonElement>(`[data-download="${kind}"]`)
    if (!button || !bytes) {
        return
    }
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "text/csv" }))
    downloadUrls.push(url)
    button.addEventListener("click", () => {
        const link = document.createElement("a")
        link.href = url
        link.download = fileName
        link.click()
    })
}

function showResult(result: PipelineResult) {
    const { html, chartData } = renderReport(result)
    resultContainer.innerHTML = html
    renderChartsInto(chartData)
    wireDownload("cleaned", result.cleanedCsv, result.downloadNames.cleaned)
    wireDownload("enriched", result.enrichment.enrichedCsv, result.downloadNames.enriched)
}

dropzone.addEventListener("click", () => {
    if (!isProcessing) {
        fileInput.click()
    }
})

fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0]
    if (file) {
        setFile(file)
    }
    fileInput.value = ""
})

dropzone.addEventListener("dragover", (event) => {
    event.preventDefault()
    if (isProcessing) return
    dropzone.classList.add(...HOVER_CLASSES)
})

dropzone.addEventListener("dragleave", () => {
    if (!selectedFile) {
        dropzone.classList.remove(...HOVER_CLASSES)
    }
})

dropzone.addEventListener("drop", (event) => {
    event.preventDefault()
    const file = event.dataTransfer?.files[0]
    if (file) {
        setFile(file)
    }
})

processButton.addEventListener("click", async () => {
    const file = selectedFile
    if (!file || isProcessing) return
    hideError()
    destroyCharts()
    revokeDownloads()
    resultContainer.innerHTML = ""
    setLoading(true)

    try {
        const [runner, cache, buffer] = await Promise.all([getRunner(), countryCachePromise, file.arrayBuffer()])
        const result = await runPipeline(runner, { fileName: file.name, bytes: new Uint8Array(buffer) }, cache)
        showResult(result)
    } catch (error) {
        console.error(error)
        showError(friendlyError(error))
    } finally {
        setLoading(false)
    }
})
