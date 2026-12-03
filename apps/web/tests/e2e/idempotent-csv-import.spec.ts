import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

const CSV_HEADER =
  "recordType,refKey,name,kind,countryCode,lat,lng,isOwnFacility,sector,esgBadges,estimatedScope12Tco2e,fromFacility,toFacility,materialCategory,transportMode,volumeSharePct,annualVolume,volumeUnit,annualSpendEur,riskStatus";

const BASE_ROWS = [
  "FACILITY,hq-ee,Tallinn Main Assembly,HQ,EE,59.4370,24.7536,true,Electronics,ISO 14001|RE100,180,,,,,,,,,",
  "FACILITY,sup-fi,Helsinki Precision Metals,FACTORY,FI,60.1699,24.9384,false,Metals,EcoVadis Gold,140,,,,,,,,,",
  "FACILITY,sup-se,Gothenburg Polymer Works,FACTORY,SE,57.7089,11.9746,false,Chemicals,ISO 14001,110,,,,,,,,,",
  "LANE,,,,,,,,,,,sup-fi,hq-ee,Aluminum Housings,SEA,60,450,TONNES,620000,GREEN",
  "LANE,,,,,,,,,,,sup-fi,hq-ee,Aluminum Housings,AIR,40,120,TONNES,280000,GREEN",
  "LANE,,,,,,,,,,,sup-fi,hq-ee,Copper Busbars,SEA,100,200,TONNES,340000,GREEN",
  "LANE,,,,,,,,,,,sup-se,hq-ee,Polymer Enclosures,ROAD,100,310,TONNES,410000,YELLOW",
];

const PARTIAL_FAILURE_CSV = [
  CSV_HEADER,
  ...BASE_ROWS,
  "LANE,,,,,,,,,,,unknown-supplier,hq-ee,Backup Gaskets,ROAD,100,80,TONNES,95000,GREEN",
].join("\n");

const VALID_ONLY_CSV = [CSV_HEADER, ...BASE_ROWS].join("\n");

async function createWorkspace(page: Page) {
  const suffix = Date.now();
  const orgName = `Estonia CSV Retry ${suffix} AS`;
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:|localhost:)/, (route) => route.abort());
  await page.goto("/");
  await page.getByRole("tab", { name: "Create Workspace" }).click();
  await page.locator("#auth-email").fill(`e2e-csv-retry-${suffix}@estonia-mfg.ee`);
  await page.locator("#auth-password").fill("KulgoRetryTest2026!");
  await page.locator("#auth-org-name").fill(orgName);
  await page.locator("#auth-country").selectOption("EE");
  await page.locator("#auth-sector").selectOption("Computer, Electronic & Optical Products");
  await page.getByRole("button", { name: "Create Private Workspace" }).click();
  await expect(page.getByText(orgName)).toBeVisible({ timeout: 15_000 });
}

test.describe("Issue #103 — Idempotent CSV Import & Error Export Regression", () => {
  test("retries the downloaded failed row alone and preserves metrics for unchanged rows", async ({
    page,
  }) => {
    await createWorkspace(page);

    // 2. Open Bulk Import modal and paste partial-failure CSV
    await page.getByTestId("hub-import-suppliers-btn").click();
    const dialog = page.getByRole("dialog", {
      name: /Import, Export & CSRD Report/i,
    });
    await expect(dialog).toBeVisible();

    const textarea = dialog.locator("textarea");
    await textarea.fill(PARTIAL_FAILURE_CSV);

    // Dry-run preview shows exact create / update / skip / reject counts before committing
    await expect(dialog.getByTestId("preview-create-count")).toContainText(
      "3 fac · 4 lanes",
      { timeout: 10_000 },
    );
    await expect(dialog.getByTestId("preview-update-count")).toContainText(
      "0 fac · 0 lanes",
    );
    await expect(dialog.getByTestId("preview-skip-count")).toContainText(
      "0 fac · 0 lanes",
    );
    await expect(dialog.getByTestId("preview-reject-count")).toContainText(
      "1 row",
    );

    // Commit partial-failure CSV
    await dialog
      .getByRole("button", { name: "Import into Workspace" })
      .click();

    await expect(dialog.getByTestId("import-result-panel")).toBeVisible({
      timeout: 10_000,
    });
    await expect(dialog.getByTestId("result-create-count")).toContainText(
      "3 fac · 4 lanes",
    );
    await expect(dialog.getByTestId("result-reject-count")).toContainText(
      "1 row",
    );

    // 3. Export row-level errors CSV and verify it includes diagnostic + original columns
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByTestId("result-export-errors-btn").click(),
    ]);
    expect(download.suggestedFilename()).toContain("kulgo-import-errors");
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const exportedErrorCsv = await readFile(downloadPath!, "utf8");
    expect(exportedErrorCsv).toContain(
      "errorRow,errorEntity,errorField,errorMessage,recordType,refKey",
    );
    expect(exportedErrorCsv).toContain("unknown-supplier");
    expect(exportedErrorCsv).toContain("Backup Gaskets");

    // Close modal and capture Dashboard KPI metrics + API network/analytics baseline
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByTestId("nav-dashboard").click();
    const kpiStrip = page.getByTestId("dashboard-kpi-strip");
    await expect(kpiStrip).toBeVisible({ timeout: 15_000 });
    await expect(kpiStrip).toContainText(/\/\s*100/);
    const kpiTextBeforeRetry = (await kpiStrip.textContent()) ?? "";

    const baseline = await page.evaluate(async () => {
      const [netRes, analyticsRes] = await Promise.all([
        fetch("/api/v1/workspace/network", { credentials: "include" }),
        fetch("/api/v1/analytics/summary", { credentials: "include" }),
      ]);
      return {
        network: (await netRes.json()) as {
          facilities: Array<{ facilityId: string; name: string }>;
          lanes: unknown[];
        },
        analytics: (await analyticsRes.json()) as {
          resilienceScore: number;
          esg: { upstreamScope3Tco2e: number; transportScope3Tco2e: number };
          financialRisk?: { baseEur: number | null };
        },
      };
    });
    expect(baseline.network.facilities).toHaveLength(3);
    expect(baseline.network.lanes).toHaveLength(4);
    const hq = baseline.network.facilities.find((f) => f.name === "Tallinn Main Assembly")!;
    const supplier = baseline.network.facilities.find((f) => f.name === "Gothenburg Polymer Works")!;
    expect(exportedErrorCsv.trim().split("\n")).toHaveLength(2);
    expect(exportedErrorCsv).toContain(`,unknown-supplier,${hq.facilityId},Backup Gaskets,`);

    // 4. Re-upload the same valid rows (bad row removed) -> 0 created, 0 updated, all skipped
    await page.getByTestId("nav-hub").click();
    await page.getByTestId("hub-import-suppliers-btn").click();
    await expect(dialog).toBeVisible();
    await dialog.locator("textarea").fill(VALID_ONLY_CSV);

    await expect(dialog.getByTestId("preview-create-count")).toContainText(
      "0 fac · 0 lanes",
      { timeout: 10_000 },
    );
    await expect(dialog.getByTestId("preview-update-count")).toContainText(
      "0 fac · 0 lanes",
    );
    await expect(dialog.getByTestId("preview-skip-count")).toContainText(
      "3 fac · 4 lanes",
    );
    await expect(dialog.getByTestId("preview-reject-count")).toContainText(
      "0 rows",
    );

    await dialog
      .getByRole("button", { name: "Import into Workspace" })
      .click();
    await expect(dialog.getByTestId("result-create-count")).toContainText(
      "0 fac · 0 lanes",
      { timeout: 10_000 },
    );
    await expect(dialog.getByTestId("result-skip-count")).toContainText(
      "3 fac · 4 lanes",
    );
    await expect(dialog.getByTestId("result-reject-count")).toContainText(
      "0 rows",
    );

    // Verify Dashboard metrics and lane count are 100% unchanged after retry
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByTestId("nav-dashboard").click();
    await expect(kpiStrip).toBeVisible({ timeout: 15_000 });
    await expect(kpiStrip).toHaveText(kpiTextBeforeRetry);

    const afterRetry = await page.evaluate(async () => {
      const [netRes, analyticsRes] = await Promise.all([
        fetch("/api/v1/workspace/network", { credentials: "include" }),
        fetch("/api/v1/analytics/summary", { credentials: "include" }),
      ]);
      return {
        network: (await netRes.json()) as {
          facilities: unknown[];
          lanes: unknown[];
        },
        analytics: (await analyticsRes.json()) as {
          resilienceScore: number;
          esg: { upstreamScope3Tco2e: number; transportScope3Tco2e: number };
          financialRisk?: { baseEur: number | null };
        },
      };
    });
    expect(afterRetry.network.facilities).toHaveLength(3);
    expect(afterRetry.network.lanes).toHaveLength(4);
    expect(afterRetry.analytics.resilienceScore).toBe(
      baseline.analytics.resilienceScore,
    );
    expect(afterRetry.analytics.esg.upstreamScope3Tco2e).toBe(
      baseline.analytics.esg.upstreamScope3Tco2e,
    );
    expect(afterRetry.analytics.esg.transportScope3Tco2e).toBe(
      baseline.analytics.esg.transportScope3Tco2e,
    );
    expect(afterRetry.analytics.financialRisk?.baseEur).toBe(
      baseline.analytics.financialRisk?.baseEur,
    );

    // Fix the unresolved endpoint in the downloaded file and upload only that file.
    await page.getByTestId("nav-hub").click();
    await page.getByTestId("hub-import-suppliers-btn").click();
    await expect(dialog).toBeVisible();
    const correctedErrorCsv = exportedErrorCsv.replace(
      `,unknown-supplier,${hq.facilityId},`,
      `,${supplier.facilityId},${hq.facilityId},`,
    );
    await dialog.locator('input[type="file"]').setInputFiles({
      name: download.suggestedFilename(),
      mimeType: "text/csv",
      buffer: Buffer.from(correctedErrorCsv, "utf8"),
    });

    await expect(dialog.getByTestId("preview-create-count")).toContainText(
      "0 fac · 1 lanes",
      { timeout: 10_000 },
    );
    await expect(dialog.getByTestId("preview-skip-count")).toContainText(
      "0 fac · 0 lanes",
    );
    await expect(dialog.getByTestId("preview-reject-count")).toContainText(
      "0 rows",
    );

    await dialog
      .getByRole("button", { name: "Import into Workspace" })
      .click();
    await expect(dialog.getByTestId("result-create-count")).toContainText(
      "0 fac · 1 lanes",
      { timeout: 10_000 },
    );
    await expect(dialog.getByTestId("result-skip-count")).toContainText(
      "0 fac · 0 lanes",
    );

    const afterFix = await page.evaluate(async () => {
      const netRes = await fetch("/api/v1/workspace/network", {
        credentials: "include",
      });
      return (await netRes.json()) as {
        facilities: unknown[];
        lanes: Array<{ materialCategory: string; fromFacilityId: string; toFacilityId: string }>;
      };
    });
    expect(afterFix.facilities).toHaveLength(3);
    expect(afterFix.lanes).toHaveLength(5);
    expect(afterFix.lanes.find((lane) => lane.materialCategory === "Backup Gaskets")).toMatchObject({
      fromFacilityId: supplier.facilityId,
      toFacilityId: hq.facilityId,
    });
  });

  test("opens Import / Export from the 390px drawer and retries only the downloaded failed row", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await createWorkspace(page);

    const toggle = page.getByTestId("mobile-nav-toggle");
    const drawer = page.getByRole("dialog", { name: "Primary navigation" });
    const dialog = page.getByRole("dialog", { name: /Import, Export & CSRD Report/i });
    const importClose = dialog.getByRole("button", { name: "Close import and export modal" });
    const submit = dialog.getByRole("button", { name: "Import into Workspace" });
    await toggle.click();
    await expect(drawer.getByTestId("mobile-nav-close")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(drawer.getByRole("button", { name: "Import / Export" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(drawer).toBeHidden();
    await expect(importClose).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(toggle).toBeFocused();

    await toggle.click();
    await drawer.getByRole("button", { name: "Import / Export" }).click();
    await dialog.locator("textarea").fill(PARTIAL_FAILURE_CSV);
    await expect(dialog.getByTestId("preview-create-count")).toContainText("3 fac · 4 lanes");
    await expect(dialog.getByTestId("preview-reject-count")).toContainText("1 row");
    await expect(dialog.getByTestId("preview-export-errors-btn")).toBeVisible();
    await submit.click();
    await expect(dialog.getByTestId("result-create-count")).toContainText("3 fac · 4 lanes");
    await expect(dialog.getByTestId("result-reject-count")).toContainText("1 row");

    const exportErrors = dialog.getByRole("button", { name: "Export Errors (CSV)" });
    await exportErrors.scrollIntoViewIfNeeded();
    await expect(exportErrors).toBeInViewport({ ratio: 1 });
    const downloadPromise = page.waitForEvent("download");
    await exportErrors.click();
    const download = await downloadPromise;
    const failedRows = await readFile(await download.path(), "utf8");
    expect(failedRows.trim().split("\n")).toHaveLength(2);
    expect(failedRows).toContain("unknown-supplier");
    expect(failedRows).toContain("Backup Gaskets");

    const network = await page.evaluate(async () => {
      const response = await fetch("/api/v1/workspace/network");
      return (await response.json()) as {
        facilities: Array<{ facilityId: string; name: string }>;
        lanes: unknown[];
      };
    });
    const supplier = network.facilities.find((facility) => facility.name === "Gothenburg Polymer Works")!;
    const corrected = failedRows.replace(",unknown-supplier,", `,${supplier.facilityId},`);
    await dialog.locator('input[type="file"]').setInputFiles({
      name: download.suggestedFilename(),
      mimeType: "text/csv",
      buffer: Buffer.from(corrected, "utf8"),
    });
    await expect(dialog.getByTestId("preview-create-count")).toContainText("0 fac · 1 lanes");
    await expect(dialog.getByTestId("preview-skip-count")).toContainText("0 fac · 0 lanes");
    await expect(dialog.getByTestId("preview-reject-count")).toContainText("0 rows");
    await submit.click();
    await expect(dialog.getByTestId("result-create-count")).toContainText("0 fac · 1 lanes");
    await expect(dialog.getByTestId("result-skip-count")).toContainText("0 fac · 0 lanes");
    await expect(dialog.getByTestId("result-reject-count")).toContainText("0 rows");
  });
});
