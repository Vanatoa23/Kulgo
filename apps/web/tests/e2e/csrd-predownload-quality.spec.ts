import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { ExecutiveReportSchema } from "@kulgo/shared";

test("data-quality limitations are visible before any CSRD download", async ({ page }) => {
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/v1/${path}`, { data });
    expect(response.status(), await response.text()).toBe(201);
    return response.json();
  };
  await post("auth/register", {
    email: `quality-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
    password: "SyntheticQualityPass2026!",
    organizationName: "Unverified Metals",
    countryCode: "EE",
    sector: "Metals",
  });
  const site = async (name: string, isOwnFacility: boolean, kind = "FACTORY") => {
    const { facility } = await post("workspace/facilities", {
      name, isOwnFacility, kind, countryCode: "EE", lat: 59.4, lng: 24.7,
    });
    return facility.facilityId as string;
  };
  const plant = await site("Assembly Plant", true);
  for (let i = 1; i <= 8; i++) {
    const supplier = await site(`Supplier ${i}`, false);
    await post("workspace/lanes", {
      materialCategory: "Steel", transportMode: "ROAD", volumeUnit: "TONNES",
      fromFacilityId: supplier, toFacilityId: plant, direction: "UPSTREAM",
      annualVolume: 100, annualSpendEur: 1000, productEmissionFactorTco2ePerUnit: 2,
    });
  }
  await site("Unconnected Supplier", false);
  const customer = await site("Buyer", false, "CUSTOMER");
  await post("workspace/lanes", {
    materialCategory: "Steel", transportMode: "ROAD", volumeUnit: "TONNES",
    fromFacilityId: plant, toFacilityId: customer, direction: "DOWNSTREAM",
    annualVolume: 100, annualSpendEur: 1000,
  });
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));

  await page.goto("/?page=dashboard");
  const openJsonPreview = async () => {
    await page.getByTestId("export-reports-btn").click();
    await page.getByRole("menuitem", { name: /Structured JSON Report/ }).click();
  };
  const reportPath = "**/api/v1/analytics/report*";
  const isReport = (url: string) => new URL(url).pathname === "/api/v1/analytics/report";
  const previewResponse = page.waitForResponse((response) => isReport(response.url()));
  await openJsonPreview();

  const quality = page.getByTestId("csrd-data-quality");
  const downloadButton = page.getByRole("button", { name: "Download CSRD Report (JSON)" });
  await expect(quality).toBeVisible();
  await expect(quality).toContainText("Missing organization-reported totals for Scope 1 and Scope 2 emissions.");
  await expect(quality).toContainText("0 of 8 active direct supplier sites verified");
  await expect(quality).toContainText("100% of Scope 3 purchased goods and services emissions use primary data");
  await expect(downloadButton).toBeEnabled();
  await expect(page.getByRole("heading", { name: /structured JSON/i })).toBeVisible();
  await expect(page.getByText(/internal analysis or system integration/)).toBeVisible();
  await expect(page.getByText(/external PDF in the Executive Dashboard/)).toBeVisible();
  expect(downloads).toEqual([]);

  const snapshot = ExecutiveReportSchema.parse(await (await previewResponse).json());
  expect(snapshot.verifiedPartnerCoverage).toMatchObject({
    totalTier1Suppliers: 8,
    verifiedTier1Suppliers: 0,
    unverifiedTier1Suppliers: 8,
    verifiedCoveragePct: 0,
  });
  let unexpectedRequests = 0;
  await page.route(reportPath, async (route) => {
    unexpectedRequests += 1;
    await route.abort();
  });
  const [download] = await Promise.all([page.waitForEvent("download"), downloadButton.click()]);
  expect(JSON.parse(await readFile(await download.path(), "utf8"))).toEqual(snapshot);
  expect(unexpectedRequests).toBe(0);
  await page.unroute(reportPath);

  // Reopening must hide the previous snapshot, including after a failed refresh.
  await page.getByRole("button", { name: "Close import and export modal" }).click();
  let releaseFailure!: () => void;
  const pendingFailure = new Promise<void>((resolve) => { releaseFailure = resolve; });
  await page.route(reportPath, async (route) => {
    await pendingFailure;
    await route.fulfill({ status: 500, json: { message: "Synthetic preview failure" } });
  }, { times: 1 });
  await openJsonPreview();
  try {
    await expect(page.getByRole("status").filter({ hasText: "Checking data quality" })).toBeVisible();
    await expect(downloadButton).toBeDisabled();
    await expect(quality).toBeHidden();
  } finally {
    releaseFailure();
  }
  await expect(page.getByRole("alert").filter({ hasText: "Data-quality summary unavailable" })).toBeVisible();
  await expect(downloadButton).toBeDisabled();
  await expect(quality).toBeHidden();
  await page.getByRole("button", { name: "Retry data-quality summary" }).click();
  await expect(quality).toBeVisible();
  await expect(downloadButton).toBeEnabled();
  expect(downloads).toHaveLength(1);
});
