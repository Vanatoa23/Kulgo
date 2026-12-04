import { expect, test, type Page } from "@playwright/test";

async function registerFreshWorkspace(page: Page, prefix: string) {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const orgName = `Baltic Mfg ${prefix} ${suffix}`;
  await page.goto("/");
  await page.getByRole("tab", { name: "Create Workspace" }).click();
  await page.locator("#auth-email").fill(`${prefix}-${suffix}@baltic-mfg.ee`);
  await page.locator("#auth-password").fill("KulgoTest2026!");
  await page.locator("#auth-org-name").fill(orgName);
  await page.locator("#auth-country").selectOption("EE");
  await page.getByRole("button", { name: "Create Private Workspace" }).click();
  await expect(page.getByText(orgName)).toBeVisible({ timeout: 15_000 });
}

const SUPPLIER_CSV = [
  "supplier_name,country_code,material_category,annual_volume",
  "Nordic AluWorks AB,SE,Aluminum,200",
  "Baltic Steel OU,LV,Steel,100",
  "Polar Resin Oy,FI,Resin,50",
].join("\n");

test.describe("Issue #123 — approximate HQ consent and preview validation beside Import", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("shows consent, affected routes and validating feedback next to Import", async ({ page }) => {
    await registerFreshWorkspace(page, "consent-delay");
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let delayNext = false;
    await page.route(/\/workspace\/import\?dryRun=true/, async (route) => {
      if (delayNext) await gate;
      await route.continue();
    });

    await page.getByTestId("hub-onboarding-import-btn").click();
    const dialog = page.getByRole("dialog", { name: /Import, Export & CSRD Report/i });
    const run = dialog.getByRole("button", { name: "Import into Workspace" });
    const status = dialog.getByTestId("import-status");
    await dialog.locator("textarea").fill(SUPPLIER_CSV);

    const confirm = dialog.getByTestId("confirm-default-site-checkbox");
    await expect(confirm).toBeVisible();
    await expect(dialog.getByTestId("import-default-site-warning")).toContainText("about 3 routes will connect to it (estimate");
    await expect(run).toBeDisabled();
    await expect(status).toContainText("tick the approximate-HQ confirmation");
    await expect(run).toHaveAttribute("aria-describedby", "import-status");

    // Consent, the reason and the button are all on screen together at 390 px.
    await expect(confirm).toBeInViewport();
    await expect(status).toBeInViewport();
    await expect(run).toBeInViewport();

    delayNext = true;
    await confirm.check();
    await expect(status).toHaveText("Validating preview…");
    await expect(status).toHaveAttribute("aria-live", "polite");
    await expect(run).toBeDisabled();
    release();
    await expect(status).toContainText("Ready to import");
    await expect(run).toBeEnabled();
    await run.click();
    await expect(dialog.getByTestId("import-result-panel")).toBeVisible();
  });

  test("shows a specific validation error and recovery next to Import", async ({ page }) => {
    await registerFreshWorkspace(page, "consent-fail");
    await page.getByTestId("hub-onboarding-import-btn").click();
    const dialog = page.getByRole("dialog", { name: /Import, Export & CSRD Report/i });
    const run = dialog.getByRole("button", { name: "Import into Workspace" });
    await dialog.locator("textarea").fill(SUPPLIER_CSV);
    await expect(dialog.getByTestId("confirm-default-site-checkbox")).toBeVisible();

    await page.route(/\/workspace\/import\?dryRun=true/, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "INTERNAL", message: "Preview service unavailable." } }),
      }),
    );
    await dialog.getByTestId("confirm-default-site-checkbox").check();
    const status = dialog.getByTestId("import-status");
    await expect(status).toContainText("Import is disabled");
    await expect(status).toContainText("Edit the file or site choice to re-check");
    await expect(run).toBeDisabled();
    // Consent stays visible and can be revisited; recovery re-validates.
    const checkbox = dialog.getByTestId("confirm-default-site-checkbox");
    await expect(checkbox).toBeChecked();
    await page.unroute(/\/workspace\/import\?dryRun=true/);
    await dialog.getByTestId("retry-preview-btn").click();
    await expect(status).toContainText("Ready to import");
    await expect(run).toBeEnabled();
  });
});
