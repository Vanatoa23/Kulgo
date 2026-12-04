import type { Organization } from "@kulgo/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AcceptInviteModal } from "../components/AcceptInviteModal.js";
import { AppErrorBoundary } from "../components/AppErrorBoundary.js";
import { ImportExportModal } from "../components/ImportExportModal.js";
import { buildImportErrorsCsv } from "../lib/import-errors-csv.js";

const SAMPLE_ORG: Organization = {
  orgId: "11111111-1111-4111-8111-111111111111",
  name: "Estonia Test Mfg AS",
  slug: "estonia-test-mfg-as",
  countryCode: "EE",
  sector: "Electronics",
  esgBadges: [],
  scope1Tco2e: null,
  scope2Tco2e: null,
  openToNewBuyers: false,
  capabilities: [],
  createdAt: "2026-01-01T00:00:00.000Z",
};

describe("Issue #90 — ImportExportModal & AppErrorBoundary regression tests", () => {
  it("renders ImportExportModal cleanly for both open=false and open=true without hook-order errors", () => {
    const closedHtml = renderToStaticMarkup(
      createElement(ImportExportModal, {
        open: false,
        tab: "import",
        onTabChange: vi.fn(),
        organization: SAMPLE_ORG,
        activeProductId: null,
        activeInputId: null,
        onClose: vi.fn(),
        onImported: vi.fn(),
      }),
    );
    expect(closedHtml).toBe("");

    const openHtml = renderToStaticMarkup(
      createElement(ImportExportModal, {
        open: true,
        tab: "import",
        onTabChange: vi.fn(),
        organization: SAMPLE_ORG,
        activeProductId: null,
        activeInputId: null,
        onClose: vi.fn(),
        onImported: vi.fn(),
      }),
    );
    expect(openHtml).toContain("Bulk Import");
    expect(openHtml).toContain('role="dialog"');
  });

  it("renders AcceptInviteModal cleanly for both open=false and open=true", () => {
    const closedHtml = renderToStaticMarkup(
      createElement(AcceptInviteModal, {
        open: false,
        initialToken: "",
        organization: SAMPLE_ORG,
        onClose: vi.fn(),
        onAccepted: vi.fn(),
      }),
    );
    expect(closedHtml).toBe("");

    const openHtml = renderToStaticMarkup(
      createElement(AcceptInviteModal, {
        open: true,
        initialToken: "test-token",
        organization: SAMPLE_ORG,
        onClose: vi.fn(),
        onAccepted: vi.fn(),
      }),
    );
    expect(openHtml).toContain("Accept Partner Verification Invite");
    expect(openHtml).toContain('role="dialog"');
  });

  it("AppErrorBoundary derives error state and renders a recoverable fallback UI", () => {
    const normalHtml = renderToStaticMarkup(
      createElement(
        AppErrorBoundary,
        null,
        createElement("div", null, "Healthy child"),
      ),
    );
    expect(normalHtml).toContain("Healthy child");

    const derived = AppErrorBoundary.getDerivedStateFromError(
      new Error("Simulated render crash"),
    );
    expect(derived.error?.message).toBe("Simulated render crash");

    const boundary = new AppErrorBoundary({
      children: createElement("div", null, "Child"),
    });
    boundary.state = derived;
    const fallbackHtml = renderToStaticMarkup(boundary.render());
    expect(fallbackHtml).toContain("Something went wrong");
    expect(fallbackHtml).toContain("Simulated render crash");
    expect(fallbackHtml).toContain("Try Again");
    expect(fallbackHtml).toContain("Reload Page");
  });
});

describe("Issue #103 — Row-level import error CSV export", () => {
  it("exports failing CSV rows with diagnostic columns prepended and formulas neutralized", () => {
    const sourceCsv = [
      "recordType,fromFacility,toFacility,materialCategory,lng",
      "LANE,sup-1,hq-1,Steel,-24.7536",
      "LANE,=CMD('bad'),hq-1,Aluminum,-12.5",
    ].join("\n");

    const errorsCsv = buildImportErrorsCsv(
      [
        {
          row: 3,
          entity: "LANE",
          field: "fromFacility",
          message: 'Source facility "=CMD(\'bad\')" was not found',
        },
      ],
      sourceCsv,
    );

    const lines = errorsCsv.trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      "errorRow,errorEntity,errorField,errorMessage,recordType,fromFacility,toFacility,materialCategory,lng",
    );
    expect(lines[1]).toContain("3,LANE,fromFacility,");
    expect(lines[1]).toContain("'=CMD('bad')");
    expect(lines[1]).toContain(",-12.5");
  });

  it("falls back to diagnostic-only columns when sourceCsv is absent (JSON/XLSX)", () => {
    const errorsCsv = buildImportErrorsCsv([
      {
        row: 2,
        entity: "FACILITY",
        field: "countryCode",
        message: "countryCode must be a 2-letter ISO code",
      },
    ]);
    const lines = errorsCsv.trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("errorRow,errorEntity,errorField,errorMessage");
    expect(lines[1]).toBe(
      "2,FACILITY,countryCode,countryCode must be a 2-letter ISO code",
    );
  });
});
