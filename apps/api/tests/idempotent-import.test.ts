import { randomUUID } from "node:crypto";
import {
  AnalyticsSummarySchema,
  BulkImportSummarySchema,
  WorkspaceNetworkResponseSchema,
} from "@kulgo/shared";
import { describe, expect, it } from "vitest";
import { buildImportErrorsCsv } from "../../web/src/lib/import-errors-csv.js";
import { createTestApp } from "../src/app.js";
import { parseCsvRecords } from "../src/workspace/import-export.js";
import { buildXlsxBuffer } from "../src/workspace/xlsx.js";

async function registerOrg(
  app: ReturnType<typeof createTestApp>,
  params: { email: string; organizationName: string; countryCode?: string },
) {
  const res = await app.request("/api/v1/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: params.email,
      password: "StrongPassword123!",
      organizationName: params.organizationName,
      countryCode: params.countryCode ?? "EE",
      sector: "Electronics",
    }),
  });
  expect(res.status).toBe(201);
  const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
  expect(cookie).toContain("kulgo_session=");
  const body = (await res.json()) as { organization: { orgId: string } };
  return { cookie, orgId: body.organization.orgId };
}

const CSV_HEADER =
  "recordType,refKey,name,kind,countryCode,lat,lng,isOwnFacility,sector,esgBadges,estimatedScope12Tco2e,fromFacility,toFacility,materialCategory,transportMode,volumeSharePct,annualVolume,volumeUnit,annualSpendEur,riskStatus";

function buildSyntheticCsv(options?: {
  includeBadRow?: boolean;
  fixBadRow?: boolean;
  overrideFirstLaneVolume?: number;
  overrideFirstFacilitySector?: string;
}): string {
  const rows: string[] = [
    CSV_HEADER,
    `FACILITY,hq-ee,Tallinn Main Assembly,HQ,EE,59.4370,24.7536,true,${options?.overrideFirstFacilitySector ?? "Electronics"},ISO 14001|RE100,180,,,,,,,,,`,
    "FACILITY,sup-fi,Helsinki Precision Metals,FACTORY,FI,60.1699,24.9384,false,Metals,EcoVadis Gold,140,,,,,,,,,",
    "FACILITY,sup-se,Gothenburg Polymer Works,FACTORY,SE,57.7089,11.9746,false,Chemicals,ISO 14001,110,,,,,,,,,",
    // Two distinct lanes sharing the same endpoints (sup-fi -> hq-ee): different material AND different mode
    `LANE,aluminum-sea,,,,,,,,,,sup-fi,hq-ee,Aluminum Housings,SEA,60,${options?.overrideFirstLaneVolume ?? 450},TONNES,620000,GREEN`,
    "LANE,,,,,,,,,,,sup-fi,hq-ee,Aluminum Housings,AIR,40,120,TONNES,280000,GREEN",
    "LANE,,,,,,,,,,,sup-fi,hq-ee,Copper Busbars,SEA,100,200,TONNES,340000,GREEN",
    "LANE,,,,,,,,,,,sup-se,hq-ee,Polymer Enclosures,ROAD,100,310,TONNES,410000,YELLOW",
  ];

  if (options?.includeBadRow) {
    rows.push(
      "LANE,,,,,,,,,,,ghost-supplier,hq-ee,Backup Gaskets,ROAD,100,80,TONNES,95000,GREEN",
    );
  } else if (options?.fixBadRow) {
    rows.push(
      "LANE,,,,,,,,,,,sup-se,hq-ee,Backup Gaskets,ROAD,100,80,TONNES,95000,GREEN",
    );
  }

  return rows.join("\n");
}

describe("Issue #103 — Idempotent CSV/JSON network imports & dry-run preview", () => {
  async function importFixture() {
    const app = createTestApp();
    const { cookie } = await registerOrg(app, {
      email: "import-fixture@example.com",
      organizationName: "Import Fixture AS",
    });
    return {
      async submit(body: string, dryRun = false) {
        const response = await app.request(`/api/v1/workspace/import?dryRun=${dryRun}`, {
          method: "POST",
          headers: { "Content-Type": "text/csv", Cookie: cookie },
          body,
        });
        expect(response.status).toBe(200);
        return BulkImportSummarySchema.parse(await response.json());
      },
      async network() {
        const response = await app.request("/api/v1/workspace/network", {
          headers: { Cookie: cookie },
        });
        expect(response.status).toBe(200);
        return WorkspaceNetworkResponseSchema.parse(await response.json());
      },
    };
  }

  const facilityRows = [
    "FACILITY,hq-ee,Tallinn HQ,HQ,EE,59.4370,24.7536,true,,,,,,,,,,,,",
    "FACILITY,sup-fi,Helsinki Mill,FACTORY,FI,60.1699,24.9384,false,,,,,,,,,,,,",
  ];

  it("retries only the exported CSV row after fixing its invalid value", async () => {
    const { submit, network } = await importFixture();
    const source = [
      `${CSV_HEADER},pcfVerified`,
      ...facilityRows,
      "LANE,,,,,,,,,,,sup-fi,hq-ee,Steel Sheet,SEA,100,80,TONNES,10000,GREEN,maybe",
    ].join("\n");

    const original = await submit(source);
    expect(original).toMatchObject({ createdFacilities: 2, createdLanes: 0, rejectedRows: 1 });
    const { facilities } = await network();
    const from = facilities.find((f) => f.name === "Helsinki Mill")!.facilityId;
    const to = facilities.find((f) => f.name === "Tallinn HQ")!.facilityId;
    expect(original.errors[0]).toMatchObject({
      field: "pcfVerified",
      retryFacilityIds: { from, to },
    });

    const exported = buildImportErrorsCsv(original.errors, source);
    expect(exported.trim().split("\n")).toHaveLength(2);
    expect(exported).toContain(`,${from},${to},Steel Sheet,`);
    const stillInvalid = await submit(exported, true);
    expect(stillInvalid).toMatchObject({ createdLanes: 0, rejectedRows: 1 });
    expect(buildImportErrorsCsv(stillInvalid.errors, exported).split("\n")[0]).toBe(exported.split("\n")[0]);
    const corrected = exported.replace(",GREEN,maybe", ",GREEN,true");
    const preview = await submit(corrected, true);
    expect(preview).toMatchObject({ createdFacilities: 0, createdLanes: 1, rejectedRows: 0 });
    const committed = await submit(corrected);
    expect(committed).toEqual({ ...preview, dryRun: false });
    expect(await submit(corrected)).toMatchObject({ createdLanes: 0, skippedLanes: 1, rejectedRows: 0 });
    expect((await network()).lanes).toMatchObject([
      { fromFacilityId: from, toFacilityId: to, annualVolume: 80, pcfVerified: true },
    ]);
  });

  it("rejects all conflicting unkeyed rows, including a changed match on a later import", async () => {
    const { submit, network } = await importFixture();
    const lane = "LANE,,,,,,,,,,,sup-fi,hq-ee,Steel Sheet,SEA,100,80,TONNES,10000,GREEN";
    const alias = lane.replace("sup-fi,hq-ee,Steel Sheet", "Helsinki Mill,Tallinn HQ,steel  sheet");
    const conflicting = alias.replace(",80,TONNES", ",90,TONNES");
    const csv = (...rows: string[]) => [CSV_HEADER, ...facilityRows, ...rows].join("\n");

    for (const [first, second] of [[lane, conflicting], [conflicting, lane]] as const) {
      const preview = await submit(csv(first, second), true);
      expect(preview).toMatchObject({ createdLanes: 0, updatedLanes: 0, rejectedRows: 2 });
      expect(preview.errors.map((error) => error.row)).toEqual([4, 5]);
      expect(await submit(csv(first, second))).toMatchObject({
        createdLanes: 0, updatedLanes: 0, rejectedRows: 2,
      });
    }
    expect((await network()).lanes).toEqual([]);
    expect(await submit(csv(lane, alias))).toMatchObject({
      createdLanes: 1, skippedLanes: 1, rejectedRows: 0,
    });
    const before = (await network()).lanes;
    expect(await submit(csv(conflicting))).toMatchObject({
      createdLanes: 0, updatedLanes: 0, rejectedRows: 1,
    });
    expect((await network()).lanes).toEqual(before);
    const laneId = before[0]!.laneId;
    expect(await submit([
      `${CSV_HEADER},laneId`,
      ...facilityRows,
      `${conflicting},${laneId}`,
    ].join("\n"))).toMatchObject({ createdLanes: 0, updatedLanes: 1, rejectedRows: 0 });
    expect((await network()).lanes).toMatchObject([{ laneId, annualVolume: 90 }]);
  });

  it("reindexes keyed moves with the same direction in preview and commit", async () => {
    const { submit, network } = await importFixture();
    const header = `${CSV_HEADER},direction`;
    const client = "FACILITY,client,Stockholm Client,CUSTOMER,SE,59.33,18.07,false";
    const lane = (refKey: string, destination: string, material: string, direction = "") =>
      `LANE,${refKey},,,,,,,,,,sup-fi,${destination},${material},SEA,100,80,TONNES,10000,GREEN,${direction}`;
    const initial = [header, ...facilityRows, client, lane("keyed-1", "hq-ee", "Steel"), lane("keyed-2", "hq-ee", "Copper")].join("\n");
    expect(await submit(initial)).toMatchObject({ createdLanes: 2, rejectedRows: 0 });

    const move = [
      header,
      ...facilityRows,
      client,
      lane("keyed-1", "client", "Steel"),
      lane("", "client", "Steel"),
      lane("keyed-2", "client", "Copper", "UPSTREAM"),
      lane("", "client", "Copper", "UPSTREAM"),
    ].join("\n");
    const preview = await submit(move, true);
    expect(preview).toMatchObject({ createdLanes: 0, updatedLanes: 2, skippedLanes: 2, rejectedRows: 0 });
    expect(await submit(move)).toEqual({ ...preview, dryRun: false });
    const { lanes } = await network();
    expect(lanes).toHaveLength(2);
    expect(lanes).toEqual(expect.arrayContaining([
      expect.objectContaining({ materialCategory: "Steel", direction: "DOWNSTREAM" }),
      expect.objectContaining({ materialCategory: "Copper", direction: "UPSTREAM" }),
    ]));
  });

  it("serializes concurrent first uploads of the same CSV for one organization", async () => {
    const { submit, network } = await importFixture();
    const csv = [
      CSV_HEADER,
      ...facilityRows,
      "LANE,,,,,,,,,,,sup-fi,hq-ee,Steel Sheet,SEA,100,80,TONNES,10000,GREEN",
    ].join("\n");
    const results = await Promise.all([submit(csv), submit(csv)]);
    expect(results).toEqual(expect.arrayContaining([
      expect.objectContaining({ createdFacilities: 2, createdLanes: 1, rejectedRows: 0 }),
      expect.objectContaining({ skippedFacilities: 2, skippedLanes: 1, rejectedRows: 0 }),
    ]));
    const { facilities, lanes } = await network();
    expect(facilities).toHaveLength(2);
    expect(lanes).toHaveLength(1);
  });

  it("never duplicates committed lanes or alters analytics metrics on partial-failure CSV retry", async () => {
    const app = createTestApp();
    const org = await registerOrg(app, {
      email: "retry-csv@estonia-mfg.ee",
      organizationName: "Retry Safe Mfg AS",
    });

    const partialCsv = buildSyntheticCsv({ includeBadRow: true });

    // 1. Dry-run preview before first commit: reports exact create/reject counts with zero writes
    const preview1Res = await app.request(
      "/api/v1/workspace/import?dryRun=true",
      {
        method: "POST",
        headers: { "Content-Type": "text/csv", Cookie: org.cookie },
        body: partialCsv,
      },
    );
    expect(preview1Res.status).toBe(200);
    const preview1 = BulkImportSummarySchema.parse(await preview1Res.json());
    expect(preview1.dryRun).toBe(true);
    expect(preview1.createdFacilities).toBe(3);
    expect(preview1.createdLanes).toBe(4);
    expect(preview1.updatedFacilities).toBe(0);
    expect(preview1.updatedLanes).toBe(0);
    expect(preview1.skippedFacilities).toBe(0);
    expect(preview1.skippedLanes).toBe(0);
    expect(preview1.rejectedRows).toBe(1);
    expect(preview1.errors).toHaveLength(1);
    expect(preview1.errors[0]?.entity).toBe("LANE");
    expect(preview1.errors[0]?.field).toBe("fromFacility");

    // Verify dry-run wrote nothing to workspace
    const emptyNet = WorkspaceNetworkResponseSchema.parse(
      await (
        await app.request("/api/v1/workspace/network", {
          headers: { Cookie: org.cookie },
        })
      ).json(),
    );
    expect(emptyNet.facilities).toHaveLength(0);
    expect(emptyNet.lanes).toHaveLength(0);

    // 2. Commit the partial-failure CSV
    const commit1Res = await app.request("/api/v1/workspace/import", {
      method: "POST",
      headers: { "Content-Type": "text/csv", Cookie: org.cookie },
      body: partialCsv,
    });
    expect(commit1Res.status).toBe(200);
    const commit1 = BulkImportSummarySchema.parse(await commit1Res.json());
    expect(commit1.dryRun).toBe(false);
    expect(commit1.createdFacilities).toBe(3);
    expect(commit1.createdLanes).toBe(4);
    expect(commit1.rejectedRows).toBe(1);
    expect(commit1.errors).toHaveLength(1);

    const netAfter1 = WorkspaceNetworkResponseSchema.parse(
      await (
        await app.request("/api/v1/workspace/network", {
          headers: { Cookie: org.cookie },
        })
      ).json(),
    );
    expect(netAfter1.facilities).toHaveLength(3);
    expect(netAfter1.lanes).toHaveLength(4);

    const analyticsAfter1 = AnalyticsSummarySchema.parse(
      await (
        await app.request("/api/v1/analytics/summary", {
          headers: { Cookie: org.cookie },
        })
      ).json(),
    );

    // 3. Remove the rejected row and re-upload the exact same valid rows
    const validOnlyCsv = buildSyntheticCsv();
    const preview2Res = await app.request(
      "/api/v1/workspace/import?dryRun=true",
      {
        method: "POST",
        headers: { "Content-Type": "text/csv", Cookie: org.cookie },
        body: validOnlyCsv,
      },
    );
    const preview2 = BulkImportSummarySchema.parse(await preview2Res.json());
    expect(preview2.createdFacilities).toBe(0);
    expect(preview2.updatedFacilities).toBe(0);
    expect(preview2.skippedFacilities).toBe(3);
    expect(preview2.createdLanes).toBe(0);
    expect(preview2.updatedLanes).toBe(0);
    expect(preview2.skippedLanes).toBe(4);
    expect(preview2.rejectedRows).toBe(0);

    const commit2Res = await app.request("/api/v1/workspace/import", {
      method: "POST",
      headers: { "Content-Type": "text/csv", Cookie: org.cookie },
      body: validOnlyCsv,
    });
    const commit2 = BulkImportSummarySchema.parse(await commit2Res.json());
    expect(commit2.createdFacilities).toBe(0);
    expect(commit2.updatedFacilities).toBe(0);
    expect(commit2.skippedFacilities).toBe(3);
    expect(commit2.createdLanes).toBe(0);
    expect(commit2.updatedLanes).toBe(0);
    expect(commit2.skippedLanes).toBe(4);
    expect(commit2.rejectedRows).toBe(0);

    // Network lane count and analytics metrics MUST remain strictly identical
    const netAfter2 = WorkspaceNetworkResponseSchema.parse(
      await (
        await app.request("/api/v1/workspace/network", {
          headers: { Cookie: org.cookie },
        })
      ).json(),
    );
    expect(netAfter2.facilities).toHaveLength(3);
    expect(netAfter2.lanes).toHaveLength(4);

    const analyticsAfter2 = AnalyticsSummarySchema.parse(
      await (
        await app.request("/api/v1/analytics/summary", {
          headers: { Cookie: org.cookie },
        })
      ).json(),
    );
    expect(analyticsAfter2.resilienceScore).toBe(
      analyticsAfter1.resilienceScore,
    );
    expect(analyticsAfter2.esg.upstreamScope3Tco2e).toBe(
      analyticsAfter1.esg.upstreamScope3Tco2e,
    );
    expect(analyticsAfter2.esg.transportScope3Tco2e).toBe(
      analyticsAfter1.esg.transportScope3Tco2e,
    );
    expect(analyticsAfter2.financialRisk?.baseEur).toBe(
      analyticsAfter1.financialRisk?.baseEur,
    );

    // 4. Fix the rejected row and resubmit the full CSV -> only 1 new lane created
    const fixedFullCsv = buildSyntheticCsv({ fixBadRow: true });
    const commit3Res = await app.request("/api/v1/workspace/import", {
      method: "POST",
      headers: { "Content-Type": "text/csv", Cookie: org.cookie },
      body: fixedFullCsv,
    });
    const commit3 = BulkImportSummarySchema.parse(await commit3Res.json());
    expect(commit3.createdFacilities).toBe(0);
    expect(commit3.skippedFacilities).toBe(3);
    expect(commit3.createdLanes).toBe(1);
    expect(commit3.updatedLanes).toBe(0);
    expect(commit3.skippedLanes).toBe(4);
    expect(commit3.rejectedRows).toBe(0);

    const netAfter3 = WorkspaceNetworkResponseSchema.parse(
      await (
        await app.request("/api/v1/workspace/network", {
          headers: { Cookie: org.cookie },
        })
      ).json(),
    );
    expect(netAfter3.lanes).toHaveLength(5);

    // 5. Real edit to 1 facility and 1 lane triggers in-place update without duplicating
    const editedCsv = buildSyntheticCsv({
      fixBadRow: true,
      overrideFirstFacilitySector: "Industrial Machinery",
      overrideFirstLaneVolume: 525,
    });
    const commit4Res = await app.request("/api/v1/workspace/import", {
      method: "POST",
      headers: { "Content-Type": "text/csv", Cookie: org.cookie },
      body: editedCsv,
    });
    const commit4 = BulkImportSummarySchema.parse(await commit4Res.json());
    expect(commit4.createdFacilities).toBe(0);
    expect(commit4.updatedFacilities).toBe(1);
    expect(commit4.skippedFacilities).toBe(2);
    expect(commit4.createdLanes).toBe(0);
    expect(commit4.updatedLanes).toBe(1);
    expect(commit4.skippedLanes).toBe(4);
    expect(commit4.rejectedRows).toBe(0);

    const netAfter4 = WorkspaceNetworkResponseSchema.parse(
      await (
        await app.request("/api/v1/workspace/network", {
          headers: { Cookie: org.cookie },
        })
      ).json(),
    );
    expect(netAfter4.lanes).toHaveLength(5);
    const updatedAluSea = netAfter4.lanes.find(
      (l) =>
        l.materialCategory === "Aluminum Housings" && l.transportMode === "SEA",
    );
    expect(updatedAluSea?.annualVolume).toBe(525);
    const updatedHq = netAfter4.facilities.find(
      (f) => f.name === "Tallinn Main Assembly",
    );
    expect(updatedHq?.sector).toBe("Industrial Machinery");
  });

  it("supports explicit non-UUID lane refKey for parallel identical lanes and rejects ambiguous unkeyed collisions", async () => {
    const app = createTestApp();
    const org = await registerOrg(app, {
      email: "refkey-lanes@estonia-mfg.ee",
      organizationName: "RefKey Lanes AS",
    });

    // Two lanes with identical endpoints, material, and mode, distinguished by explicit refKey
    const keyedCsv = [
      CSV_HEADER,
      "FACILITY,hq-ee,Tallinn HQ,HQ,EE,59.4370,24.7536,true,Electronics,,100,,,,,,,,,",
      "FACILITY,sup-fi,Helsinki Mill,FACTORY,FI,60.1699,24.9384,false,Metals,,90,,,,,,,,,",
      "LANE,lane-primary,,,,,,,,,,sup-fi,hq-ee,Steel Sheet,SEA,70,700,TONNES,700000,GREEN",
      "LANE,lane-backup,,,,,,,,,,sup-fi,hq-ee,Steel Sheet,SEA,30,300,TONNES,300000,GREEN",
    ].join("\n");

    const run1 = BulkImportSummarySchema.parse(
      await (
        await app.request("/api/v1/workspace/import", {
          method: "POST",
          headers: { "Content-Type": "text/csv", Cookie: org.cookie },
          body: keyedCsv,
        })
      ).json(),
    );
    expect(run1.createdFacilities).toBe(2);
    expect(run1.createdLanes).toBe(2);
    expect(run1.errors).toEqual([]);

    // Re-importing the exact same keyed CSV skips both lanes cleanly
    const run2 = BulkImportSummarySchema.parse(
      await (
        await app.request("/api/v1/workspace/import", {
          method: "POST",
          headers: { "Content-Type": "text/csv", Cookie: org.cookie },
          body: keyedCsv,
        })
      ).json(),
    );
    expect(run2.createdLanes).toBe(0);
    expect(run2.updatedLanes).toBe(0);
    expect(run2.skippedLanes).toBe(2);

    // Now an unkeyed CSV row targeting the ambiguous natural key (2 pre-existing lanes) is rejected safely
    const ambiguousCsv = [
      CSV_HEADER,
      "LANE,,,,,,,,,,,Helsinki Mill,Tallinn HQ,Steel Sheet,SEA,50,500,TONNES,500000,GREEN",
    ].join("\n");
    const run3 = BulkImportSummarySchema.parse(
      await (
        await app.request("/api/v1/workspace/import", {
          method: "POST",
          headers: { "Content-Type": "text/csv", Cookie: org.cookie },
          body: ambiguousCsv,
        })
      ).json(),
    );
    expect(run3.createdLanes).toBe(0);
    expect(run3.updatedLanes).toBe(0);
    expect(run3.rejectedRows).toBe(1);
    expect(run3.errors[0]?.message).toContain("Multiple existing lanes match");
  });
});

describe("Product-linked deliveries and owned-site import preflight", () => {
  const product = (name: string, sku: string) => ({ productId: randomUUID(), name, sku });
  const site = (name: string, isOwnFacility = true) => ({
    facilityId: randomUUID(), name, kind: isOwnFacility ? "FACTORY" : "CUSTOMER",
    countryCode: "EE", lat: 59.4, lng: 24.7, isOwnFacility,
  });

  async function fixture(app = createTestApp(), suffix = "") {
    const { cookie, orgId } = await registerOrg(app, {
      email: `import-products${suffix}@example.com`,
      organizationName: `Example Assembly${suffix}`,
    });
    const read = async (path: string) => {
      const response = await app.request(path, { headers: { Cookie: cookie } });
      expect(response.status).toBe(200);
      return response.json();
    };
    const request = (payload: unknown, dryRun = false) => app.request(
      `/api/v1/workspace/import?dryRun=${dryRun}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify(payload),
      },
    );
    return {
      orgId,
      request,
      async run(payload: unknown, dryRun = false) {
        const response = await request(payload, dryRun);
        expect(response.status).toBe(200);
        return BulkImportSummarySchema.parse(await response.json());
      },
      async network(productId?: string) {
        const query = productId ? `?productId=${encodeURIComponent(productId)}` : "";
        return WorkspaceNetworkResponseSchema.parse(await read(`/api/v1/workspace/network${query}`));
      },
      audit: () => read("/api/v1/auth/audit-log"),
      async exportCsv() {
        const response = await app.request("/api/v1/workspace/export?format=csv", {
          headers: { Cookie: cookie },
        });
        expect(response.status).toBe(200);
        return response.text();
      },
      async rawCsv(csv: string, dryRun = false) {
        return app.request(`/api/v1/workspace/import?dryRun=${dryRun}`, {
          method: "POST",
          headers: { "Content-Type": "text/csv", Cookie: cookie },
          body: csv,
        });
      },
      async rawXlsx(xlsx: Buffer, dryRun = false) {
        return app.request(`/api/v1/workspace/import?dryRun=${dryRun}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            Cookie: cookie,
          },
          body: new Uint8Array(xlsx),
        });
      },
    };
  }

  it("uses the same owned-site checks for preview and commit before any writes", async () => {
    const { request, run, network, audit, rawCsv } = await fixture();
    const proposedProduct = product("Control Unit", "CTRL-1");
    const buyer = site("Example Buyer", false);
    const badSite = { ...site("Incomplete Plant"), lat: null };
    const lanes = [{
      fromFacilityRef: "__OWN_PRIMARY__",
      toFacilityId: buyer.facilityId,
      materialCategory: "Finished Controls",
    }];
    const snapshot = await network();
    const auditBefore = await audit();
    const check = async (payload: unknown, reason: string) => {
      for (const dryRun of [true, false]) {
        const response = await request(payload, dryRun);
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ details: { ownedSite: reason } });
      }
    };
    await check({ products: [proposedProduct], facilities: [buyer], lanes }, "CONFIRM_HQ");
    await check({
      products: [proposedProduct], facilities: [buyer, badSite], lanes, allowDefaultOwnedSite: true,
    }, "INVALID_SITE");
    await check({
      products: [proposedProduct], facilities: [buyer], lanes,
      defaultOwnedSiteId: randomUUID(), allowDefaultOwnedSite: true,
    }, "INVALID_SITE");

    const supplierCsv = "supplier_name,country_code,material_category\nExample Mill,EE,Steel";
    expect((await rawCsv(supplierCsv)).status).toBe(400);
    const malformedCsv = [
      "recordType,refKey,name,kind,countryCode,lat,lng,isOwnFacility,fromFacility,toFacility,materialCategory",
      "FACILITY,plant,Incomplete Plant,HQ,EE,invalid,24.7,true,,,",
      "FACILITY,buyer,Example Buyer,CUSTOMER,EE,59.4,24.7,false,,,",
      "LANE,,,,,,,,__OWN_PRIMARY__,buyer,Controls",
    ].join("\n");
    await check({ csv: malformedCsv, allowDefaultOwnedSite: true }, "INVALID_SITE");
    const workbook = buildXlsxBuffer("Suppliers", [
      ["supplier_name", "country_code", "material_category"],
      ["Example Mill", "EE", "Steel"],
    ]);
    const xlsxBase64 = workbook.toString("base64");
    await check({ xlsxBase64 }, "CONFIRM_HQ");
    expect(await network()).toEqual(snapshot);
    expect(await audit()).toEqual(auditBefore);

    const approved = { xlsxBase64, allowDefaultOwnedSite: true };
    const preview = await run(approved, true);
    expect(preview).toMatchObject({
      createdOwnSites: 1, autoCreatedDefaultSiteName: "Example Assembly HQ",
      createdLanes: 1, rejectedRows: 0,
    });
    expect(await network()).toEqual(snapshot);
    expect(await audit()).toEqual(auditBefore);
    expect(await run(approved)).toEqual({ ...preview, dryRun: false });
    expect(await run(approved)).toMatchObject({ createdFacilities: 0, skippedLanes: 1 });
  });

  it("requires a current owned selection for multiple sites and rejects stale or non-owned choices", async () => {
    const { request, run, network } = await fixture();
    await run({ facilities: [site("East Plant"), site("West Plant"), site("External Depot", false)] });
    const before = await network();
    const west = before.facilities.find((facility) => facility.name === "West Plant")!;
    const external = before.facilities.find((facility) => facility.name === "External Depot")!;
    const csv = "buyer_name,country_code,owned_site,material_category\nExample Buyer,EE,,Controls";
    const attempts = [
      { csv },
      { csv, defaultOwnedSiteId: external.facilityId, allowDefaultOwnedSite: true },
      { csv: csv.replace("EE,,", "EE,External Depot,") },
      { csv: csv.replace("EE,,", "EE,Former Facility,") },
    ];
    for (const payload of attempts) {
      expect((await request(payload, true)).status).toBe(400);
      expect((await request(payload)).status).toBe(400);
    }
    expect(await network()).toEqual(before);

    const selected = { csv, defaultOwnedSiteId: west.facilityId };
    const preview = await run(selected, true);
    expect(preview).toMatchObject({ createdFacilities: 1, createdLanes: 1, rejectedRows: 0 });
    expect(await network()).toEqual(before);
    expect(await run(selected)).toEqual({ ...preview, dryRun: false });
    expect((await network()).lanes[0]?.fromFacilityId).toBe(west.facilityId);
  });

  it("restores JSON product references and keeps a corrected lane-only retry idempotent", async () => {
    const { run, network } = await fixture();
    const from = site("Dispatch Plant");
    const to = site("Example Buyer", false);
    const intendedProduct = product("Pump Controller", "PC-01");
    const lane = {
      laneId: randomUUID(), fromFacilityId: from.facilityId, toFacilityId: to.facilityId,
      direction: "DOWNSTREAM", materialCategory: "Controllers", productId: intendedProduct.productId,
    };
    const original = {
      products: [intendedProduct], facilities: [from, to],
      lanes: [{ ...lane, productId: randomUUID() }],
    };

    const preview = await run(original, true);
    expect(preview.errors).toMatchObject([{ row: 1, entity: "LANE", field: "productId" }]);
    expect(await network()).toMatchObject({ products: [], facilities: [], lanes: [] });
    expect(await run(original)).toMatchObject({ createdFacilities: 2, rejectedRows: 1 });

    const correction = { lanes: [{ ...lane, productRef: intendedProduct.sku }] };
    expect(await run(correction, true)).toMatchObject({ createdLanes: 1, rejectedRows: 0 });
    expect((await network()).lanes).toHaveLength(0);
    expect(await run(correction)).toMatchObject({ createdLanes: 1, rejectedRows: 0 });
    expect(await run(correction)).toMatchObject({ createdLanes: 0, skippedLanes: 1, rejectedRows: 0 });
    const restored = await network();
    expect(restored.lanes).toMatchObject([{ productId: restored.products[0]!.productId }]);
  });

  it("restores the product, BOM input, and both lane links into a fresh organization from CSV or XLSX", async () => {
    const app = createTestApp();
    const source = await fixture(app);
    const plant = site("Dispatch Plant");
    const supplier = { ...site("Example Mill", false), kind: "FACTORY" };
    const buyer = site("Example Buyer", false);
    const item = { ...product("Pump Controller", "PC-01"), description: "Finished, calibrated" };
    const inputData = {
      name: 'Steel sheet, 4" wide',
      category: "Metals",
      unit: "TONNES",
      baseUnit: "KG",
      unitFamily: "MASS",
      unitConversionFactors: { TONNES: 1000, KG: 1 },
      totalAnnualDemand: 10,
      materialCriticality: 0.9,
      cnCode: "7208",
      materialArchetype: "STEEL_PRIMARY_FLAT_BAR",
      unitMassKg: 4.5,
      productEmissionFactorTco2ePerUnit: 0.1,
      pcfVerified: false,
    };
    const input = { ...inputData, inputId: randomUUID(), productId: item.productId };
    expect(await source.run({
      products: [item],
      inputs: [input],
      facilities: [plant, supplier, buyer],
      lanes: [
        {
          laneId: randomUUID(), fromFacilityId: supplier.facilityId, toFacilityId: plant.facilityId,
          direction: "UPSTREAM", materialCategory: "Steel sheets", inputId: input.inputId,
        },
        {
          laneId: randomUUID(), fromFacilityId: plant.facilityId, toFacilityId: buyer.facilityId,
          direction: "DOWNSTREAM", materialCategory: "Controllers", productId: item.productId,
        },
      ],
    })).toMatchObject({ createdFacilities: 3, createdLanes: 2, rejectedRows: 0 });
    const original = await source.network();
    const csv = await source.exportCsv();
    const matrix = parseCsvRecords(csv);
    expect(matrix.slice(1).map((row) => row[0])).toEqual(["PRODUCT", "INPUT", "FACILITY", "FACILITY", "FACILITY", "LANE", "LANE"]);
    expect(matrix.every((row) => row.length === matrix[0]!.length)).toBe(true);
    const xlsx = buildXlsxBuffer("Network", matrix);
    const expected = { createdFacilities: 3, createdLanes: 2, rejectedRows: 0, errors: [] };

    for (const [mode, submit] of [
      ["raw-csv", (target: Awaited<ReturnType<typeof fixture>>, dryRun: boolean) => target.rawCsv(csv, dryRun)],
      ["wrapped-csv", (target: Awaited<ReturnType<typeof fixture>>, dryRun: boolean) => target.request({ csv }, dryRun)],
      ["raw-xlsx", (target: Awaited<ReturnType<typeof fixture>>, dryRun: boolean) => target.rawXlsx(xlsx, dryRun)],
      ["wrapped-xlsx", (target: Awaited<ReturnType<typeof fixture>>, dryRun: boolean) => target.request({ xlsxBase64: xlsx.toString("base64") }, dryRun)],
    ] as const) {
      const target = await fixture(app, `-${mode}`);
      const draft = await submit(target, true);
      expect(draft.status).toBe(200);
      const preview = BulkImportSummarySchema.parse(await draft.json());
      expect(preview).toMatchObject({ ...expected, dryRun: true });
      expect(await target.network()).toMatchObject({ products: [], inputs: [], facilities: [], lanes: [] });
      const committed = await submit(target, false);
      expect(committed.status).toBe(200);
      expect(BulkImportSummarySchema.parse(await committed.json())).toEqual({ ...preview, dryRun: false });
      const restored = await target.network();
      expect(restored.products).toMatchObject([{
        ownerOrgId: target.orgId, sku: item.sku, name: item.name, description: item.description,
      }]);
      const restoredProductId = restored.products[0]!.productId;
      const restoredInputId = restored.inputs[0]!.inputId;
      expect(restoredProductId).not.toBe(original.products[0]!.productId);
      expect(restoredInputId).not.toBe(original.inputs[0]!.inputId);
      expect(restored.inputs).toMatchObject([{
        ...inputData, productId: restoredProductId, ownerOrgId: target.orgId,
      }]);
      const facilityId = (name: string) => restored.facilities.find((facility) => facility.name === name)?.facilityId;
      expect(restored.lanes).toEqual(expect.arrayContaining([
        expect.objectContaining({
          direction: "UPSTREAM", fromFacilityId: facilityId(supplier.name), toFacilityId: facilityId(plant.name),
          inputId: restoredInputId,
        }),
        expect.objectContaining({
          direction: "DOWNSTREAM", fromFacilityId: facilityId(plant.name), toFacilityId: facilityId(buyer.name),
          productId: restoredProductId,
        }),
      ]));
      const scoped = await target.network(restoredProductId);
      expect(scoped.inputs.map((input) => input.inputId)).toEqual([restoredInputId]);
      expect(scoped.lanes.map((lane) => lane.laneId).sort()).toEqual(restored.lanes.map((lane) => lane.laneId).sort());
      const retry = await submit(target, false);
      expect(BulkImportSummarySchema.parse(await retry.json())).toMatchObject({
        createdFacilities: 0, createdLanes: 0, skippedFacilities: 3, skippedLanes: 2, rejectedRows: 0,
      });
      expect(await target.network()).toEqual(restored);
    }
    expect(await source.network()).toEqual(original);
  });

  it.each(["CSV", "XLSX"] as const)("uses refKey and laneId to distinguish overlapping buyer deliveries in %s", async (format) => {
    const { run, network } = await fixture();
    await run({ facilities: [site("Dispatch Plant")], products: [product("Pump Controller", "PC-01")] });
    const header = [
      "buyer_name", "country_code", "owned_site", "product_sku",
      "material_category", "annual_volume", "ref_key", "lane_id",
    ];
    const delivery = (volume: string, refKey = "", laneId = "") => [
      "Example Buyer", "EE", "Dispatch Plant", "PC-01", "Controllers", volume, refKey, laneId,
    ];
    const payload = (...rows: string[][]) => {
      const matrix = [header, ...rows];
      return format === "CSV"
        ? { csv: matrix.map((row) => row.join(",")).join("\n") }
        : { xlsxBase64: buildXlsxBuffer("Buyers", matrix).toString("base64") };
    };

    const deliveries = payload(delivery("30", "delivery-a"), delivery("60", "delivery-b"));
    const preview = await run(deliveries, true);
    expect(preview).toMatchObject({ createdFacilities: 1, createdLanes: 2, rejectedRows: 0 });
    expect((await network()).lanes).toEqual([]);
    expect(await run(deliveries)).toEqual({ ...preview, dryRun: false });
    expect(await run(deliveries)).toMatchObject({ createdLanes: 0, skippedLanes: 2, rejectedRows: 0 });
    const lanes = (await network()).lanes;
    expect(lanes).toHaveLength(2);
    expect(new Set(lanes.map((lane) => lane.toFacilityId)).size).toBe(1);
    expect(new Set(lanes.map((lane) => lane.productId)).size).toBe(1);
    expect(lanes[0]!.productId).not.toBeNull();

    const updateId = lanes.find((lane) => lane.annualVolume === 30)!.laneId;
    const keyedUpdate = payload(delivery("35", "", updateId));
    expect(await run(keyedUpdate, true)).toMatchObject({ updatedLanes: 1, createdLanes: 0, rejectedRows: 0 });
    expect((await network()).lanes).toEqual(lanes);
    expect(await run(keyedUpdate)).toMatchObject({ updatedLanes: 1, createdLanes: 0, rejectedRows: 0 });
    expect(await run(keyedUpdate)).toMatchObject({ updatedLanes: 0, skippedLanes: 1, rejectedRows: 0 });
    expect((await network()).lanes.map((lane) => lane.annualVolume).sort()).toEqual([35, 60]);
  });

  it("rejects ambiguous CSV labels, keeps parallel products distinct, and updates legacy lanes only by key", async () => {
    const { run, network } = await fixture();
    await run({
      products: [product("Controller", "CTRL-A"), product("Controller", "CTRL-B")],
      facilities: [site("Dispatch Plant"), site("Example Buyer", false)],
    });
    const before = await network();
    const a = before.products.find((item) => item.sku === "CTRL-A")!;
    const b = before.products.find((item) => item.sku === "CTRL-B")!;
    const from = before.facilities.find((item) => item.isOwnFacility)!;
    const to = before.facilities.find((item) => !item.isOwnFacility)!;
    const header = "recordType,laneId,fromFacilityId,toFacilityId,materialCategory,productRef";
    const row = (ref: string, material = "Controllers", laneId = "") =>
      `LANE,${laneId},${from.facilityId},${to.facilityId},${material},${ref}`;
    const csv = (...rows: string[]) => ({ csv: [header, ...rows].join("\n") });

    const draft = csv(row("CTRL-A"), row("Controller"));
    const preview = await run(draft, true);
    expect(preview).toMatchObject({ createdLanes: 1, rejectedRows: 1 });
    expect(preview.errors[0]?.message).toContain("ambiguous");
    expect(await network()).toEqual(before);
    const imported = await run(draft);
    const correction = buildImportErrorsCsv(imported.errors, draft.csv).replace(/,Controller$/m, ",CTRL-B");
    expect(await run({ csv: correction })).toMatchObject({ createdLanes: 1, rejectedRows: 0 });
    expect(await run({ csv: correction })).toMatchObject({ createdLanes: 0, skippedLanes: 1 });
    expect((await network()).lanes.map((lane) => lane.productId).sort()).toEqual([a.productId, b.productId].sort());

    expect(await run(csv(row("", "Legacy Controls")))).toMatchObject({ createdLanes: 1 });
    const legacy = (await network()).lanes.find((lane) => lane.materialCategory === "Legacy Controls")!;
    expect(await run(csv(row("CTRL-A", "Legacy Controls")), true)).toMatchObject({
      createdLanes: 0, rejectedRows: 1,
      errors: [{ field: "refKey", message: expect.stringContaining("unlinked lane") }],
    });
    const keyed = csv(row("CTRL-A", "Legacy Controls", legacy.laneId));
    expect(await run(keyed, true)).toMatchObject({ updatedLanes: 1 });
    expect((await network()).lanes.find((lane) => lane.laneId === legacy.laneId)?.productId).toBeNull();
    expect(await run(keyed)).toMatchObject({ updatedLanes: 1, createdLanes: 0, rejectedRows: 0 });
    expect(await run(keyed)).toMatchObject({ updatedLanes: 0, skippedLanes: 1 });
    expect(await run(csv(row("", "Legacy Controls", legacy.laneId)))).toMatchObject({
      updatedLanes: 0, skippedLanes: 1,
    });
    expect(await run(csv(row("", "Legacy Controls")))).toMatchObject({
      createdLanes: 0, rejectedRows: 1,
    });
    expect((await network()).lanes.find((lane) => lane.laneId === legacy.laneId)?.productId).toBe(a.productId);
  });

  it.each(["SUPPLIER", "BUYER"] as const)(
    "rejects unmapped/unsupported countries in %s CSV imports without Tallinn fallback and supports corrected-row retry without duplicate routes",
    async (mode) => {
      const { run, network } = await fixture();
      await run({ facilities: [site("Dispatch Plant")] });
      const before = await network();
      expect(before.facilities).toHaveLength(1);

      const isSupplier = mode === "SUPPLIER";
      const header = isSupplier
        ? "supplier_name,country_code,owned_site,material_category,annual_volume,lat,lng"
        : "buyer_name,country_code,owned_site,material_category,annual_volume,lat,lng";

      const csv = (...rows: string[]) => ({ csv: [header, ...rows].join("\n") });

      const initialDraft = csv(
        `Nordic Partner,FI,Dispatch Plant,Components,100,,`,
        `Unknown Country Partner,ZZ,Dispatch Plant,Components,50,,`,
        `Malformed Country Partner,ZZZ,Dispatch Plant,Components,50,,`,
        `Missing Country Partner,,Dispatch Plant,Components,50,,`,
        `Spanish Partner No Coords,ES,Dispatch Plant,Components,75,,`,
        `Spanish Partner Partial Coords,ES,Dispatch Plant,Components,75,40.4168,`,
        `Aland Partner,AX,Dispatch Plant,Components,75,,`,
        `Malformed Latitude,FI,Dispatch Plant,Components,75,west,25`,
        `Out of Range Longitude,FI,Dispatch Plant,Components,75,60,181`,
      );

      // 1. Preview (dryRun: true)
      const preview = await run(initialDraft, true);
      expect(preview).toMatchObject({
        dryRun: true,
        createdFacilities: 1,
        createdLanes: 1,
        rejectedRows: 8,
      });
      expect(preview.errors).toEqual([
        expect.objectContaining({ row: 3, entity: "FACILITY", field: "country_code" }),
        expect.objectContaining({ row: 4, entity: "FACILITY", field: "country_code" }),
        expect.objectContaining({ row: 5, entity: "FACILITY", field: "country_code" }),
        expect.objectContaining({
          row: 6,
          entity: "FACILITY",
          field: "lat",
          message: expect.stringContaining("ES"),
        }),
        expect.objectContaining({
          row: 7,
          entity: "FACILITY",
          field: "lng",
          message: expect.stringContaining("Both lat and lng"),
        }),
        expect.objectContaining({
          row: 8,
          entity: "FACILITY",
          field: "lat",
          message: expect.stringContaining("No default country centroid"),
        }),
        expect.objectContaining({ row: 9, entity: "FACILITY", field: "lat" }),
        expect.objectContaining({ row: 10, entity: "FACILITY", field: "lng" }),
      ]);
      expect(await network()).toEqual(before);

      // 2. Commit (dryRun: false)
      const committed = await run(initialDraft, false);
      expect(committed).toEqual({ ...preview, dryRun: false });

      const afterFirstCommit = await network();
      const partnersAfterFirst = afterFirstCommit.facilities.filter((f) => !f.isOwnFacility);
      expect(partnersAfterFirst).toHaveLength(1);
      expect(partnersAfterFirst[0]).toMatchObject({
        name: "Nordic Partner",
        countryCode: "FI",
        locationPrecision: "HQ_ESTIMATED",
      });
      expect(afterFirstCommit.lanes).toHaveLength(1);

      // 3. Corrected-row retry (re-submitting full CSV with fixed rows) must not duplicate existing route
      const correctedDraft = csv(
        `Nordic Partner,FI,Dispatch Plant,Components,100,,`,
        `German Partner,DE,Dispatch Plant,Components,50,,`,
        `Spanish Partner With Coords,ES,Dispatch Plant,Components,75,40.4168,-3.7038`,
        `Aland Partner,ax,Dispatch Plant,Components,75,60.0973,19.9348`,
      );

      const retryPreview = await run(correctedDraft, true);
      expect(retryPreview).toMatchObject({
        dryRun: true,
        createdFacilities: 3,
        skippedFacilities: 1,
        createdLanes: 3,
        skippedLanes: 1,
        rejectedRows: 0,
        errors: [],
      });

      const retryCommit = await run(correctedDraft, false);
      expect(retryCommit).toEqual({ ...retryPreview, dryRun: false });

      const finalNetwork = await network();
      const finalPartners = finalNetwork.facilities.filter((f) => !f.isOwnFacility);
      expect(finalPartners).toHaveLength(4);
      expect(finalNetwork.lanes).toHaveLength(4);

      const spanishPartner = finalPartners.find((f) => f.name === "Spanish Partner With Coords");
      expect(spanishPartner).toMatchObject({
        countryCode: "ES",
        lat: 40.4168,
        lng: -3.7038,
        locationPrecision: "SITE_VERIFIED",
      });
      expect(finalPartners.find((f) => f.name === "Aland Partner")).toMatchObject({
        countryCode: "AX",
        lat: 60.0973,
        lng: 19.9348,
        locationPrecision: "SITE_VERIFIED",
      });
      expect(finalPartners.some((f) => f.lat === 59.437 && f.lng === 24.7536)).toBe(false);

      const locationRetry = await run(csv(
        `Nordic Partner,FI,Dispatch Plant,Components,100,61.5,23.75`,
        `Nordic Partner,FI,Dispatch Plant,Components,100,,`,
      ));
      expect(locationRetry).toMatchObject({
        updatedFacilities: 1,
        skippedFacilities: 1,
        createdLanes: 0,
        rejectedRows: 0,
      });
      const afterLocationRetry = await network();
      expect(afterLocationRetry.facilities.find((f) => f.name === "Nordic Partner")).toMatchObject({
        facilityId: partnersAfterFirst[0]!.facilityId,
        lat: 61.5,
        lng: 23.75,
        locationPrecision: "SITE_VERIFIED",
      });
      expect(afterLocationRetry.lanes).toHaveLength(4);
    },
  );
});
