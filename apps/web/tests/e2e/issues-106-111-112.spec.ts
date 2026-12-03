import { expect, test } from "@playwright/test";

test.describe("Issues #106, #111, #112 — Risk Signal Provenance, Period Window KPIs & Dashboard Polish", () => {
  test("clean non-demo onboarding hides demo signals until opt-in, Alerts drawer closes on Escape & navigation, and 0-route Dashboard shows honest unmapped state (#106, #112)", async ({
    page,
  }) => {
    const suffix = Date.now();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    // 1. Register a clean non-demo workspace
    await page.getByRole("tab", { name: "Create Workspace" }).click();
    await page.locator("#auth-email").fill(`fresh-${suffix}@nordic-robotics.ee`);
    await page.locator("#auth-password").fill("KulgoFreshE2E2026!");
    await page.locator("#auth-org-name").fill("Nordic Robotics OÜ");
    await page.locator("#auth-country").selectOption("EE");
    await page
      .locator("#auth-sector")
      .selectOption("Computer, Electronic & Optical Products");
    await page.getByRole("button", { name: "Create Private Workspace" }).click();

    await expect(page.getByText("Nordic Robotics OÜ")).toBeVisible({
      timeout: 15_000,
    });

    // 2. Add a China supplier via API using the browser session (clean non-demo workspace)
    const addStatus = await page.evaluate(async () => {
      const res = await fetch("/api/v1/workspace/facilities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: "Shenzhen CellTech Ltd",
          kind: "FACTORY",
          countryCode: "CN",
          lat: 22.5431,
          lng: 114.0579,
          isOwnFacility: false,
        }),
      });
      return res.status;
    });
    expect(addStatus).toBe(201);
    await page.reload();
    await expect(page.getByText("Shenzhen CellTech Ltd")).toBeVisible({
      timeout: 15_000,
    });

    // 3. Alert bell MUST show 0 unread (no silent demo signals!)
    const bell = page.getByTestId("alert-bell-btn");
    await expect(bell).toHaveAttribute("aria-label", "Live risk alerts (0 unread)");

    // Open Alerts drawer -> verify no silent demo alerts or demo watchlist
    await bell.click();
    const drawer = page.getByTestId("live-alerts-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId("alerts-empty-matched")).toBeVisible();
    await expect(drawer).not.toContainText("South China Maritime & Geopolitical Risk Zone");
    await expect(drawer).not.toContainText("Baltic / Latvia Secondary Sanctions Corridor");

    // 4. Press Escape -> Alerts drawer closes
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);

    // 5. Re-open Alerts drawer and navigate to Supply Map -> drawer automatically closes
    await bell.click();
    await expect(drawer).toBeVisible();
    await page.getByTestId("nav-map").click();
    await expect(drawer).toHaveCount(0);

    // 6. Re-open Alerts drawer and explicitly opt into demo risk corridors
    await bell.click();
    await expect(drawer).toBeVisible();
    const demoToggle = drawer.getByTestId("toggle-demo-signals");
    await expect(demoToggle).not.toBeChecked();
    await demoToggle.check();

    // Demo corridor matching China supplier now appears explicitly labeled "Demo"
    await expect(drawer).toContainText("South China Maritime & Geopolitical Risk Zone", {
      timeout: 10_000,
    });
    await expect(drawer.getByTestId("signal-source-badge").first()).toHaveText("Demo");
    // Operational bell unread count still excludes demo entries by default
    await expect(bell).toHaveAttribute("aria-label", "Live risk alerts (0 unread)");

    // 7. Navigate to Executive Dashboard (0 mapped routes) -> drawer auto-closes & honest empty state renders
    await page.getByTestId("nav-dashboard").click();
    await expect(drawer).toHaveCount(0);

    await expect(page.getByTestId("kpi-resilience")).toContainText("Not scored");
    await expect(page.getByTestId("kpi-resilience-status")).toHaveText("UNMAPPED");
    await expect(page.getByTestId("kpi-resilience")).not.toContainText("100 / 100");

    await expect(page.getByTestId("kpi-expected-loss-value")).toHaveText("Not modeled");
    await expect(page.getByTestId("kpi-expected-loss")).not.toContainText("— – —");
    await expect(page.getByTestId("dashboard-empty-routes-notice")).toBeVisible();
  });

  test("Period Window (Next 90d) recalculates Dashboard KPIs, keeps 1440x900 header single-line, and polishes tabs/badges/enums in Dark and Light modes (#111, #112)", async ({
    page,
  }) => {
    const suffix = Date.now();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    // Register & load Estonia Product X Demo
    await page.getByRole("tab", { name: "Create Workspace" }).click();
    await page.locator("#auth-email").fill(`demo-${suffix}@tallinn-precision.ee`);
    await page.locator("#auth-password").fill("KulgoDemoE2E2026!");
    await page.locator("#auth-org-name").fill("Tallinn Precision Electronics OÜ");
    await page.locator("#auth-country").selectOption("EE");
    await page
      .locator("#auth-sector")
      .selectOption("Computer, Electronic & Optical Products");
    await page.getByRole("button", { name: "Create Private Workspace" }).click();

    await expect(page.getByText("Tallinn Precision Electronics OÜ")).toBeVisible({
      timeout: 15_000,
    });

    await page
      .getByRole("button", { name: "Load Estonia Product X Demo" })
      .first()
      .click();
    await expect(page.getByTestId("hub-column-supplier")).toContainText(
      "Tartu Precision Metalworks",
      { timeout: 15_000 },
    );

    // Verify Split allocation badge has explanatory tooltip on Network Hub
    const splitBadge = page
      .getByTestId("hub-column-supplier")
      .getByText("Split allocation")
      .first();
    await expect(splitBadge).toBeVisible();
    await expect(splitBadge).toHaveAttribute(
      "title",
      /Volume allocation is split across multiple destination routes/i,
    );

    // Open Node Inspector and verify human-readable Estimated HQ (not raw HQ_ESTIMATED)
    await page
      .getByRole("button", { name: /Shenzhen Pacific Magnetics/i })
      .click();
    const inspector = page.getByTestId("node-inspector-drawer");
    await expect(inspector).toBeVisible();
    await expect(inspector).toContainText("Estimated HQ");
    await expect(inspector).not.toContainText("HQ_ESTIMATED");
    await page.keyboard.press("Escape");

    // Navigate to Executive Dashboard
    await page.getByTestId("nav-dashboard").click();
    await expect(page.getByTestId("dashboard-kpi-strip")).toBeVisible({
      timeout: 10_000,
    });

    // Helper to verify #112 UI polish in both Dark and Light modes
    const verifyDashboardPolish = async () => {
      // 1. Financial Risk active tab pill moves off Overview and onto Financial Risk
      const overviewTab = page.getByTestId("dashboard-tab-overview");
      const financialTab = page.getByTestId("dashboard-tab-financial");
      const complianceTab = page.getByTestId("dashboard-tab-compliance");

      await overviewTab.click();
      await expect(overviewTab).toHaveAttribute("aria-selected", "true");
      await expect(overviewTab).toHaveAttribute("data-active", "true");
      await expect(financialTab).toHaveAttribute("aria-selected", "false");
      await expect(financialTab).toHaveAttribute("data-active", "false");

      await financialTab.click();
      await expect(financialTab).toHaveAttribute("aria-selected", "true");
      await expect(financialTab).toHaveAttribute("data-active", "true");
      await expect(overviewTab).toHaveAttribute("aria-selected", "false");
      await expect(overviewTab).toHaveAttribute("data-active", "false");

      const [overviewBg, financialBg] = await Promise.all([
        overviewTab.evaluate((el) => getComputedStyle(el).backgroundColor),
        financialTab.evaluate((el) => getComputedStyle(el).backgroundColor),
      ]);
      expect(financialBg).not.toBe(overviewBg);

      // 2. Expected Loss card has only ONE tooltip '?' button (no duplicate [?] Hybrid [?])
      const ealTooltipCount = await page
        .getByTestId("kpi-expected-loss")
        .locator('button[aria-label^="About "]')
        .count();
      expect(ealTooltipCount).toBe(1);

      // 3. PCAF badge never wraps onto two lines
      const pcafBox = await page.getByTestId("kpi-pcaf-badge").boundingBox();
      expect(pcafBox).not.toBeNull();
      expect(pcafBox!.height).toBeLessThanOrEqual(28);

      // 4. Compliance tab replaces raw GLOBAL_GHG_ISSB with Global GHG + ISSB
      await complianceTab.click();
      await expect(page.getByText("Global GHG + ISSB").first()).toBeVisible();
      await expect(page.locator("body")).not.toContainText("GLOBAL_GHG_ISSB");
    };

    // Verify in Dark Mode
    await page.getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await verifyDashboardPolish();

    // Switch to Marble & Emerald Light Mode and re-verify
    await page.getByRole("button", { name: "Light" }).click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await verifyDashboardPolish();

    // Verify Period Window (Next 90d) recalculates KPIs & keeps header/buttons single-line at 1440x900
    await page.getByTestId("time-view-run-rate").click();
    await expect(page.getByTestId("kpi-expected-loss")).toContainText(
      "Expected Annual Loss",
    );
    const runRateLoss = await page
      .getByTestId("kpi-expected-loss-value")
      .innerText();
    const runRateCarbon = await page.getByTestId("kpi-carbon-value").innerText();

    await page.getByTestId("time-view-period-window").click();
    await expect(page.getByTestId("period-window-preset")).toBeVisible();
    await page.getByTestId("period-window-preset").selectOption("90D");

    await expect(page.getByTestId("kpi-expected-loss")).toContainText(
      "Expected Period Loss",
    );
    await expect(page.getByTestId("kpi-expected-loss-value")).not.toHaveText(
      runRateLoss,
      { timeout: 10_000 },
    );
    await expect(page.getByTestId("kpi-carbon-value")).not.toHaveText(
      runRateCarbon,
      { timeout: 10_000 },
    );

    // Header action buttons stay on a single line at 1440x900
    const simBox = await page
      .getByTestId("dashboard-simulator-btn")
      .boundingBox();
    const exportBox = await page
      .getByTestId("export-reports-btn")
      .boundingBox();
    expect(simBox).not.toBeNull();
    expect(exportBox).not.toBeNull();
    expect(simBox!.height).toBeLessThanOrEqual(42);
    expect(exportBox!.height).toBeLessThanOrEqual(42);
  });
});
