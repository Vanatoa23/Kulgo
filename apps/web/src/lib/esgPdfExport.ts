import {
  CbamSummarySchema,
  ComplianceCheckItemSchema,
  EsgHotspotSchema,
  EsgSummarySchema,
  FinancialRiskSummarySchema,
  OrganizationSchema,
  type AnalyticsSummary,
  type Organization,
  type Scope3AttributionMethod,
} from "@kulgo/shared";
import { formatCompliancePackLabel } from "./labels.js";

export type PdfExportAudience = "INTERNAL_NAMED" | "EXTERNAL_REDACTED";

export interface EsgPdfExportOptions {
  audience: PdfExportAudience;
  generatedAtIso?: string;
}

const PdfBaselinesSchema = OrganizationSchema.pick({
  scope1Tco2e: true,
  scope2Tco2e: true,
  scope2MarketTco2e: true,
}).strip();

const ExternalPdfEsgSchema = EsgSummarySchema.pick({
  includesDemoData: true,
  scope1Tco2e: true,
  scope2Tco2e: true,
  scope2LocationTco2e: true,
  scope2MarketTco2e: true,
  scope1Reported: true,
  scope1Methodology: true,
  scope2LocationReported: true,
  scope2LocationMethodology: true,
  scope2MarketReported: true,
  scope2MarketMethodology: true,
  totalTco2e: true,
  upstreamScope3Tco2e: true,
  transportScope3Tco2e: true,
  weightedPcafScore: true,
  primaryDataSharePct: true,
  verifiedCoveragePct: true,
  confidence: true,
  carbonIntensityPerEurMillion: true,
  carbonIntensityPerTonne: true,
  activeCompliancePacks: true,
}).extend({
  hotspots: EsgHotspotSchema.pick({
    tco2e: true,
    shareOfScope3Pct: true,
    attributionMethod: true,
    pcafScore: true,
    cbamCategory: true,
  }).strip().array().optional(),
  cbamSummary: CbamSummarySchema.pick({
    euCbamApplicable: true,
    cumulativeMassTonnes: true,
    deMinimisThresholdTonnes: true,
    flaggedLanesCount: true,
    defaultFactorLanesCount: true,
  }).strip().optional(),
  complianceChecklist: ComplianceCheckItemSchema.pick({
    status: true,
    packId: true,
  }).strip().array().optional(),
}).strip();

const PdfPeriodSchema = FinancialRiskSummarySchema.pick({
  viewMode: true,
  windowStart: true,
  windowEndExclusive: true,
}).strip();

type PdfBaselines = ReturnType<typeof PdfBaselinesSchema.parse>;
type PdfEsg = ReturnType<typeof ExternalPdfEsgSchema.parse>;

const ATTRIBUTION_BASIS: Record<Scope3AttributionMethod, string> = {
  PCF_VOLUME: "Calculated from supplier product footprint",
  ECONOMIC_INTENSITY: "Calculated from supplier economic intensity",
  ALLOCATION_RATIO: "Allocated from supplier emissions",
  PHYSICAL_FACTOR: "Estimated from physical factor",
  SPEND_EEIO: "Estimated from spend factor",
  SECTOR_BASELINE: "Estimated from sector baseline",
};

/**
 * Escapes parentheses and backslashes for PDF literal string objects `( ... )`
 * and strips non-ASCII characters to safe Latin-1 / ASCII printable range.
 */
function pdfSafeText(input: string): string {
  return input
    .replace(/€/g, "EUR ")
    .replace(/→/g, "->")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/×/g, "x")
    .replace(/—/g, "-")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrapLine(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function formatOptionalEmissions(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "Not reported";
  }
  return `${formatNumber(value)} tCO2e`;
}

const NOT_REPORTED = "Not reported";

function labelEmissions(value: number | null | undefined, basis: string): string {
  const emissions = formatOptionalEmissions(value);
  return emissions === NOT_REPORTED ? emissions : `${emissions} (${basis})`;
}

function resolveScope1(organization: PdfBaselines, esg: PdfEsg): string {
  if (esg.scope1Reported === false || esg.scope1Methodology === "NOT_REPORTED") {
    return NOT_REPORTED;
  }
  if (esg.scope1Methodology === "FACILITY_ESTIMATED") {
    return labelEmissions(esg.scope1Tco2e, "Estimated from facility data");
  }
  if (esg.scope1Methodology === "MEASURED_REPORTED" || organization.scope1Tco2e != null) {
    return labelEmissions(organization.scope1Tco2e ?? esg.scope1Tco2e, "Organization-reported");
  }
  return esg.scope1Tco2e > 0
    ? labelEmissions(esg.scope1Tco2e, "Estimated from facility data")
    : NOT_REPORTED;
}

function resolveScope2Location(organization: PdfBaselines, esg: PdfEsg): string {
  const value = esg.scope2LocationTco2e ?? esg.scope2Tco2e;
  if (esg.scope2LocationReported === false) return NOT_REPORTED;
  switch (esg.scope2LocationMethodology) {
    case "NOT_REPORTED":
      return NOT_REPORTED;
    case "METERED_ELECTRICITY":
      return labelEmissions(value, "Calculated from metered electricity and grid factors");
    case "METERED_AND_FACILITY_ESTIMATED":
      return labelEmissions(value, "Mixed: metered electricity with grid factors and facility estimates");
    case "FACILITY_ESTIMATED":
      return labelEmissions(value, "Estimated from facility data");
    case "MEASURED_REPORTED":
      return labelEmissions(organization.scope2Tco2e ?? value, "Organization-reported");
    default:
      if (organization.scope2Tco2e != null && organization.scope2Tco2e === value) {
        return labelEmissions(value, "Organization-reported");
      }
      return value > 0 ? labelEmissions(value, "Source method unavailable") : NOT_REPORTED;
  }
}

function resolveScope2Market(organization: PdfBaselines, esg: PdfEsg): string {
  if (esg.scope2MarketReported === false) return NOT_REPORTED;
  const value = esg.scope2MarketTco2e === undefined
    ? organization.scope2MarketTco2e
    : esg.scope2MarketTco2e;
  if (esg.scope2MarketMethodology === "METERED_ELECTRICITY" ||
      (esg.scope2MarketMethodology === undefined && esg.scope2LocationMethodology === "METERED_ELECTRICITY")) {
    return labelEmissions(value, "Calculated from electricity use and residual mix factors");
  }
  if (esg.scope2MarketMethodology === "MEASURED_REPORTED" || value === organization.scope2MarketTco2e) {
    return labelEmissions(value, "Organization-reported");
  }
  return labelEmissions(value, "Source method unavailable");
}

/**
 * Extracts readable text lines from a PDF generated by `buildEsgExecutiveSummaryPdfBytes`
 * by parsing PDF text operators `(...) Tj` and unescaping PDF literal string sequences.
 */
export function extractPdfText(bytes: Uint8Array): string {
  const raw = new TextDecoder("latin1").decode(bytes);
  const extracted: string[] = [];
  const regex = /\(((?:\\.|[^\\()])*)\)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const literal = match[1] ?? "";
    const unescaped = literal
      .replace(/\\\(/g, "(")
      .replace(/\\\)/g, ")")
      .replace(/\\\\/g, "\\");
    extracted.push(unescaped);
  }
  return extracted.join("\n");
}

/**
 * Builds a PDF 1.4 executive summary. The external edition renders only
 * numeric values, validated enums and fixed copy from the projection above.
 */
export function buildEsgExecutiveSummaryPdfBytes(
  organization: Organization,
  analytics: AnalyticsSummary,
  optionsOrDate: EsgPdfExportOptions | string = {
    audience: "EXTERNAL_REDACTED",
  },
): Uint8Array {
  const options = typeof optionsOrDate === "string"
    ? { audience: "EXTERNAL_REDACTED", generatedAtIso: optionsOrDate }
    : optionsOrDate;
  const requestedDate = new Date(options.generatedAtIso ?? Date.now());
  const generatedOn = Number.isFinite(requestedDate.getTime())
    ? requestedDate.toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const named = options.audience === "INTERNAL_NAMED"
    ? {
        organization,
        factorMatrixVersion: analytics.esg.factorMatrixVersion,
        hotspots: analytics.esg.hotspots,
        checklist: analytics.esg.complianceChecklist,
      }
    : undefined;

  return renderEsgPdf(
    PdfBaselinesSchema.parse(organization),
    ExternalPdfEsgSchema.parse(analytics.esg),
    generatedOn,
    PdfPeriodSchema.optional().parse(analytics.financialRisk),
    named,
  );
}

function renderEsgPdf(
  baselines: PdfBaselines,
  esg: PdfEsg,
  generatedOn: string,
  period: ReturnType<typeof PdfPeriodSchema.parse> | undefined,
  named?: {
    organization: Organization;
    factorMatrixVersion: AnalyticsSummary["esg"]["factorMatrixVersion"];
    hotspots: AnalyticsSummary["esg"]["hotspots"];
    checklist: AnalyticsSummary["esg"]["complianceChecklist"];
  },
): Uint8Array {
  const hotspots = esg.hotspots ?? [];
  const lines: Array<{
    text: string;
    size: number;
    bold?: boolean;
    gap?: number;
  }> = [];

  const pushHeading = (text: string) => {
    lines.push({ text, size: 13, bold: true, gap: 18 });
  };
  const pushBody = (text: string) => {
    for (const wrapped of wrapLine(text, 88)) {
      lines.push({ text: wrapped, size: 9.5, gap: 13 });
    }
  };

  lines.push({
    text: named
      ? "KULGO - ESG EXECUTIVE SUMMARY (INTERNAL / NAMED)"
      : "KULGO - ESG EXECUTIVE SUMMARY (EXTERNAL / REDACTED)",
    size: 14.5,
    bold: true,
    gap: 20,
  });
  if (esg.includesDemoData) {
    pushHeading("DEMO DATA INCLUDED");
    pushBody("This report includes sample scenario data. Use it for illustration only.");
  }
  if (named) {
    pushBody("Audience: INTERNAL (NAMED) - Contains Tier-1 supplier display names.");
    const org = named.organization;
    pushBody(`Organization: ${org.name} (${org.countryCode}) | Sector: ${org.sector}`);
  } else {
    pushBody("Audience: EXTERNAL (REDACTED) - Organization and supplier identities withheld.");
  }
  pushBody(
    `Generated: ${generatedOn} | Active Packs: ${(esg.activeCompliancePacks ?? ["GLOBAL_GHG_ISSB"]).map(formatCompliancePackLabel).join(", ")}`,
  );
  if (named?.factorMatrixVersion) pushBody(`Factor Matrix: v${named.factorMatrixVersion}`);
  lines.push({
    text: "----------------------------------------------------------------------------------------",
    size: 9,
    gap: 14,
  });

  // Section 1: Scope 1/2/3, Methodology & Primary-Data Coverage
  const scope1 = resolveScope1(baselines, esg);
  const scope2Location = resolveScope2Location(baselines, esg);
  const scope2Market = resolveScope2Market(baselines, esg);

  const missingScopes: string[] = [];
  if (scope1 === NOT_REPORTED) missingScopes.push("Scope 1");
  if (scope2Location === NOT_REPORTED) missingScopes.push("Scope 2 (Location)");

  pushHeading("1. GHG Protocol Scope 1 / 2 / 3 Inventory & Data Quality");
  if (period?.viewMode === "PERIOD_WINDOW") {
    pushBody(`Scope 3 activity window: ${period.windowStart} to ${period.windowEndExclusive} (end excluded).`);
    pushBody("The combined footprint includes annual Scope 1 and 2 and period-based Scope 3 estimates.");
  } else if (period?.viewMode === "RUN_RATE") {
    pushBody("Annual Scope 1 and 2 and current annualized Scope 3 estimates.");
  }
  const totalText =
    esg.totalTco2e === null ||
    esg.totalTco2e === undefined ||
    !Number.isFinite(esg.totalTco2e)
      ? "Not reported"
      : `${formatNumber(esg.totalTco2e)} tCO2e${missingScopes.length > 0 ? ` (Partial - ${missingScopes.join(" & ")} not reported)` : ""}`;
  pushBody(
    `Combined Footprint (Location-Based): ${totalText} | Weighted PCAF-Aligned Score: ${esg.weightedPcafScore !== null && esg.weightedPcafScore !== undefined ? `${esg.weightedPcafScore} / 5.0` : "Not reported"} (1 = highest)`,
  );
  pushBody(`Scope 1 (Direct): ${scope1}`);
  pushBody(`Scope 2 (Location): ${scope2Location}`);
  pushBody(`Scope 2 (Market): ${scope2Market}`);
  pushBody(
    `Scope 3 Cat 1 (Purchased Goods): ${formatOptionalEmissions(esg.upstreamScope3Tco2e)} | Scope 3 Cat 4 (Freight): ${formatOptionalEmissions(esg.transportScope3Tco2e)}`,
  );
  pushBody(`Confidence: ${esg.confidence} | Verified Tier-1 coverage: ${esg.verifiedCoveragePct}%`);
  if (esg.upstreamScope3Tco2e > 0 && esg.primaryDataSharePct !== undefined) {
    const primaryShare = esg.primaryDataSharePct;
    pushBody(
      `Scope 3 Cat 1 data basis: ${formatNumber(primaryShare)}% attributed from primary supplier data; ${formatNumber(100 - primaryShare)}% estimated from secondary data.`,
    );
  }
  pushBody("Scope 3 Cat 4 freight emissions are calculated from transport activity and factors.");
  if (
    esg.carbonIntensityPerEurMillion !== null &&
    esg.carbonIntensityPerEurMillion !== undefined
  ) {
    pushBody(
      `Carbon Intensity: ${esg.carbonIntensityPerEurMillion} tCO2e / EUR 1M revenue${esg.carbonIntensityPerTonne != null ? ` | ${esg.carbonIntensityPerTonne} tCO2e / tonne` : ""}`,
    );
  }
  lines.push({ text: "", size: 8, gap: 8 });

  pushHeading(named
    ? "2. Top Scope 3 Emission Hotspots (Tier-1 Named Suppliers)"
    : "2. Top Scope 3 Emission Hotspots (External / Redacted)",
  );
  if (hotspots.length === 0) {
    pushBody("No active Scope 3 Category 1 lanes recorded yet.");
  }
  hotspots.forEach((hotspot, index) => {
    const details = named?.hotspots?.[index];
    const label = details
      ? `${details.entityName} (${details.countryCode}) - ${details.materialCategory}`
      : `Redacted Tier-1 Supplier #${index + 1}`;
    pushBody(
      `${label}: ${formatOptionalEmissions(hotspot.tco2e)} (${hotspot.shareOfScope3Pct}% of Scope 3) | Basis: ${ATTRIBUTION_BASIS[hotspot.attributionMethod]} (${hotspot.attributionMethod}) | PCAF: ${hotspot.pcafScore}${hotspot.cbamCategory ? ` | CBAM: ${hotspot.cbamCategory}` : ""}`,
    );
  });
  lines.push({ text: "", size: 8, gap: 8 });

  // Section 3: EU CBAM Summary
  if (esg.cbamSummary) {
    pushHeading("3. EU CBAM Embedded Emissions Screening");
    pushBody(
      `Applicable: ${esg.cbamSummary.euCbamApplicable ? "YES" : "NO"} | Non-EU CBAM Mass: ${esg.cbamSummary.cumulativeMassTonnes} t (De Minimis Threshold: ${esg.cbamSummary.deMinimisThresholdTonnes} t/yr) | Flagged Lanes: ${esg.cbamSummary.flaggedLanesCount} (${esg.cbamSummary.defaultFactorLanesCount} using default values)`,
    );
    lines.push({ text: "", size: 8, gap: 8 });
  }

  // Section 4: Multi-Region Compliance Checklist
  pushHeading("4. Multi-Region Compliance Readiness Checklist");
  const checklist = esg.complianceChecklist ?? [];
  if (named?.checklist) {
    for (const item of named.checklist) {
      pushBody(
        `[${item.status}] (${item.packId} / ${item.legalStatus}) ${item.title} - ${item.summary}`,
      );
    }
  } else {
    for (const pack of new Set(checklist.map((item) => item.packId))) {
      const checks = checklist.filter((item) => item.packId === pack);
      const count = (status: (typeof checklist)[number]["status"]) =>
        checks.filter((item) => item.status === status).length;
      pushBody(
        `${pack}: ${count("PASSED")} passed, ${count("ACTION_NEEDED")} action needed, ${count("NOT_APPLICABLE")} not applicable`,
      );
    }
  }
  lines.push({ text: "", size: 8, gap: 8 });

  pushHeading("5. Data Provenance");
  pushBody(
    "Scope 3 Category 1 uses proportional attribution. Emissions marked Not reported are separate from reported or calculated zero values.",
  );

  // Paginate lines onto A4 pages (595 x 842 pt)
  const pages: string[][] = [];
  let currentOps: string[] = [];
  let y = 800;

  for (const item of lines) {
    const gap = item.gap ?? 13;
    if (y - gap < 48) {
      pages.push(currentOps);
      currentOps = [];
      y = 800;
    }
    if (item.text.length > 0) {
      const font = item.bold ? "/F2" : "/F1";
      currentOps.push(
        `BT ${font} ${item.size} Tf 42 ${y} Td (${pdfSafeText(item.text)}) Tj ET`,
      );
    }
    y -= gap;
  }
  if (currentOps.length > 0 || pages.length === 0) {
    pages.push(currentOps);
  }

  // Assemble PDF 1.4 objects
  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const fontRegularId = addObj(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  );
  const fontBoldId = addObj(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  );

  const pageIds: number[] = [];
  const pagesPlaceholderId = addObj(""); // will be replaced once pageIds are known

  for (const ops of pages) {
    const stream = ops.join("\n");
    const contentId = addObj(
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesPlaceholderId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[pagesPlaceholderId - 1] = `<< /Type /Pages /Kids [${pageIds
    .map((id) => `${id} 0 R`)
    .join(" ")}] /Count ${pageIds.length} >>`;

  const catalogId = addObj(
    `<< /Type /Catalog /Pages ${pagesPlaceholderId} 0 R >>`,
  );

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return new TextEncoder().encode(pdf);
}

export function getEsgPdfFilename(
  organizationSlug: string,
  audience: PdfExportAudience,
): string {
  return audience === "INTERNAL_NAMED"
    ? `kulgo-esg-executive-summary-${organizationSlug}-internal-named.pdf`
    : "kulgo-esg-executive-summary-external-redacted.pdf";
}

export function downloadEsgExecutiveSummaryPdf(
  organization: Organization,
  analytics: AnalyticsSummary,
  audience: PdfExportAudience,
): void {
  const bytes = buildEsgExecutiveSummaryPdfBytes(organization, analytics, {
    audience,
  });
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: "application/pdf",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = getEsgPdfFilename(organization.slug, audience);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
