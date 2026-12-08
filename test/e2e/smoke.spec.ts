import { readFile, writeFile } from "node:fs/promises"
import { expect, test, type Page, type Request } from "@playwright/test"

const PROMISE_COPY = "Your CSV is processed entirely in your browser. We never see your data. No account required."
const OWN_HOST = new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:4173").hostname
const ALLOWED_HOSTS = [
    OWN_HOST,
    "cdn.tailwindcss.com",
    "cdn.jsdelivr.net",
    "raw.githubusercontent.com",
    "gc.zgo.at",
    "csv-cleaner.goatcounter.com",
]
const FIXTURE_VALUES = ["France", "Alice", "Carol", "Wakanda", "United States"]

async function processFile(page: Page, file: string | { name: string, mimeType: string, buffer: Buffer }) {
    await page.setInputFiles("#fileInput", file)
    await page.click("#processButton")
}

test("processes a CSV in the browser and sends no file data over the network", async ({ page }) => {
    const requests: Request[] = []
    page.on("request", (request) => requests.push(request))

    await page.goto("/")
    const promises = page.getByText(PROMISE_COPY)
    await expect(promises).toHaveCount(2)
    await expect(promises.first()).toBeVisible()
    await expect(promises.last()).toBeVisible()
    expect(await page.evaluate(() => document.compatMode)).toBe("CSS1Compat")
    expect(await page.locator("body").innerText()).not.toContain("return `")

    await processFile(page, "test/fixtures/with_country.csv")
    await expect(page.getByRole("heading", { name: "Summary" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Download Cleaned CSV" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Download Enriched CSV" })).toBeVisible()

    const downloadPromise = page.waitForEvent("download")
    await page.getByRole("button", { name: "Download Cleaned CSV" }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe("with_country_cleaned.csv")
    const cleaned = await readFile(await download.path(), "utf8")
    expect(cleaned).toContain("Alice")
    expect(cleaned).not.toContain("region")

    const enrichedDownloadPromise = page.waitForEvent("download")
    await page.getByRole("button", { name: "Download Enriched CSV" }).click()
    const enrichedDownload = await enrichedDownloadPromise
    expect(enrichedDownload.suggestedFilename()).toBe("with_country_cleaned_enriched.csv")
    const enriched = await readFile(await enrichedDownload.path(), "utf8")
    expect(enriched.split("\n")[0]).toBe("id,name,country,region,cca3")

    for (const request of requests) {
        const url = new URL(request.url())
        if (url.protocol === "blob:" || url.protocol === "data:") {
            continue
        }
        expect(request.postData(), `${request.url()} sent a request body`).toBeNull()
        expect(request.url()).not.toContain("with_country")
        for (const value of FIXTURE_VALUES) {
            expect(decodeURIComponent(request.url()), `${request.url()} contains fixture data`).not.toContain(value)
        }
        expect(ALLOWED_HOSTS, `unexpected host ${url.hostname}`).toContain(url.hostname)
    }
    // proves requests made by the DuckDB worker are observed, not just the page's own
    expect(requests.some((request) => new URL(request.url()).pathname.endsWith(".wasm"))).toBe(true)

    expect(await page.title()).toBe("CSV Cleaner")
})

test("a second file replaces the first report", async ({ page }) => {
    await page.goto("/")
    await processFile(page, "test/fixtures/with_country.csv")
    await expect(page.getByRole("heading", { name: "Summary" })).toBeVisible()

    await processFile(page, "test/fixtures/valid.csv")
    await expect(page.locator("#resultContainer").getByText("valid.csv", { exact: true })).toBeVisible()
    await expect(page.getByRole("heading", { name: "Summary" })).toHaveCount(1)
    await expect(page.locator("#resultContainer").getByText("with_country.csv")).toHaveCount(0)
})

test("a malformed file shows a friendly error and the page recovers", async ({ page }) => {
    await page.goto("/")
    await processFile(page, "test/fixtures/garbage.csv")
    await expect(page.locator("#errorBanner")).toBeVisible()
    await expect(page.locator("#errorBannerMessage")).toContainText("We couldn't read this file as a CSV")

    await processFile(page, "test/fixtures/valid.csv")
    await expect(page.getByRole("heading", { name: "Summary" })).toBeVisible()
    await expect(page.locator("#errorBanner")).toBeHidden()
})

test("a file over 100 MB is rejected before processing", async ({ page }, testInfo) => {
    const bigPath = testInfo.outputPath("big.csv")
    await writeFile(bigPath, Buffer.alloc(100 * 1024 * 1024 + 1, 97))

    await page.goto("/")
    await page.setInputFiles("#fileInput", bigPath)
    await expect(page.locator("#errorBannerMessage")).toContainText("supports files up to 100 MB")
    await expect(page.locator("#processButton")).toBeDisabled()
    await expect(page.locator("#dropzoneSelected")).toBeHidden()
    await expect(page.locator("#dropzoneIdle")).toBeVisible()
})

test("selecting another file while processing does not start a second run", async ({ page }) => {
    await page.goto("/")
    await processFile(page, "test/fixtures/with_country.csv")
    await expect(page.locator("#processButton")).toBeDisabled()

    await page.setInputFiles("#fileInput", "test/fixtures/valid.csv")
    await expect(page.locator("#processButton")).toBeDisabled()
    await page.locator("#processButton").click({ force: true })

    await expect(page.getByRole("heading", { name: "Summary" })).toBeVisible()
    await expect(page.getByRole("heading", { name: "Summary" })).toHaveCount(1)
    await expect(page.locator("#resultContainer").getByText("with_country.csv", { exact: true })).toBeVisible()
    await expect(page.locator("#resultContainer").getByText("valid.csv", { exact: true })).toHaveCount(0)
})

test("an HTML-like file name is shown escaped and not put in the title", async ({ page }) => {
    await page.goto("/")
    await processFile(page, {
        name: "<b>x</b>.csv",
        mimeType: "text/csv",
        buffer: await readFile("test/fixtures/valid.csv"),
    })
    await expect(page.locator("#resultContainer").getByText("<b>x</b>.csv", { exact: true })).toBeVisible()
    await expect(page.locator("#resultContainer b")).toHaveCount(0)
    expect(await page.title()).toBe("CSV Cleaner")
})
