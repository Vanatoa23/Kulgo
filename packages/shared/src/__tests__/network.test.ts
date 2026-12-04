import { describe, expect, it } from "vitest";
import {
  AcceptInviteInputSchema,
  AuthMeResponseSchema,
  CreateFacilityInputSchema,
  CreateProductInputSchema,
  CreateSupplyInputInputSchema,
  CreateSupplyLaneInputSchema,
  FacilitySchema,
  InvitationSchema,
  OrganizationSchema,
  ProductSchema,
  SupplyInputSchema,
  SupplyLaneSchema,
  UpdateFacilityInputSchema,
  UpdateProductInputSchema,
  UpdateSupplyInputInputSchema,
  UpdateSupplyLaneInputSchema,
  UserSchema,
  WorkspaceNetworkResponseSchema,
  computeDownstreamBuyerExposure,
} from "../index.js";

describe("M1 CRUD & refinement input schemas", () => {
  it("validates CreateProductInputSchema and partial UpdateProductInputSchema", () => {
    const created = CreateProductInputSchema.parse({
      name: "  Product X  ",
      sku: "PX-001",
    });
    expect(created).toEqual({ name: "Product X", sku: "PX-001" });

    const updated = UpdateProductInputSchema.parse({ description: "Updated" });
    expect(updated).toEqual({ description: "Updated" });
    expect(updated.name).toBeUndefined();

    expect(CreateProductInputSchema.safeParse({ name: "   " }).success).toBe(
      false,
    );
  });

  it("applies CreateSupplyInputInputSchema defaults without overwriting on Update", () => {
    const created = CreateSupplyInputInputSchema.parse({
      name: "Material A",
      category: "Electronics",
    });
    expect(created.unit).toBe("TONNES");

    const updated = UpdateSupplyInputInputSchema.parse({ name: "Material A+" });
    expect(updated).toEqual({ name: "Material A+" });
    expect(updated.unit).toBeUndefined();
  });

  it("normalizes countryCode to uppercase, validates bounds, and preserves partial updates on Facility", () => {
    const created = CreateFacilityInputSchema.parse({
      name: "Tallinn HQ",
      countryCode: "ee",
      lat: 59.437,
      lng: 24.7536,
    });
    expect(created.countryCode).toBe("EE");
    expect(created.kind).toBe("FACTORY");
    expect(created.locationPrecision).toBe("HQ_ESTIMATED");
    expect(created.isOwnFacility).toBe(false);

    // Partial update for HQ-to-site refinement must NOT overwrite unspecified defaults
    const refined = UpdateFacilityInputSchema.parse({
      locationPrecision: "SITE_VERIFIED",
      lat: 59.438,
      lng: 24.754,
    });
    expect(refined).toEqual({
      locationPrecision: "SITE_VERIFIED",
      lat: 59.438,
      lng: 24.754,
    });
    expect(refined.kind).toBeUndefined();
    expect(refined.isOwnFacility).toBeUndefined();

    // Invalid country codes & coordinates rejected
    expect(
      CreateFacilityInputSchema.safeParse({
        name: "Bad Country",
        countryCode: "12",
        lat: 59,
        lng: 24,
      }).success,
    ).toBe(false);
    expect(
      CreateFacilityInputSchema.safeParse({
        name: "Bad Lat",
        countryCode: "EE",
        lat: 91,
        lng: 24,
      }).success,
    ).toBe(false);
    expect(
      CreateFacilityInputSchema.safeParse({
        name: "Bad Lng",
        countryCode: "EE",
        lat: 59,
        lng: -181,
      }).success,
    ).toBe(false);
  });

  it("validates SupplyLane volumeSharePct, contractEndDate, defaults, and partial updates", () => {
    const fromFacilityId = "11111111-1111-4111-8111-111111111111";
    const toFacilityId = "22222222-2222-4222-8222-222222222222";

    const created = CreateSupplyLaneInputSchema.parse({
      fromFacilityId,
      toFacilityId,
      materialCategory: "Electronics",
      contractEndDate: "2027-06-30",
    });
    expect(created.transportMode).toBe("ROAD");
    expect(created.volumeSharePct).toBe(100);
    expect(created.volumeUnit).toBe("TONNES");
    expect(created.riskStatus).toBe("GREEN");
    expect(created.contractEndDate).toBe("2027-06-30");

    const updated = UpdateSupplyLaneInputSchema.parse({
      riskStatus: "RED",
      riskReason: "Latvian sanctions risk",
    });
    expect(updated).toEqual({
      riskStatus: "RED",
      riskReason: "Latvian sanctions risk",
    });
    expect(updated.transportMode).toBeUndefined();
    expect(updated.volumeSharePct).toBeUndefined();

    // Invalid volumeSharePct & contractEndDate rejected
    expect(
      CreateSupplyLaneInputSchema.safeParse({
        fromFacilityId,
        toFacilityId,
        materialCategory: "Metals",
        volumeSharePct: 105,
      }).success,
    ).toBe(false);
    expect(
      CreateSupplyLaneInputSchema.safeParse({
        fromFacilityId,
        toFacilityId,
        materialCategory: "Metals",
        contractEndDate: "30-06-2027",
      }).success,
    ).toBe(false);
  });
});

describe("Strict entity/response schemas & invite input defaults", () => {
  const orgId = "11111111-1111-4111-8111-111111111111";
  const userId = "22222222-2222-4222-8222-222222222222";
  const productId = "33333333-3333-4333-8333-333333333333";
  const inputId = "44444444-4444-4444-8444-444444444444";
  const facilityId1 = "55555555-5555-4555-8555-555555555555";
  const facilityId2 = "66666666-6666-4666-8666-666666666666";
  const laneId = "77777777-7777-4777-8777-777777777777";
  const inviteId = "88888888-8888-4888-8888-888888888888";
  const timestamp = "2026-11-21T09:00:00.000Z";

  const validProduct = {
    productId,
    ownerOrgId: orgId,
    name: "Turbine Assembly",
  };
  const validSupplyInput = {
    inputId,
    ownerOrgId: orgId,
    name: "Precision Bearings",
    category: "Mechanical",
  };
  const validFacility = {
    facilityId: facilityId1,
    ownerOrgId: orgId,
    name: "Tallinn Plant",
    kind: "FACTORY" as const,
    countryCode: "EE",
    lat: 59.437,
    lng: 24.7536,
  };
  const validLane = {
    laneId,
    ownerOrgId: orgId,
    fromFacilityId: facilityId1,
    toFacilityId: facilityId2,
    materialCategory: "Mechanical",
    transportMode: "ROAD" as const,
    volumeSharePct: 100,
  };
  const validOrganization = {
    orgId,
    name: "Baltic Mfg",
    slug: "baltic-mfg",
    countryCode: "EE",
    sector: "Manufacturing",
    createdAt: timestamp,
  };
  const validUser = {
    userId,
    orgId,
    email: "owner@example.com",
    role: "OWNER" as const,
    createdAt: timestamp,
  };
  const validInvitation = {
    inviteId,
    fromOrgId: orgId,
    targetFacilityId: facilityId1,
    inviteeEmail: "supplier@example.com",
    status: "PENDING" as const,
    expiresAt: timestamp,
    createdAt: timestamp,
  };

  it("rejects extra/sensitive fields via .strict() on network schemas", () => {
    expect(() =>
      ProductSchema.parse({ ...validProduct, secretNote: "internal" }),
    ).toThrow();

    expect(() =>
      SupplyInputSchema.parse({ ...validSupplyInput, costPriceEur: 42 }),
    ).toThrow();

    expect(() =>
      FacilitySchema.parse({ ...validFacility, partnerOrgId: orgId }),
    ).toThrow();

    expect(() =>
      SupplyLaneSchema.parse({ ...validLane, hiddenTier2OrgId: orgId }),
    ).toThrow();

    expect(() =>
      WorkspaceNetworkResponseSchema.parse({
        products: [validProduct],
        inputs: [validSupplyInput],
        facilities: [validFacility],
        lanes: [validLane],
        internalMeta: true,
      }),
    ).toThrow();
  });

  it("rejects extra/sensitive fields via .strict() on auth and invite schemas", () => {
    expect(() =>
      OrganizationSchema.parse({ ...validOrganization, internalNotes: "x" }),
    ).toThrow();

    expect(() =>
      UserSchema.parse({ ...validUser, passwordHash: "scrypt:abc" }),
    ).toThrow();

    expect(() =>
      AuthMeResponseSchema.parse({
        user: validUser,
        organization: validOrganization,
        sessionToken: "raw-token",
      }),
    ).toThrow();

    expect(() =>
      InvitationSchema.parse({ ...validInvitation, tokenHash: "sha256-hex" }),
    ).toThrow();
  });

  it("parses empty AcceptInviteInputSchema without defaulting openToNewBuyers or capabilities", () => {
    const parsed = AcceptInviteInputSchema.parse({});
    expect(parsed.openToNewBuyers).toBeUndefined();
    expect(parsed.capabilities).toBeUndefined();
    expect(parsed.refinedSite).toBeUndefined();
  });
});

describe("Issue #105: computeDownstreamBuyerExposure", () => {
  const orgId = "11111111-1111-4111-8111-111111111111";
  const prodAId = "22222222-2222-4222-8222-222222222221";
  const prodBId = "22222222-2222-4222-8222-222222222222";
  const inputAId = "33333333-3333-4333-8333-333333333331";
  const inputBId = "33333333-3333-4333-8333-333333333332";
  const ownId = "44444444-4444-4444-8444-444444444440";
  const supAId = "44444444-4444-4444-8444-444444444441";
  const supBId = "44444444-4444-4444-8444-444444444442";
  const buyer1Id = "44444444-4444-4444-8444-444444444443";
  const buyer2Id = "44444444-4444-4444-8444-444444444444";
  const unrelatedBuyerId = "44444444-4444-4444-8444-444444444445";
  const laneUpAId = "55555555-5555-4555-8555-555555555551";
  const laneUpBId = "55555555-5555-4555-8555-555555555552";
  const laneOut1Id = "55555555-5555-4555-8555-555555555553";
  const laneOut2Id = "55555555-5555-4555-8555-555555555554";
  const laneOutUnrelatedId = "55555555-5555-4555-8555-555555555555";

  const products = [
    ProductSchema.parse({ productId: prodAId, ownerOrgId: orgId, name: "Product Alpha", sku: "SKU-A" }),
    ProductSchema.parse({ productId: prodBId, ownerOrgId: orgId, name: "Product Beta", sku: "SKU-B" }),
  ];

  const inputs = [
    SupplyInputSchema.parse({
      inputId: inputAId,
      ownerOrgId: orgId,
      productId: prodAId,
      name: "Alloy Frame",
      category: "Metals",
    }),
    SupplyInputSchema.parse({
      inputId: inputBId,
      ownerOrgId: orgId,
      productId: prodBId,
      name: "Polymer Shell",
      category: "Polymers",
    }),
  ];

  const facilities = [
    FacilitySchema.parse({
      facilityId: ownId,
      ownerOrgId: orgId,
      name: "Tallinn Assembly",
      kind: "FACTORY",
      countryCode: "EE",
      lat: 59.437,
      lng: 24.7536,
      isOwnFacility: true,
      relationshipRole: "OWN",
    }),
    FacilitySchema.parse({
      facilityId: supAId,
      ownerOrgId: orgId,
      name: "Riga Metals",
      kind: "FACTORY",
      countryCode: "LV",
      lat: 56.9496,
      lng: 24.1052,
      isOwnFacility: false,
      relationshipRole: "SUPPLIER",
    }),
    FacilitySchema.parse({
      facilityId: supBId,
      ownerOrgId: orgId,
      name: "Gdansk Polymers",
      kind: "FACTORY",
      countryCode: "PL",
      lat: 54.352,
      lng: 18.6466,
      isOwnFacility: false,
      relationshipRole: "SUPPLIER",
    }),
    FacilitySchema.parse({
      facilityId: buyer1Id,
      ownerOrgId: orgId,
      name: "Helsinki OEM",
      kind: "WAREHOUSE",
      countryCode: "FI",
      lat: 60.1699,
      lng: 24.9384,
      isOwnFacility: false,
      relationshipRole: "CLIENT",
    }),
    FacilitySchema.parse({
      facilityId: buyer2Id,
      ownerOrgId: orgId,
      name: "Munich Robotics",
      kind: "WAREHOUSE",
      countryCode: "DE",
      lat: 48.1351,
      lng: 11.582,
      isOwnFacility: false,
      relationshipRole: "CLIENT",
    }),
    FacilitySchema.parse({
      facilityId: unrelatedBuyerId,
      ownerOrgId: orgId,
      name: "Stockholm Retail",
      kind: "WAREHOUSE",
      countryCode: "SE",
      lat: 59.3293,
      lng: 18.0686,
      isOwnFacility: false,
      relationshipRole: "CLIENT",
    }),
  ];

  const baseLanes = [
    SupplyLaneSchema.parse({
      laneId: laneUpAId,
      ownerOrgId: orgId,
      fromFacilityId: supAId,
      toFacilityId: ownId,
      direction: "UPSTREAM",
      inputId: inputAId,
      materialCategory: "Metals",
      transportMode: "ROAD",
      volumeSharePct: 100,
      riskStatus: "RED",
    }),
    SupplyLaneSchema.parse({
      laneId: laneUpBId,
      ownerOrgId: orgId,
      fromFacilityId: supBId,
      toFacilityId: ownId,
      direction: "UPSTREAM",
      inputId: inputBId,
      materialCategory: "Polymers",
      transportMode: "SEA",
      volumeSharePct: 100,
      riskStatus: "GREEN",
    }),
    SupplyLaneSchema.parse({
      laneId: laneOut1Id,
      ownerOrgId: orgId,
      fromFacilityId: ownId,
      toFacilityId: buyer1Id,
      direction: "DOWNSTREAM",
      productId: prodAId,
      materialCategory: "Product Alpha",
      transportMode: "SEA",
      volumeSharePct: 60,
      riskStatus: "GREEN",
    }),
    SupplyLaneSchema.parse({
      laneId: laneOut2Id,
      ownerOrgId: orgId,
      fromFacilityId: ownId,
      toFacilityId: buyer2Id,
      direction: "DOWNSTREAM",
      productId: prodAId,
      materialCategory: "Product Alpha",
      transportMode: "ROAD",
      volumeSharePct: 40,
      riskStatus: "GREEN",
    }),
    SupplyLaneSchema.parse({
      laneId: laneOutUnrelatedId,
      ownerOrgId: orgId,
      fromFacilityId: ownId,
      toFacilityId: unrelatedBuyerId,
      direction: "DOWNSTREAM",
      productId: prodBId,
      materialCategory: "Product Beta",
      transportMode: "SEA",
      volumeSharePct: 100,
      riskStatus: "GREEN",
    }),
  ];

  it("traces a disrupted upstream lane to exactly the two linked buyers and excludes the unrelated buyer", () => {
    const result = computeDownstreamBuyerExposure({
      products,
      inputs,
      facilities,
      lanes: baseLanes,
      disruptedLaneIds: new Set([laneUpAId]),
    });

    expect(result.status).toBe("EXPOSED");
    expect(result.exposedProducts).toHaveLength(1);
    expect(result.exposedProducts[0]?.productId).toBe(prodAId);
    expect(result.exposedBuyers.map((b) => b.buyerName).sort()).toEqual([
      "Helsinki OEM",
      "Munich Robotics",
    ]);
    expect(result.exposedBuyers.some((b) => b.buyerFacilityId === unrelatedBuyerId)).toBe(false);
    expect(result.linkedDownstreamLanes).toBe(3);
    expect(result.unlinkedDownstreamLanes).toBe(0);
    expect(result.assumptionNote).toContain("explicitly linked");
  });

  const secondSite = FacilitySchema.parse({
    ...facilities[0],
    facilityId: "44444444-4444-4444-8444-444444444446",
    name: "Tartu Assembly",
  });

  it("exposes only the buyer shipping the same SKU from the disrupted inbound lane's destination", () => {
    const lanes = baseLanes.map((lane) => lane.laneId === laneOut2Id
      ? { ...lane, fromFacilityId: secondSite.facilityId }
      : lane);
    const result = computeDownstreamBuyerExposure({
      products, inputs, facilities: [...facilities, secondSite], lanes, productId: prodAId,
      disruptedLaneIds: new Set([laneUpAId]),
    });

    expect(result.status).toBe("EXPOSED");
    expect(result.linkedDownstreamLanes).toBe(2);
    expect(result.exposedProducts[0]?.linkedOutboundLaneCount).toBe(1);
    expect(result.exposedBuyers.map(({ laneId, fromSiteName }) => ({ laneId, fromSiteName })))
      .toEqual([{ laneId: laneOut1Id, fromSiteName: "Tallinn Assembly" }]);
  });

  it("reports missing buyer links at the affected site even when another site ships the same SKU", () => {
    const lanes = baseLanes.map((lane) => lane.laneId === laneUpAId
      ? { ...lane, toFacilityId: secondSite.facilityId }
      : lane);
    const result = computeDownstreamBuyerExposure({
      products, inputs, facilities: [...facilities, secondSite], lanes, productId: prodAId,
      disruptedLaneIds: new Set([laneUpAId]),
    });

    expect(result).toMatchObject({
      status: "NO_LINKED_BUYER_DATA",
      linkedDownstreamLanes: 2,
      exposedProducts: [{ productId: prodAId, linkedOutboundLaneCount: 0 }],
      exposedBuyers: [],
    });
    expect(result.assumptionNote).toContain("Product Alpha at Tartu Assembly");
  });

  it("reports confirmed buyers and identifies affected sites still missing buyer links", () => {
    const secondInbound = SupplyLaneSchema.parse({
      ...baseLanes[0],
      laneId: "55555555-5555-4555-8555-555555555556",
      toFacilityId: secondSite.facilityId,
    });
    const result = computeDownstreamBuyerExposure({
      products, inputs, facilities: [...facilities, secondSite], lanes: [...baseLanes, secondInbound],
      disruptedFacilityIds: new Set([supAId]),
    });

    expect(result.status).toBe("EXPOSED");
    expect(result.exposedBuyers.map((buyer) => buyer.laneId)).toEqual([laneOut1Id, laneOut2Id]);
    expect(result.assumptionNote).toContain("Add buyer links for Product Alpha at Tartu Assembly");
  });

  it("returns NO_LINKED_BUYER_DATA when an exposed product has no outbound lanes linked to it", () => {
    const unlinkedLanes = baseLanes.map((l) =>
      l.direction === "DOWNSTREAM" ? { ...l, productId: null } : l,
    );
    const result = computeDownstreamBuyerExposure({
      products,
      inputs,
      facilities,
      lanes: unlinkedLanes,
      disruptedLaneIds: new Set([laneUpAId]),
    });

    expect(result.status).toBe("NO_LINKED_BUYER_DATA");
    expect(result.exposedProducts).toHaveLength(1);
    expect(result.exposedBuyers).toHaveLength(0);
    expect(result.totalDownstreamLanes).toBe(3);
    expect(result.unlinkedDownstreamLanes).toBe(3);
  });

  it("returns NO_BUYERS_EXPOSED when no upstream lanes are disrupted", () => {
    const healthyLanes = baseLanes.map((l) => ({ ...l, riskStatus: "GREEN" as const }));
    const result = computeDownstreamBuyerExposure({
      products,
      inputs,
      facilities,
      lanes: healthyLanes,
      useActiveRiskLanes: true,
    });

    expect(result.status).toBe("NO_BUYERS_EXPOSED");
    expect(result.exposedProducts).toHaveLength(0);
    expect(result.exposedBuyers).toHaveLength(0);
  });

  it("counts only explicit buyer links in the selected product and excludes unrelated risk", () => {
    const lanes = baseLanes.map((lane) => lane.laneId === laneUpBId
      ? { ...lane, riskStatus: "RED" as const }
      : { ...lane, riskStatus: "GREEN" as const });
    const result = computeDownstreamBuyerExposure({
      products, inputs, facilities, lanes, productId: prodAId, useActiveRiskLanes: true,
    });
    expect(result).toMatchObject({
      status: "NO_BUYERS_EXPOSED", linkedDownstreamLanes: 2, unlinkedDownstreamLanes: 0,
      exposedProducts: [], exposedBuyers: [],
    });
  });

  it("reports missing BOM independently of product-to-buyer links", () => {
    const lanes = baseLanes.map((lane) => lane.laneId === laneUpAId
      ? { ...lane, inputId: null }
      : lane.laneId === laneOut1Id
        ? { ...lane, inputId: inputAId, productId: null }
        : lane);
    const result = computeDownstreamBuyerExposure({
      products, inputs, facilities, lanes, productId: prodAId,
      disruptedLaneIds: new Set([laneUpAId]),
    });
    expect(result).toMatchObject({
      status: "NO_LINKED_BOM_DATA", linkedDownstreamLanes: 1, unlinkedDownstreamLanes: 1,
      exposedProducts: [], exposedBuyers: [], missingBomLaneIds: [laneUpAId],
    });
  });
});
