import { expect, test, type Locator, type Page } from "@playwright/test";

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  const pad = 1; // allow 1px subpixel tolerance
  return !(
    a.x + a.width <= b.x + pad ||
    b.x + b.width <= a.x + pad ||
    a.y + a.height <= b.y + pad ||
    b.y + b.height <= a.y + pad
  );
}

async function assertWithinViewport(
  locator: Locator,
  label: string,
  viewportWidth = 390,
) {
  await expect(locator, `${label} should be visible`).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${label} should have a bounding box`).not.toBeNull();
  expect(box!.x, `${label} left edge >= 0`).toBeGreaterThanOrEqual(-0.5);
  expect(
    box!.x + box!.width,
    `${label} right edge <= ${viewportWidth}`,
  ).toBeLessThanOrEqual(viewportWidth + 0.5);
  expect(box!.width, `${label} width > 0`).toBeGreaterThan(0);
  return box!;
}

async function assertNoHorizontalPageOverflow(page: Page, viewportWidth = 390) {
  const scrollWidth = await page.evaluate(
    () => document.documentElement.scrollWidth,
  );
  expect(scrollWidth).toBeLessThanOrEqual(viewportWidth + 1);
}

async function assertHeaderControlsClean(page: Page) {
  const header = page.getByTestId("top-context-bar");
  await expect(header).toBeVisible();

  const controls: Array<{ label: string; locator: Locator }> = [
    { label: "hamburger", locator: page.getByTestId("mobile-nav-toggle") },
    { label: "time-run-rate", locator: page.getByTestId("time-view-run-rate") },
    {
      label: "time-period-window",
      locator: page.getByTestId("time-view-period-window"),
    },
    { label: "alert-bell", locator: page.getByTestId("alert-bell-btn") },
    { label: "logout", locator: page.getByTestId("logout-btn") },
  ];

  const productFilter = header.getByLabel("Filter by product");
  if (await productFilter.isVisible()) {
    controls.push({ label: "product-filter", locator: productFilter });
  }

  const boxes: Array<{
    label: string;
    box: { x: number; y: number; width: number; height: number };
  }> = [];
  for (const c of controls) {
    const box = await assertWithinViewport(c.locator, c.label);
    boxes.push({ label: c.label, box });
  }

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      expect(
        boxesOverlap(boxes[i]!.box, boxes[j]!.box),
        `Header controls ${boxes[i]!.label} and ${boxes[j]!.label} should not overlap`,
      ).toBe(false);
    }
  }
}

test.describe("Issue #108 — Phone Width (390x844) Core First-Run Flows", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("navigation drawer, header controls, supplier review, import modal, and map toggles work at 390x844 in Dark and Light modes", async ({
    page,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const email = `mobile-e2e-${suffix}@kulgo.test`;
    const orgName = `Mobile Test Corp ${suffix}`;

    await page.goto("/");

    // Register a fresh workspace
    await page.getByRole("tab", { name: "Create Workspace" }).click();
    await page.locator("#auth-email").fill(email);
    await page.locator("#auth-password").fill("KulgoMobile2026!");
    await page.locator("#auth-org-name").fill(orgName);
    await page.locator("#auth-country").selectOption("EE");
    await page.getByRole("button", { name: "Create Private Workspace" }).click();

    await expect(page.getByText(orgName)).toBeVisible({ timeout: 15_000 });

    // Load Estonia Product X Demo so suppliers, facilities, products, alerts & map routes exist
    await page
      .getByRole("button", { name: "Load Estonia Product X Demo" })
      .click();
    await expect(page.getByTestId("hub-column-supplier")).toContainText(
      "Tartu",
      { timeout: 15_000 },
    );

    // --- 1. Navigation drawer collapsed by default at 390px, opens & closes cleanly ---
    const navAside = page.locator('aside[aria-label="Primary navigation"]');
    const mobileToggle = page.getByTestId("mobile-nav-toggle");

    await expect(navAside).toBeHidden();
    await expect(mobileToggle).toHaveAttribute("aria-expanded", "false");

    // Open via hamburger
    await mobileToggle.click();
    await expect(mobileToggle).toHaveAttribute("aria-expanded", "true");
    await expect(navAside).toBeVisible();
    await expect(page.getByTestId("nav-hub")).toBeVisible();
    await expect(page.getByTestId("nav-map")).toBeVisible();
    await expect(page.getByTestId("nav-dashboard")).toBeVisible();
    await expect(page.getByTestId("nav-settings")).toBeVisible();

    const drawer = page.getByRole("dialog", { name: "Primary navigation" });
    const closeDrawer = drawer.getByRole("button", { name: "Close navigation menu" });
    await expect(drawer.getByRole("button", { name: "Load Estonia Product X Demo" })).toHaveCount(0);
    const lastDrawerButton = drawer.getByRole("button", { name: "Import / Export" });
    await expect(closeDrawer).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(lastDrawerButton).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(closeDrawer).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(drawer.getByTestId("nav-hub")).toBeFocused();
    // Outside controls are absent from the accessibility tree and cannot take focus.
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    expect(nodes.some((node) =>
      !node.ignored && node.role?.value === "button" && node.name?.value === "Logout",
    )).toBe(false);
    await cdp.detach();
    await expect(page.getByTestId("logout-btn")).toBeVisible();
    await page.getByTestId("logout-btn").evaluate((button) => button.focus());
    await expect(drawer.getByTestId("nav-hub")).toBeFocused();

    // Dismiss via Escape and verify focus returns to hamburger
    await page.keyboard.press("Escape");
    await expect(navAside).toBeHidden();
    await expect(mobileToggle).toHaveAttribute("aria-expanded", "false");
    await expect(mobileToggle).toBeFocused();

    // Open again and dismiss via backdrop
    await mobileToggle.click();
    await expect(navAside).toBeVisible();
    await page.getByTestId("mobile-nav-backdrop").click({ position: { x: 350, y: 400 } });
    await expect(navAside).toBeHidden();
    await expect(mobileToggle).toBeFocused();

    // Switching to desktop with the drawer open restores the non-modal rail.
    await mobileToggle.click();
    await page.setViewportSize({ width: 1200, height: 844 });
    await expect(drawer).toBeHidden();
    await expect(navAside).toBeVisible();
    await expect(page.getByRole("button", { name: "Logout" })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(navAside).toBeHidden();

    // --- 2. Header & Network Hub layout checks in Dark Mode ---
    await assertNoHorizontalPageOverflow(page);
    await assertHeaderControlsClean(page);

    const supplierColumn = page.getByTestId("hub-column-supplier");
    const supplierColBox = await assertWithinViewport(
      supplierColumn,
      "hub-column-supplier",
    );
    expect(supplierColBox.width).toBeGreaterThanOrEqual(340);

    await assertWithinViewport(
      page.getByTestId("hub-import-suppliers-btn"),
      "hub-import-suppliers-btn",
    );
    await assertWithinViewport(
      page.getByTestId("hub-products-toggle"),
      "hub-products-toggle",
    );
    await assertWithinViewport(
      page.getByTestId("hub-materials-toggle"),
      "hub-materials-toggle",
    );

    // --- 3. Supplier review via Node Inspector Drawer ---
    const firstSupplierCard = supplierColumn
      .locator('button[data-testid^="hub-card-"]')
      .first();
    await firstSupplierCard.click();

    const inspector = page.getByTestId("node-inspector-drawer");
    await assertWithinViewport(inspector, "node-inspector-drawer");
    await page.getByRole("button", { name: "Close inspector" }).click();
    await expect(inspector).toBeHidden();

    // --- 4. Primary import actions & import error display ---
    await page.getByTestId("hub-import-suppliers-btn").click();
    const importDialog = page.getByRole("dialog");
    await assertWithinViewport(importDialog, "import-export-dialog");

    // Verify invalid JSON error is visible and not clipped
    await importDialog.locator("textarea").fill("{invalid-json");
    await assertWithinViewport(
      importDialog.getByText("Could not parse JSON payload. Check syntax and try again."),
      "import-invalid-json-error",
    );

    // Load Sample CSV and verify primary action button is visible & within viewport
    await importDialog.getByRole("button", { name: "Load Sample CSV" }).click();
    await assertWithinViewport(
      importDialog.getByRole("button", { name: "Import into Workspace" }),
      "import-submit-btn",
    );
    await importDialog
      .getByRole("button", { name: "Close import and export modal" })
      .click();
    await expect(importDialog).toBeHidden();

    // --- 5. Switch to Marble & Emerald Light Mode and re-verify ---
    await mobileToggle.click();
    await page.getByTestId("theme-option-light").click();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains("dark")),
      )
      .toBe(false);
    await page.getByTestId("mobile-nav-close").click();

    await assertNoHorizontalPageOverflow(page);
    await assertHeaderControlsClean(page);

    // --- 6. Navigate to Supply Map & verify map toggles ---
    await mobileToggle.click();
    await page.getByTestId("nav-map").click();
    await expect(navAside).toBeHidden();

    await assertNoHorizontalPageOverflow(page);
    const flowToggle = page.getByTestId("map-flow-toggle");
    await assertWithinViewport(flowToggle, "map-flow-toggle");
    await page.getByTestId("map-flow-suppliers").click();
    await page.getByTestId("map-flow-clients").click();
    await page.getByTestId("map-flow-both").click();

    const layerToggles = page.getByTestId("map-layer-toggles");
    await assertWithinViewport(layerToggles, "map-layer-toggles");
    await layerToggles.getByRole("button", { name: "Risk Polygons" }).click();
    await layerToggles.getByRole("button", { name: "Emissions" }).click();

    // Switch back to Dark Mode and verify Map & Dashboard
    await mobileToggle.click();
    await page.getByTestId("theme-option-dark").click();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains("dark")),
      )
      .toBe(true);
    await page.getByTestId("nav-dashboard").click();
    await assertNoHorizontalPageOverflow(page);
    await assertWithinViewport(
      page.getByTestId("export-reports-btn"),
      "dashboard-export-reports-btn",
    );
  });
});
