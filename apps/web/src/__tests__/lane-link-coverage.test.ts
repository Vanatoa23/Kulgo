import { describe, expect, it } from "vitest";
import type { Facility, Product, SupplyInput, SupplyLane } from "@kulgo/shared";
import { summarizeLaneLinkCoverage } from "../lib/workspace-utils.js";

const fac = (id: string, role: "OWN" | "SUPPLIER" | "CLIENT") =>
  ({ facilityId: id, relationshipRole: role, isOwnFacility: role === "OWN" }) as unknown as Facility;
const lane = (id: string, from: string, to: string, extra: object = {}) =>
  ({ laneId: id, fromFacilityId: from, toFacilityId: to, inputId: null, productId: null, ...extra }) as unknown as SupplyLane;

describe("summarizeLaneLinkCoverage", () => {
  const facilities = [fac("own", "OWN"), fac("s1", "SUPPLIER"), fac("s2", "SUPPLIER"), fac("b1", "CLIENT"), fac("b2", "CLIENT")];
  const products = [{ productId: "p1" }] as unknown as Product[];
  const inputs = [{ inputId: "i1", productId: "p1" }, { inputId: "i2", productId: null }] as unknown as SupplyInput[];

  it("reports zero linked when nothing is mapped", () => {
    const lanes = [lane("a", "s1", "own"), lane("b", "own", "b1")];
    expect(summarizeLaneLinkCoverage(lanes, facilities, inputs, products)).toMatchObject({
      inboundTotal: 1, inboundLinked: 0, outboundTotal: 1, outboundLinked: 0,
      unlinkedInboundLanes: [lanes[0]],
    });
  });

  it("counts only routes with valid product links", () => {
    const lanes = [
      lane("a", "s1", "own", { inputId: "i1" }),
      lane("b", "s2", "own", { inputId: "i2" }),
      lane("c", "own", "b1", { productId: "p1" }),
      lane("d", "own", "b2", { productId: "gone" }),
    ];
    expect(summarizeLaneLinkCoverage(lanes, facilities, inputs, products)).toMatchObject({
      inboundTotal: 2, inboundLinked: 1, outboundTotal: 2, outboundLinked: 1,
      unlinkedInboundLanes: [lanes[1]],
    });
  });

  it("counts internal routes as inbound, matching buyer exposure scope", () => {
    const lanes = [lane("i", "own", "own", { direction: "INTERNAL" })];
    expect(summarizeLaneLinkCoverage(lanes, facilities, inputs, products).inboundTotal).toBe(1);
  });

  it("does not count outbound routes with a missing destination as linked", () => {
    const lanes = [lane("x", "own", "ghost", { direction: "DOWNSTREAM", productId: "p1" })];
    expect(summarizeLaneLinkCoverage(lanes, facilities, inputs, products)).toMatchObject({
      outboundTotal: 1, outboundLinked: 0,
    });
  });

  it("handles empty input and unknown input ids", () => {
    expect(summarizeLaneLinkCoverage([], [], [], [])).toEqual({
      inboundTotal: 0, inboundLinked: 0, outboundTotal: 0, outboundLinked: 0,
      unlinkedInboundLanes: [],
    });
    const lanes = [lane("u", "s1", "own", { inputId: "nope" })];
    expect(summarizeLaneLinkCoverage(lanes, facilities, inputs, products).inboundLinked).toBe(0);
  });
});
