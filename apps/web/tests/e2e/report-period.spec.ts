import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { AnalyticsSummarySchema, ExecutiveReportSchema } from "@kulgo/shared";
import { extractPdfText } from "../../src/lib/esgPdfExport.js";

test("the selected quarter reaches the dashboard, CSRD downloads, ledger and PDF", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-10T12:00:00Z"));
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/v1/${path}`, { data });
    expect(response.status(), await response.text()).toBe(201);
    return response.json();
  };
  await post("auth/register", {
    email: `period-${Date.now()}@example.com`,
    password: "SyntheticPeriodPass2026!",
    organizationName: "Quarterly Metals",
    countryCode: "EE",
    sector: "Metals",
  });
  const settings = await page.request.patch("/api/v1/auth/organization", {
    data: { scope1Tco2e: 20, scope2Tco2e: 30, annualRevenueEur: 1_000_000 },
  });
  expect(settings.status()).toBe(200);
  const site = async (name: string, isOwnFacility: boolean) => {
    const { facility } = await post("workspace/facilities", {
      name, isOwnFacility, kind: "FACTORY", countryCode: "EE", lat: 59.4, lng: 24.7,
    });
    return facility.facilityId as string;
  };
  const supplier = await site("Synthetic Steel", false);
  const plant = await site("Assembly Plant", true);
  const customer = await site("Box Customer", false);
  const laneFields = { materialCategory: "Steel", transportMode: "ROAD", volumeUnit: "TONNES" };
  const { lane: upstream } = await post("workspace/lanes", {
    ...laneFields,
    fromFacilityId: supplier,
    toFacilityId: plant,
    direction: "UPSTREAM",
    annualVolume: 365,
    annualSpendEur: 3650,
    productEmissionFactorTco2ePerUnit: 2,
  });
  const { lane: downstream } = await post("workspace/lanes", {
    ...laneFields,
    fromFacilityId: plant,
    toFacilityId: customer,
    direction: "DOWNSTREAM",
    annualVolume: 730,
    annualSpendEur: 7300,
  });
  await page.goto("/?page=dashboard");
  await expect(page.getByTestId("kpi-carbon-value")).toHaveText("780.0 tCO2e");
  await page.getByTestId("time-view-period-window").click();

  const expectedPeriod = {
    viewMode: "PERIOD_WINDOW",
    windowStart: "2026-04-01",
    windowEndExclusive: "2026-06-11",
  };
  const assertPeriod = (analytics: ReturnType<typeof AnalyticsSummarySchema.parse>) => {
    const financial = analytics.financialRisk;
    expect(financial).toMatchObject({ ...expectedPeriod, totalActiveSpendEur: 710 });
    expect(financial?.laneCommercials).toEqual(expect.arrayContaining([
      expect.objectContaining({ ...expectedPeriod, laneId: upstream.laneId, activeVolume: 71, activeSpendEur: 710 }),
      expect.objectContaining({ ...expectedPeriod, laneId: downstream.laneId, activeVolume: 142, activeSpendEur: 1420 }),
    ]));
    expect(analytics.esg).toMatchObject({
      scope1Tco2e: 20,
      scope2Tco2e: 30,
      upstreamScope3Tco2e: 142,
      transportScope3Tco2e: 0,
      totalTco2e: 192,
    });
  };
  const summaryResponse = page.waitForResponse((response) =>
    response.url().includes("/analytics/summary?") &&
    new URL(response.url()).searchParams.get("windowStart") === expectedPeriod.windowStart,
  );
  await page.getByTestId("period-window-preset").selectOption("QTD");
  const dashboardSummary = AnalyticsSummarySchema.parse(await (await summaryResponse).json());
  assertPeriod(dashboardSummary);
  await expect(page.getByTestId("kpi-carbon-value")).toHaveText("192.0 tCO2e");
  await expect(page.getByTestId("kpi-carbon")).toContainText("Scope 1+2 annual");

  const openExports = () => page.getByTestId("export-reports-btn").click();
  const downloadFrom = async (click: () => Promise<void>) => {
    const [download] = await Promise.all([page.waitForEvent("download"), click()]);
    return readFile(await download.path());
  };
  const assertReport = (bytes: Buffer) => {
    const report = ExecutiveReportSchema.parse(JSON.parse(bytes.toString("utf8")));
    assertPeriod(report.analytics);
    expect(report.financialExposure).toEqual(dashboardSummary.financialRisk);
    expect(report.analytics.financialRisk).toEqual(dashboardSummary.financialRisk);
    expect(report.csrdDisclosures.totalReportedTco2e).toBe(192);
  };
  await openExports();
  await page.getByRole("menuitem", { name: /Structured JSON Report/ }).click();
  await expect(page.getByText(/Scope 3 activity window 2026-04-01 to 2026-06-11/)).toBeVisible();
  assertReport(await downloadFrom(() => page.getByRole("button", { name: "Download CSRD Report (JSON)" }).click()));
  await page.getByRole("button", { name: "Close import and export modal" }).click();
  await openExports();
  const ledgerResponse = page.waitForResponse((response) => response.url().includes("/analytics/esg-ledger?"));
  const ledger = await downloadFrom(() => page.getByRole("menuitem", { name: /Auditor CSV Ledger/ }).click());
  const ledgerParams = new URL((await ledgerResponse).url()).searchParams;
  for (const [key, value] of Object.entries(expectedPeriod)) {
    expect(ledgerParams.get(key)).toBe(value);
  }
  expect(ledger.toString("utf8")).toContain("71 TONNES × 2 tCO2e/TONNES = 142 tCO2e");
  await openExports();
  const pdf = await downloadFrom(() => page.getByTestId("export-pdf-external-btn").click());
  const pdfText = extractPdfText(pdf).replace(/\s+/g, " ");
  expect(pdfText).toContain("Scope 3 activity window: 2026-04-01 to 2026-06-11 (end excluded).");
  expect(pdfText).toContain("Combined Footprint (Location-Based): 192 tCO2e");
  expect(pdfText).not.toContain("Synthetic Steel");

  await openExports();
  await page.getByRole("menuitem", { name: /Bulk Import \/ Export Workspace/ }).click();
  await page.getByRole("button", { name: "Export & CSRD Report" }).click();
  await expect(page.getByText("CSRD Executive Summary Preview")).toBeVisible();
  await expect(page.getByText(/Scope 3 activity window 2026-04-01 to 2026-06-11/)).toBeVisible();
  assertReport(await downloadFrom(() => page.getByRole("button", { name: "Download CSRD Report (JSON)" }).click()));
});
