import {
  AnalyticsSummarySchema,
  BulkImportSummarySchema,
  WorkspaceNetworkResponseSchema,
} from "@kulgo/shared";
import { describe, expect, it } from "vitest";
import { createTestApp } from "../src/app.js";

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
    `LANE,,,,,,,,,,,sup-fi,hq-ee,Aluminum Housings,SEA,60,${options?.overrideFirstLaneVolume ?? 450},TONNES,620000,GREEN`,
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
