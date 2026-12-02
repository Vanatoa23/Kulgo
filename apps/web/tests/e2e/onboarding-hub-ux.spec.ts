import { expect, test } from "@playwright/test";

test.describe("Issues #86, #87, #93 — Auth Dropdowns, Hub Material Linking & 1440px Layout", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("signup Country/Sector dropdowns + password error, inline material creation & route editing, and 1440x900 Hub layout with inspector open", async ({
    page,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const email = `ux-e2e-${suffix}@estonia-dairy.ee`;
    const orgName = `Estonia Dairy UX ${suffix}`;

    await page.goto("/");

    // --- #86: Auth screen polish, validation errors, Country & Sector dropdowns ---
    await expect(page.getByText("Encrypted sessions")).toBeVisible();
    await expect(page.getByText("Argon2id + HttpOnly")).toHaveCount(0);

    await page.getByRole("tab", { name: "Create Workspace" }).click();

    // Show / Hide password toggle
    const passwordInput = page.locator("#auth-password");
    await expect(passwordInput).toHaveAttribute("type", "password");
    await page.getByTestId("toggle-password-visibility").click();
    await expect(passwordInput).toHaveAttribute("type", "text");
    await page.getByTestId("toggle-password-visibility").click();
    await expect(passwordInput).toHaveAttribute("type", "password");

    // Short password displays field-specific error (not generic "String must contain...")
    await page.locator("#auth-email").fill(email);
    await passwordInput.fill("short");
    await page.locator("#auth-org-name").fill(orgName);
    await page
      .getByRole("button", { name: "Create Private Workspace" })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      "Password must contain at least 10 characters.",
    );

    // Select Country from ISO-2 dropdown and Sector -> Other (specify)
    await passwordInput.fill("KulgoUxTest2026!");
    await page.locator("#auth-country").selectOption("EE");
    await page.locator("#auth-sector").selectOption("__OTHER__");
    await expect(page.locator("#auth-sector-other")).toBeVisible();
    await page
      .locator("#auth-sector-other")
      .fill("Dairy Processing & Cold Chain");
    await page
      .getByRole("button", { name: "Create Private Workspace" })
      .click();

    await expect(page.getByText(orgName)).toBeVisible({ timeout: 15_000 });

    // --- #87: Own Facility kind selector (Factory vs Warehouse) + Country dropdown ---
    await page.getByTestId("add-own-btn").click();
    await page.getByLabel("OWN name").fill("Tallinn Dairy Factory");
    await page.getByTestId("own-facility-kind-select").selectOption("FACTORY");
    await page.getByTestId("quick-add-country-own").selectOption("EE");
    await page
      .getByTestId("hub-column-own")
      .getByRole("button", { name: "Save" })
      .click();
    await expect(page.getByTestId("hub-column-own")).toContainText(
      "Tallinn Dairy Factory",
      { timeout: 10_000 },
    );
    await expect(page.getByTestId("node-inspector-drawer")).toContainText(
      "EE · FACTORY",
    );
    await page.getByRole("button", { name: "Close inspector" }).click();

    // --- #87: Declared Company -> Map as Supplier -> Inline Material Creation in + Add Route ---
    const declSection = page.getByTestId("company-declarations-section");
    await declSection.getByTestId("add-company-btn").click();
    await declSection.getByLabel("Company name").fill("Tere Piim AS");
    await declSection.locator("#decl-country").selectOption("EE");
    await declSection.getByTestId("save-company-btn").click();
    await expect(declSection).toContainText("Tere Piim AS", {
      timeout: 10_000,
    });

    // Promote declared company directly into Upstream Suppliers
    await declSection.getByRole("button", { name: "Map as Supplier" }).click();
    await expect(page.getByTestId("hub-column-supplier")).toContainText(
      "Tere Piim AS",
      { timeout: 10_000 },
    );

    // Inspector opens automatically for Tere Piim AS
    const inspector = page.getByTestId("node-inspector-drawer");
    await expect(inspector).toBeVisible();
    await expect(inspector).toContainText("Tere Piim AS");

    // --- #93: Verify 1440x900 Hub layout while Node Inspector is open ---
    const navAside = page.locator('aside[aria-label="Primary navigation"]');
    // Left nav rail auto-collapses below 1600px when inspector opens (wait for 200ms CSS transition)
    await expect
      .poll(async () => (await navAside.boundingBox())?.width ?? 999)
      .toBeLessThanOrEqual(80);

    // Top action buttons stay on a single horizontal row (no 3-row vertical stack)
    const importBox = await page
      .getByTestId("hub-import-suppliers-btn")
      .boundingBox();
    const productsBox = await page
      .getByTestId("hub-products-toggle")
      .boundingBox();
    const materialsBox = await page
      .getByTestId("hub-materials-toggle")
      .boundingBox();
    expect(importBox && productsBox && materialsBox).toBeTruthy();
    expect(Math.abs(importBox!.y - productsBox!.y)).toBeLessThan(8);
    expect(Math.abs(productsBox!.y - materialsBox!.y)).toBeLessThan(8);

    // Column titles do not truncate
    for (const colTestId of [
      "hub-column-supplier",
      "hub-column-own",
      "hub-column-client",
    ]) {
      const heading = page.getByTestId(colTestId).locator("h2");
      const isTruncated = await heading.evaluate(
        (el) => el.scrollWidth > el.clientWidth + 1,
      );
      expect(isTruncated).toBe(false);
    }

    // --- #87: Inline material creation inside + Add Route ---
    await inspector.getByTestId("add-route-btn").click();
    await inspector
      .getByLabel("Route connected facility")
      .selectOption({ label: "Tallinn Dairy Factory (EE)" });
    await inspector.getByTestId("inline-new-material-btn").click();
    await expect(inspector.getByTestId("inline-material-creator")).toBeVisible();
    await inspector.getByLabel("Inline new material name").fill("Raw Milk");
    await inspector
      .getByLabel("Inline new material category")
      .fill("Food & Agriculture");
    await inspector.getByTestId("inline-create-material-submit").click();

    // Newly created material is auto-selected in Add Route
    await expect(
      inspector.getByTestId("add-route-material-select"),
    ).toContainText("Raw Milk — Food & Agriculture", { timeout: 10_000 });
    await inspector.getByRole("button", { name: "Save Route" }).click();
    await expect(inspector).toContainText("Connected Routes (1)", {
      timeout: 10_000,
    });

    // --- #87: Edit route material & category on existing connected route and verify persistence ---
    const routeToggle = inspector.getByRole("button", {
      name: /Toggle route/i,
    });
    if ((await routeToggle.getAttribute("aria-expanded")) !== "true") {
      await routeToggle.click();
    }
    await inspector.getByTestId("edit-route-new-material-btn").click();
    await inspector
      .getByLabel("Inline new material name")
      .fill("Organic Raw Milk");
    await inspector
      .getByLabel("Inline new material category")
      .fill("Organic Dairy");
    await inspector.getByTestId("edit-route-create-material-submit").click();
    await expect(
      inspector.getByTestId("edit-route-category-input"),
    ).toHaveValue("Organic Dairy", { timeout: 10_000 });
    await inspector.getByRole("button", { name: "Save Route" }).click();
    await expect(inspector.getByText("Route attributes saved.")).toBeVisible({
      timeout: 10_000,
    });

    // Close inspector and verify AppShellNav restores to expanded width
    await inspector.getByRole("button", { name: "Close inspector" }).click();
    await expect(inspector).toHaveCount(0);
    await expect
      .poll(async () => (await navAside.boundingBox())?.width ?? 0)
      .toBeGreaterThanOrEqual(200);

    // --- #87: Clicking Materials (x) opens existing Materials list + creation form ---
    await page.getByTestId("hub-materials-toggle").click();
    const materialsPanel = page.getByTestId("hub-materials-panel");
    await expect(materialsPanel).toBeVisible();
    await expect(materialsPanel.getByTestId("hub-materials-list")).toContainText(
      "Raw Milk",
    );
    await expect(materialsPanel.getByTestId("hub-materials-list")).toContainText(
      "Organic Raw Milk",
    );

    // Reload and confirm edited route material persisted via API
    await page.reload();
    await expect(page.getByText(orgName)).toBeVisible({ timeout: 15_000 });
    await page
      .getByTestId("hub-column-supplier")
      .getByRole("button", { name: /Tere Piim AS/i })
      .click();
    await expect(page.getByTestId("node-inspector-drawer")).toContainText(
      "Organic Raw Milk",
    );
  });
});
