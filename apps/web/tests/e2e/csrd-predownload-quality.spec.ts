import { expect, test } from "@playwright/test";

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
  const site = async (name: string, isOwnFacility: boolean) => {
    const { facility } = await post("workspace/facilities", {
      name, isOwnFacility, kind: "FACTORY", countryCode: "EE", lat: 59.4, lng: 24.7,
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
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));

  await page.goto("/?page=dashboard");
  await page.getByTestId("export-reports-btn").click();
  await page.getByRole("menuitem", { name: /Bulk Import \/ Export Workspace/ }).click();
  await page.getByRole("button", { name: "Export & CSRD Report" }).click();

  const quality = page.getByTestId("csrd-data-quality");
  await expect(quality).toBeVisible();
  await expect(quality).toContainText("Missing: Scope 1 and Scope 2 emissions not reported.");
  await expect(quality).toContainText("0 of 8 direct suppliers verified");
  await expect(quality).toContainText("emissions metrics are estimated, not verified");
  await expect(page.getByRole("button", { name: "Download CSRD Report (JSON)" })).toBeVisible();
  await expect(page.getByText(/structured JSON/i).first()).toBeVisible();
  await expect(page.getByText(/external PDF in the Executive Dashboard/)).toBeVisible();
  expect(downloads).toEqual([]);
});
