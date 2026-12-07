import { defineConfig, devices } from "@playwright/test"

const externalBaseUrl = process.env.PLAYWRIGHT_BASE_URL

export default defineConfig({
    testDir: "test/e2e",
    timeout: 90_000,
    expect: { timeout: 30_000 },
    use: {
        baseURL: externalBaseUrl ?? "http://localhost:4173",
    },
    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
    webServer: externalBaseUrl
        ? undefined
        : {
            command: "npm run build && npm run preview -- --port 4173 --strictPort",
            url: "http://localhost:4173",
            reuseExistingServer: false,
            timeout: 120_000,
        },
})
