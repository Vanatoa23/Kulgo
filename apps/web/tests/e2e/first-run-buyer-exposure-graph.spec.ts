import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

async function registerFreshWorkspace(page: Page, prefix: string) {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const email = `${prefix}-${suffix}@baltic-mfg.ee`;
  const orgName = `Baltic Mfg ${prefix} ${suffix}`;

  await page.goto("/");
  await page.getByRole("tab", { name: "Create Workspace" }).click();
  await page.locator("#auth-email").fill(email);
  await page.locator("#auth-password").fill("KulgoTest2026!");
  await page.locator("#auth-org-name").fill(orgName);
  await page.locator("#auth-country").selectOption("EE");
  await page.getByRole("button", { name: "Create Private Workspace" }).click();
  await expect(page.getByText(orgName)).toBeVisible({ timeout: 15_000 });
  return { email, orgName };
}

test.describe("Issues #104, #105, #113 — First-Run Network Setup, Buyer Exposure & Logical Graph", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("repairs imported inbound BOM and outbound buyer links through the Hub", async ({ page }) => {
    await page.route(/^https?:\/\/(?!127\.0\.0\.1:|localhost:)/, (route) => route.abort());
    await registerFreshWorkspace(page, "import-links");
    const pumpResponse = await page.request.post("/api/v1/workspace/products", {
      data: { name: "Pump", sku: "PUMP" },
    });
    const sensorResponse = await page.request.post("/api/v1/workspace/products", {
      data: { name: "Sensor", sku: "SENSOR" },
    });
    expect(pumpResponse.status()).toBe(201);
    expect(sensorResponse.status()).toBe(201);
    const { product: pump } = await pumpResponse.json();
    const sealResponse = await page.request.post("/api/v1/workspace/inputs", {
      data: { name: "Seal", category: "Rubber" },
    });
    expect(sealResponse.status()).toBe(201);
    const { input: seal } = await sealResponse.json();
    await page.reload();

    await page.getByLabel("Filter by product").selectOption({ label: "Pump" });
    await page.getByTestId("nav-map").click();
    await page.getByRole("button", { name: /Import \/ Export/ }).click();
    const dialog = page.getByRole("dialog", { name: /Import, Export & CSRD Report/i });
    await dialog.getByTestId("bulk-import-textarea").fill([
      "recordType,refKey,name,kind,countryCode,lat,lng,relationshipRole,fromFacility,toFacility,materialCategory,transportMode,volumeSharePct,riskStatus,inputId,productSku,distanceKm",
      "FACILITY,site,Tallinn Assembly,FACTORY,EE,59.43,24.75,OWN",
      "FACILITY,metal,Metal Supplier,FACTORY,LV,56.95,24.10,SUPPLIER",
      "FACILITY,rubber,Seal Supplier,FACTORY,PL,54.35,18.65,SUPPLIER",
      "FACILITY,pump-buyer,Pump Buyer,WAREHOUSE,FI,60.17,24.94,CLIENT",
      "FACILITY,sensor-buyer,Sensor Buyer,WAREHOUSE,SE,59.33,18.07,CLIENT",
      "LANE,,,,,,,,metal,site,Alloy,ROAD,100,GREEN,,,125.5",
      `LANE,,,,,,,,rubber,site,Rubber,ROAD,100,RED,${seal.inputId}`,
      "LANE,,,,,,,,site,pump-buyer,Pumps,SEA,100,GREEN",
      "LANE,,,,,,,,site,sensor-buyer,Sensors,SEA,100,GREEN,,SENSOR",
    ].join("\n"));
    await expect(dialog.getByTestId("preview-create-count")).toContainText("5 fac · 4 lanes");
    await dialog.getByRole("button", { name: "Import into Workspace" }).click();
    await expect(dialog.getByTestId("import-link-coverage-inbound")).toContainText("0/2");
    await expect(dialog.getByTestId("import-link-coverage-outbound")).toContainText("1/2");
    await expect(dialog.getByRole("button", { name: "Link outbound buyer lanes in Hub" })).toBeVisible();
    await dialog.getByRole("button", { name: /Link material for Metal Supplier/ }).click();

    const inspector = page.getByTestId("node-inspector-drawer");
    await expect(dialog).toBeHidden();
    await expect(inspector.getByTestId("edit-route-category-input")).toHaveValue("Alloy");
    await inspector.getByTestId("edit-route-new-material-btn").click();
    await inspector.getByLabel("Inline new material name").fill("Pump housing");
    await inspector.getByLabel("Inline new material category").fill("Alloy");
    await inspector.getByLabel("New material BOM product").selectOption(pump.productId);
    await inspector.getByRole("button", { name: "Create & Select" }).click();
    await expect(inspector.getByTestId("edit-route-material-select")).not.toHaveValue("");
    await inspector.getByRole("button", { name: "Save Route", exact: true }).click();
    await expect(inspector.getByText("Route attributes saved.")).toBeVisible();
    const network = await (await page.request.get("/api/v1/workspace/network")).json();
    expect(network.lanes).toEqual(expect.arrayContaining([
      expect.objectContaining({ materialCategory: "Alloy", distanceKm: 125.5, inputId: expect.any(String) }),
    ]));

    await page.getByTestId("nav-map").click();
    await page.getByLabel("Filter by product").selectOption({ label: "All Products" });
    await page.getByRole("button", { name: /What-If/i }).click();
    const exposure = page.getByTestId("whatif-buyer-exposure");
    await expect(exposure).toContainText("No linked BOM data");
    await expect(exposure.getByRole("button", { name: /Link material for Metal Supplier/ })).toHaveCount(0);
    await exposure.getByRole("button", { name: /Link material for Seal Supplier/ }).click();
    await expect(inspector.getByTestId("edit-route-material-select")).toHaveValue(seal.inputId);
    await inspector.getByLabel("BOM product for existing material").selectOption(pump.productId);
    await inspector.getByRole("button", { name: "Save BOM product" }).click();
    await expect(inspector.getByRole("button", { name: "Save BOM product" })).toBeHidden();

    await page.getByTestId("nav-map").click();
    await page.getByRole("button", { name: /What-If/i }).click();
    await expect(exposure).toContainText("No linked buyer data");
    await exposure.getByRole("button", { name: "Link outbound buyer lanes in Hub" }).click();
    await page.getByTestId(`link-product-buyers-btn-${pump.productId}`).click();
    const linker = page.getByTestId(`product-buyer-linker-${pump.productId}`);
    await linker.getByText("Pump Buyer").click();
    await linker.getByRole("button", { name: "Save Linked Buyers" }).click();
    await expect(page.getByTestId("hub-products-panel")).toContainText("Saved buyer links: 1 outbound lane linked");

    await page.getByTestId("nav-map").click();
    await page.getByRole("button", { name: /What-If/i }).click();
    await expect(exposure).toContainText("2/2 outbound lanes linked");
    await expect(exposure.getByTestId("exposed-buyers-list").getByRole("listitem")).toHaveCount(1);
    await expect(exposure).toContainText("Pump Buyer");
    await expect(exposure).not.toContainText("Sensor Buyer");
  });

  test("previews owned-site selection and retries a corrected buyer CSV file", async ({ page }) => {
    await registerFreshWorkspace(page, "buyer-file");
    const catalogue = await page.request.post("/api/v1/workspace/products", {
      data: { name: "Example Controller", sku: "CTRL-1" },
    });
    expect(catalogue.status()).toBe(201);
    const { product } = await catalogue.json();
    for (const name of ["East Dispatch", "West Dispatch"]) {
      const response = await page.request.post("/api/v1/workspace/facilities", {
        data: { name, kind: "WAREHOUSE", countryCode: "EE", lat: 59.4, lng: 24.7, isOwnFacility: true },
      });
      expect(response.status()).toBe(201);
    }

    await page.reload();
    await page.getByTestId("hub-import-suppliers-btn").click();
    const dialog = page.getByRole("dialog", { name: /Import, Export & CSRD Report/i });
    const input = dialog.locator("input[type=file]");
    const run = dialog.getByRole("button", { name: "Import into Workspace" });
    await input.setInputFiles({
      name: "buyers.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("buyer_name,country_code,product_sku,material_category\nExample Buyer,FI,UNKNOWN,Controllers"),
    });
    const select = dialog.getByLabel("Default owned site for imported routes");
    await expect(select).toHaveValue("");
    await expect(run).toBeDisabled();
    await select.selectOption({ label: "West Dispatch (EE)" });
    const westSiteId = await select.inputValue();
    await expect(dialog.getByTestId("preview-reject-count")).toContainText("1 row");
    await expect(dialog.getByText(/Product "UNKNOWN" was not found/)).toBeVisible();
    const before = await (await page.request.get("/api/v1/workspace/network")).json();
    expect(before.facilities).toHaveLength(2);
    expect(before.lanes).toHaveLength(0);

    await run.click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByTestId("result-export-errors-btn").click(),
    ]);
    const retryCsv = (await readFile((await download.path())!, "utf8"))
      .replace(",UNKNOWN,Controllers", ",CTRL-1,Controllers");
    expect(retryCsv).toContain(westSiteId);
    const retryFile = { name: "buyers-fixed.csv", mimeType: "text/csv", buffer: Buffer.from(retryCsv) };
    await input.setInputFiles(retryFile);
    await expect(dialog.getByTestId("preview-create-count")).toContainText("0 fac · 1 lanes");
    await run.click();
    await expect(dialog.getByTestId("result-create-count")).toContainText("0 fac · 1 lanes");
    await input.setInputFiles(retryFile);
    await expect(dialog.getByTestId("preview-skip-count")).toContainText("1 fac · 1 lanes");
    await run.click();
    await expect(dialog.getByTestId("result-skip-count")).toContainText("1 fac · 1 lanes");

    const network = await (await page.request.get("/api/v1/workspace/network")).json();
    expect(network.facilities).toHaveLength(3);
    expect(network.lanes).toMatchObject([{ fromFacilityId: westSiteId, productId: product.productId }]);
  });

  test("Issue #104: two-site bulk import with default-site confirmation, collapsed declarations, Inbound/Outbound toggle, and unblocked 1440x900 inspector", async ({
    page,
  }) => {
    await registerFreshWorkspace(page, "twosite");

    // 1. Primary onboarding CTA is "Import my network", demo is clearly separate
    await expect(page.getByTestId("hub-onboarding-import-btn")).toBeVisible();
    await expect(page.getByTestId("hub-onboarding-demo-btn")).toBeVisible();

    // 2. Open Import modal via primary CTA
    await page.getByTestId("hub-onboarding-import-btn").click();
    await expect(page.getByRole("dialog")).toBeVisible();

    // 3. Supplier-only CSV on empty workspace requires explicit default-site confirmation
    const csvArea = page.locator("textarea");
    await csvArea.fill(
      [
        "supplier_name,country_code,material_category,annual_volume",
        "Nordic AluWorks AB,SE,Aluminum,200",
      ].join("\n"),
    );
    const confirmHq = page.getByTestId("confirm-default-site-checkbox");
    await expect(confirmHq).toBeVisible();
    await expect(page.getByTestId("import-approx-location-notice")).toBeVisible();
    const runImportBtn = page.getByRole("button", { name: "Import into Workspace" });
    await expect(runImportBtn).toBeDisabled();
    await confirmHq.check();
    await expect(page.getByTestId("preview-create-count")).toContainText("2 fac · 1 lanes");
    const beforeSample = await (await page.request.get("/api/v1/workspace/network")).json();
    expect(beforeSample.facilities).toHaveLength(0);

    // 4. Load Two-Site Manufacturer Sample CSV (2 own sites, 2 suppliers, 2 buyers, 2 inbound + 2 outbound lanes)
    await page.getByTestId("load-sample-two-site-csv-btn").click();
    const routePreview = page.getByTestId("import-route-connections-preview");
    await expect(routePreview).toBeVisible();
    await expect(routePreview).toContainText("Tallinn Main Assembly");
    await expect(routePreview).toContainText("Tartu Distribution Hub");
    await expect(runImportBtn).toBeEnabled();

    await runImportBtn.click();
    const summary = page.getByTestId("import-success-summary");
    await expect(summary).toBeVisible({ timeout: 10_000 });
    await expect(summary).toContainText("2 owned sites");
    await expect(summary).toContainText("2 suppliers");
    await expect(summary).toContainText("2 buyers");
    await expect(summary).toContainText("2 inbound");
    await expect(summary).toContainText("2 outbound");
    await page.getByRole("button", { name: "Inspect in Network Hub" }).click();

    // 5. Populated network collapses empty DECLARED COMPANIES into compact bar
    await expect(page.getByTestId("declarations-collapsed-bar")).toBeVisible();

    // 6. Tier-1 Supplier copy (no "Level 0")
    await page.getByTestId("add-supplier-btn").click();
    await expect(page.getByTestId("hub-column-supplier")).toContainText(
      "Add Tier-1 Supplier",
    );
    await expect(page.getByTestId("hub-column-supplier")).not.toContainText(
      "Level 0",
    );
    await page
      .getByTestId("hub-column-supplier")
      .getByRole("button", { name: "Cancel" })
      .click();

    // 7. Click owned site -> NodeInspectorDrawer opens side-by-side at 1440x900 without blocking + Add Client
    await page
      .getByTestId("hub-column-own")
      .getByRole("button", { name: /Tallinn Main Assembly/i })
      .click();
    const inspector = page.getByTestId("node-inspector-drawer");
    await expect(inspector).toBeVisible();

    const addClientBtn = page.getByTestId("add-client-btn");
    const inspectorBox = await inspector.boundingBox();
    const addClientBox = await addClientBtn.boundingBox();
    expect(inspectorBox && addClientBox).toBeTruthy();
    // Inspector must not overlap + Add Client button horizontally
    expect(addClientBox!.x + addClientBox!.width).toBeLessThanOrEqual(
      inspectorBox!.x + 2,
    );

    // 8. Inbound / Outbound route direction toggle on owned facility
    await inspector.getByTestId("add-route-btn").click();
    await expect(inspector.getByTestId("route-direction-toggle")).toBeVisible();

    // Create an INBOUND route from an upstream supplier directly into Tallinn Main Assembly
    await inspector.getByTestId("route-dir-inbound").click();
    await inspector
      .getByLabel("Route connected facility")
      .selectOption({ label: "Tampere Optics Oy (FI)" });
    await inspector.getByRole("button", { name: "Save Route" }).first().click();
    await expect(inspector).toContainText("Connected Routes (3)", {
      timeout: 10_000,
    });
    await expect(inspector).toContainText("Tampere Optics Oy");

    // Create an OUTBOUND route to a downstream client from Tallinn Main Assembly
    await inspector.getByTestId("add-route-btn").click();
    await inspector.getByTestId("route-dir-outbound").click();
    await inspector
      .getByLabel("Route connected facility")
      .selectOption({ label: "Munich Precision Robotics GmbH (DE)" });
    await inspector.getByRole("button", { name: "Save Route" }).first().click();
    await expect(inspector).toContainText("Connected Routes (4)", {
      timeout: 10_000,
    });
    await expect(inspector).toContainText("Munich Precision Robotics GmbH");
  });

  test("Issues #105 & #113: product-disruption buyer exposure (2 affected, 1 unrelated, unlinked empty state) + Logical Graph left-to-right flow & fitView bounds", async ({
    page,
  }) => {
    await registerFreshWorkspace(page, "exposure");

    // Seed a deterministic fixture via authenticated session cookies:
    // 2 products (Pump X, Sensor Y), 1 own site, 2 suppliers, 3 buyers (2 for Pump X, 1 unrelated for Sensor Y)
    const fixture = await page.evaluate(async () => {
      const post = async (url: string, body: unknown) => {
        const res = await fetch(url, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`${url} failed: ${res.status} ${await res.text()}`);
        return res.json();
      };

      const { product: prodX } = await post("/api/v1/workspace/products", {
        name: "Industrial Pump X",
        sku: "PUMP-X",
      });
      const { product: prodY } = await post("/api/v1/workspace/products", {
        name: "Sensor Module Y",
        sku: "SENS-Y",
      });
      const { input: inputAlloy } = await post("/api/v1/workspace/inputs", {
        name: "Alloy Housing",
        category: "Metals",
        productId: prodX.productId,
      });
      const { input: inputOptics } = await post("/api/v1/workspace/inputs", {
        name: "Optical Lens",
        category: "Optics",
        productId: prodY.productId,
      });

      const { facility: own } = await post("/api/v1/workspace/facilities", {
        name: "Tallinn Assembly HQ",
        kind: "FACTORY",
        countryCode: "EE",
        lat: 59.437,
        lng: 24.7536,
        isOwnFacility: true,
        relationshipRole: "OWN",
      });
      const { facility: supRiga } = await post("/api/v1/workspace/facilities", {
        name: "Riga Foundry",
        kind: "FACTORY",
        countryCode: "LV",
        lat: 56.9496,
        lng: 24.1052,
        isOwnFacility: false,
        relationshipRole: "SUPPLIER",
      });
      const { facility: supGdansk } = await post("/api/v1/workspace/facilities", {
        name: "Gdansk Optics",
        kind: "FACTORY",
        countryCode: "PL",
        lat: 54.352,
        lng: 18.6466,
        isOwnFacility: false,
        relationshipRole: "SUPPLIER",
      });
      const { facility: buyerHelsinki } = await post("/api/v1/workspace/facilities", {
        name: "Helsinki OEM",
        kind: "WAREHOUSE",
        countryCode: "FI",
        lat: 60.1699,
        lng: 24.9384,
        isOwnFacility: false,
        relationshipRole: "CLIENT",
      });
      const { facility: buyerMunich } = await post("/api/v1/workspace/facilities", {
        name: "Munich Robotics",
        kind: "WAREHOUSE",
        countryCode: "DE",
        lat: 48.1351,
        lng: 11.582,
        isOwnFacility: false,
        relationshipRole: "CLIENT",
      });
      const { facility: buyerStockholm } = await post("/api/v1/workspace/facilities", {
        name: "Stockholm Retail",
        kind: "WAREHOUSE",
        countryCode: "SE",
        lat: 59.3293,
        lng: 18.0686,
        isOwnFacility: false,
        relationshipRole: "CLIENT",
      });

      const { lane: laneUpX } = await post("/api/v1/workspace/lanes", {
        fromFacilityId: supRiga.facilityId,
        toFacilityId: own.facilityId,
        direction: "UPSTREAM",
        inputId: inputAlloy.inputId,
        materialCategory: "Metals",
        transportMode: "ROAD",
        volumeSharePct: 100,
        riskStatus: "RED",
        riskReason: "Sanctions disruption on Riga corridor",
      });
      await post("/api/v1/workspace/lanes", {
        fromFacilityId: supGdansk.facilityId,
        toFacilityId: own.facilityId,
        direction: "UPSTREAM",
        inputId: inputOptics.inputId,
        materialCategory: "Optics",
        transportMode: "SEA",
        volumeSharePct: 100,
        riskStatus: "GREEN",
      });

      // Initially create Helsinki & Munich outbound lanes UNLINKED (productId: null) to verify unlinked empty state
      const { lane: laneOutHelsinki } = await post("/api/v1/workspace/lanes", {
        fromFacilityId: own.facilityId,
        toFacilityId: buyerHelsinki.facilityId,
        direction: "DOWNSTREAM",
        materialCategory: "Finished Goods",
        transportMode: "SEA",
        volumeSharePct: 60,
        riskStatus: "GREEN",
      });
      const { lane: laneOutMunich } = await post("/api/v1/workspace/lanes", {
        fromFacilityId: own.facilityId,
        toFacilityId: buyerMunich.facilityId,
        direction: "DOWNSTREAM",
        materialCategory: "Finished Goods",
        transportMode: "ROAD",
        volumeSharePct: 40,
        riskStatus: "GREEN",
      });
      // Unrelated buyer explicitly linked to Sensor Module Y
      await post("/api/v1/workspace/lanes", {
        fromFacilityId: own.facilityId,
        toFacilityId: buyerStockholm.facilityId,
        direction: "DOWNSTREAM",
        productId: prodY.productId,
        inputId: inputAlloy.inputId,
        materialCategory: "Sensor Module Y",
        transportMode: "SEA",
        volumeSharePct: 100,
        riskStatus: "GREEN",
      });

      return {
        prodXId: prodX.productId as string,
        laneUpXId: laneUpX.laneId as string,
        laneOutHelsinkiId: laneOutHelsinki.laneId as string,
        laneOutMunichId: laneOutMunich.laneId as string,
      };
    });

    await page.reload();
    await expect(page.getByText("Tallinn Assembly HQ")).toBeVisible({
      timeout: 15_000,
    });

    // 1. Verify "No linked buyer data" state in What-If Simulator before linking Pump X buyers
    await page.getByRole("button", { name: /Supply Map/i }).click();
    await page
      .getByLabel("Filter by product")
      .selectOption({ label: "Industrial Pump X" });
    await expect(page.getByTestId("map-product-buyer-coverage")).toContainText(
      "No linked buyer data",
    );

    await page.getByRole("button", { name: /What-If/i }).click();
    await page
      .getByTestId(`simulate-disrupt-lane-${fixture.laneUpXId}`)
      .click();
    const exposureCard = page.getByTestId("whatif-buyer-exposure");
    await expect(exposureCard).toContainText("No linked buyer data");
    await expect(exposureCard).toContainText("Industrial Pump X");

    // 2. Use the direct next step ("Link buyers in Hub") to bulk-link Helsinki OEM & Munich Robotics to Industrial Pump X
    await exposureCard.getByRole("button", { name: /Link outbound buyer/i }).click();
    await expect(page.getByTestId("hub-products-panel")).toBeVisible({
      timeout: 10_000,
    });
    await page
      .getByTestId(`link-product-buyers-btn-${fixture.prodXId}`)
      .click();
    const linker = page.getByTestId(`product-buyer-linker-${fixture.prodXId}`);
    await expect(linker).toBeVisible();
    await linker.getByText("Helsinki OEM").click();
    await linker.getByText("Munich Robotics").click();
    await linker.getByRole("button", { name: "Save Linked Buyers" }).click();
    await expect(page.getByTestId("hub-products-panel")).toContainText(
      "2 linked buyer lanes",
      { timeout: 10_000 },
    );

    // 3. Re-check Supply Map (Clients filter) & What-If Simulator: ONLY Helsinki OEM and Munich Robotics are exposed; Stockholm Retail is excluded
    await page.getByRole("button", { name: /Supply Map/i }).click();
    await page
      .getByRole("group", { name: "Supply flow direction filter" })
      .getByRole("button", { name: "Clients" })
      .click();
    await expect(page.getByTestId("map-product-buyer-coverage")).toContainText(
      "showing 2 linked buyers (2 of 3 outbound lanes)",
    );
    await page.getByRole("button", { name: /What-If/i }).click();
    await page
      .getByTestId(`simulate-disrupt-lane-${fixture.laneUpXId}`)
      .click();
    await expect(exposureCard).toContainText("Helsinki OEM");
    await expect(exposureCard).toContainText("Munich Robotics");
    await expect(exposureCard).not.toContainText("Stockholm Retail");
    await page.getByRole("button", { name: "Close What-If Simulator" }).click();

    await page.getByLabel("Filter by product").selectOption({ label: "Sensor Module Y" });
    await page.getByRole("button", { name: /What-If/i }).click();
    await expect(exposureCard).toContainText("No buyers exposed");
    await expect(exposureCard).not.toContainText("Industrial Pump X");
    await page.getByRole("slider", { name: "Volume share" }).first().fill("50");
    await expect(exposureCard).toContainText("Current Disruption Buyer Exposure");
    await expect(exposureCard).toContainText("No buyers exposed");
    await expect(exposureCard).not.toContainText("Stockholm Retail");
    await page.getByRole("button", { name: "Close What-If Simulator" }).click();

    // 4. Issue #113: Switch to Logical Graph (All Products) and verify natural left-to-right column order + zero right-edge clipping at 1440x900
    await page
      .getByLabel("Filter by product")
      .selectOption({ label: "All Products" });
    await page.getByRole("button", { name: /Logical Graph/i }).click();
    const graphContainer = page.locator(".react-flow");
    await expect(graphContainer).toBeVisible({ timeout: 10_000 });
    await expect(graphContainer.getByText("Helsinki OEM")).toBeVisible({
      timeout: 10_000,
    });

    // Wait briefly for React Flow fitView animation/layout to settle
    await page.waitForTimeout(450);

    const containerBox = await graphContainer.boundingBox();
    expect(containerBox).toBeTruthy();

    const getNodeBox = async (label: string) => {
      const box = await graphContainer
        .locator(".react-flow__node", { hasText: label })
        .first()
        .boundingBox();
      expect(box, `Expected node box for ${label}`).toBeTruthy();
      return box!;
    };

    const supplierBox = await getNodeBox("Riga Foundry");
    const materialBox = await getNodeBox("Alloy Housing");
    const ownBox = await getNodeBox("Tallinn Assembly HQ");
    const productBox = await getNodeBox("Industrial Pump X");
    const clientBox = await getNodeBox("Helsinki OEM");

    // Natural physical flow left-to-right: Suppliers -> Materials -> Own HQ -> Finished Products -> Downstream Clients
    expect(supplierBox.x).toBeLessThan(materialBox.x);
    expect(materialBox.x).toBeLessThan(ownBox.x);
    expect(ownBox.x).toBeLessThan(productBox.x);
    expect(productBox.x).toBeLessThan(clientBox.x);

    // Every rendered node (especially rightmost Downstream Clients) must fit within the graph container without right-edge clipping
    const allNodes = graphContainer.locator(".react-flow__node");
    const nodeCount = await allNodes.count();
    expect(nodeCount).toBeGreaterThanOrEqual(8);
    for (let i = 0; i < nodeCount; i += 1) {
      const box = await allNodes.nth(i).boundingBox();
      expect(box).toBeTruthy();
      expect(box!.x).toBeGreaterThanOrEqual(containerBox!.x - 2);
      expect(box!.x + box!.width).toBeLessThanOrEqual(
        containerBox!.x + containerBox!.width + 2,
      );
    }

    // 5. Issue #104: Load Estonia Product X Demo and verify sidebar hides the demo button once already inside demo workspace
    await page.getByRole("button", { name: /Load Estonia Product X Demo/i }).click();
    await expect(
      page.locator('aside[aria-label="Primary navigation"]').getByRole("button", {
        name: /Load Estonia Product X Demo/i,
      }),
    ).toHaveCount(0, { timeout: 15_000 });
    await expect(graphContainer.getByText("Product X")).toBeVisible({
      timeout: 10_000,
    });
  });
});
