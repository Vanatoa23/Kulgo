import type { AnalyticsSummary, Organization } from "@kulgo/shared";

export type PdfExportAudience = "INTERNAL_NAMED" | "EXTERNAL_REDACTED";

export interface EsgPdfExportOptions {
  audience: PdfExportAudience;
  generatedAtIso?: string;
}

const PRIMARY_ATTRIBUTION_METHODS = new Set([
  "PCF_VOLUME",
  "ECONOMIC_INTENSITY",
  "ALLOCATION_RATIO",
  "DIRECT_REPORTED",
]);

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

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redactSupplierNames(
  text: string,
  supplierNames: readonly string[],
): string {
  let result = text;
  for (const name of supplierNames) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    result = result.replace(
      new RegExp(escapeRegExp(trimmed), "gi"),
      "[Redacted Tier-1 Supplier]",
    );
  }
  return result;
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

interface ResolvedScopeValue {
  reported: boolean;
  displayText: string;
}

function resolveScope1(
  organization: Organization,
  esg: AnalyticsSummary["esg"],
): ResolvedScopeValue {
  if (esg.scope1Reported === false || esg.scope1Methodology === "NOT_REPORTED") {
    return { reported: false, displayText: "Not reported" };
  }
  if (
    esg.scope1Methodology === "MEASURED_REPORTED" ||
    (organization.scope1Tco2e !== null && organization.scope1Tco2e !== undefined)
  ) {
    const val = organization.scope1Tco2e ?? esg.scope1Tco2e;
    if (val === null || val === undefined || !Number.isFinite(val)) {
      return { reported: false, displayText: "Not reported" };
    }
    return {
      reported: true,
      displayText: `${formatNumber(val)} tCO2e (Measured / Reported)`,
    };
  }
  if (
    esg.scope1Methodology === "FACILITY_ESTIMATED" ||
    (typeof esg.scope1Tco2e === "number" &&
      Number.isFinite(esg.scope1Tco2e) &&
      esg.scope1Tco2e > 0)
  ) {
    return {
      reported: true,
      displayText: `${formatNumber(esg.scope1Tco2e)} tCO2e (Estimated)`,
    };
  }
  return { reported: false, displayText: "Not reported" };
}

function resolveScope2Location(
  organization: Organization,
  esg: AnalyticsSummary["esg"],
): ResolvedScopeValue {
  const rawVal = esg.scope2LocationTco2e ?? esg.scope2Tco2e;
  if (
    esg.scope2LocationReported === false ||
    esg.scope2LocationMethodology === "NOT_REPORTED"
  ) {
    return { reported: false, displayText: "Not reported" };
  }
  if (esg.scope2LocationMethodology === "METERED_ELECTRICITY") {
    if (rawVal === null || rawVal === undefined || !Number.isFinite(rawVal)) {
      return { reported: false, displayText: "Not reported" };
    }
    return {
      reported: true,
      displayText: `${formatNumber(rawVal)} tCO2e (Measured / Metered)`,
    };
  }
  if (
    esg.scope2LocationMethodology === "MEASURED_REPORTED" ||
    (organization.scope2Tco2e !== null && organization.scope2Tco2e !== undefined)
  ) {
    const val = organization.scope2Tco2e ?? rawVal;
    if (val === null || val === undefined || !Number.isFinite(val)) {
      return { reported: false, displayText: "Not reported" };
    }
    return {
      reported: true,
      displayText: `${formatNumber(val)} tCO2e (Measured / Reported)`,
    };
  }
  if (
    esg.scope2LocationMethodology === "FACILITY_ESTIMATED" ||
    (typeof rawVal === "number" && Number.isFinite(rawVal) && rawVal > 0)
  ) {
    return {
      reported: true,
      displayText: `${formatNumber(rawVal)} tCO2e (Estimated)`,
    };
  }
  return { reported: false, displayText: "Not reported" };
}

function resolveScope2Market(
  organization: Organization,
  esg: AnalyticsSummary["esg"],
): ResolvedScopeValue {
  const rawVal =
    esg.scope2MarketTco2e !== undefined
      ? esg.scope2MarketTco2e
      : (organization.scope2MarketTco2e ?? null);
  if (
    esg.scope2MarketReported === false ||
    rawVal === null ||
    rawVal === undefined ||
    !Number.isFinite(rawVal)
  ) {
    return { reported: false, displayText: "Not reported" };
  }
  return {
    reported: true,
    displayText: `${formatNumber(rawVal)} tCO2e (Measured / Reported)`,
  };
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
 * Generates a real, standards-compliant multi-page PDF 1.4 binary (zero external deps)
 * for Kulgo's Board / Bank-Ready ESG & Multi-Region Compliance Executive Summary.
 *
 * Explicitly supports two distinct audience modes:
 * - `INTERNAL_NAMED`: includes Tier-1 supplier display names, accurately labeled for internal use.
 * - `EXTERNAL_REDACTED`: omits all Tier-1 supplier display names from both display and extracted text.
 */
export function buildEsgExecutiveSummaryPdfBytes(
  organization: Organization,
  analytics: AnalyticsSummary,
  optionsOrDate: EsgPdfExportOptions | string = {
    audience: "EXTERNAL_REDACTED",
  },
): Uint8Array {
  const options: EsgPdfExportOptions =
    typeof optionsOrDate === "string"
      ? { audience: "EXTERNAL_REDACTED", generatedAtIso: optionsOrDate }
      : optionsOrDate;

  const audience: PdfExportAudience = options.audience;
  const isRedacted = audience === "EXTERNAL_REDACTED";
  const generatedAtIso = options.generatedAtIso ?? new Date().toISOString();

  const esg = analytics.esg;
  const hotspots = esg.hotspots ?? [];
  const supplierNamesToRedact = isRedacted
    ? Array.from(
        new Set(
          hotspots
            .map((h) => h.entityName?.trim())
            .filter((name): name is string => Boolean(name && name.length > 0)),
        ),
      ).sort((a, b) => b.length - a.length)
    : [];

  const sanitizeForAudience = (text: string, allowOrgName = false): string => {
    if (!isRedacted || supplierNamesToRedact.length === 0) return text;
    if (allowOrgName) return text;
    return redactSupplierNames(text, supplierNamesToRedact);
  };

  const lines: Array<{
    text: string;
    size: number;
    bold?: boolean;
    gap?: number;
  }> = [];

  const pushHeading = (text: string) => {
    lines.push({
      text: sanitizeForAudience(text),
      size: 13,
      bold: true,
      gap: 18,
    });
  };
  const pushBody = (text: string, size = 9.5, allowOrgName = false) => {
    const safe = sanitizeForAudience(text, allowOrgName);
    for (const wrapped of wrapLine(safe, 88)) {
      lines.push({ text: wrapped, size, gap: 13 });
    }
  };

  // Header
  lines.push({
    text: isRedacted
      ? "KULGO - ESG EXECUTIVE SUMMARY (EXTERNAL / REDACTED)"
      : "KULGO - ESG EXECUTIVE SUMMARY (INTERNAL / NAMED)",
    size: 14.5,
    bold: true,
    gap: 20,
  });
  pushBody(
    isRedacted
      ? "Audience: EXTERNAL (REDACTED / ANONYMIZED) - Tier-1 supplier names omitted. Safe for banks, lenders & external sharing."
      : "Audience: INTERNAL (NAMED) - Contains Tier-1 supplier display names. For internal board & management review only.",
  );
  pushBody(
    `Organization: ${organization.name} (${organization.countryCode}) | Sector: ${organization.sector}`,
    9.5,
    true,
  );
  pushBody(
    `Generated: ${generatedAtIso.slice(0, 10)} | Factor Matrix: v${esg.factorMatrixVersion ?? "2026.1"} | Active Packs: ${(esg.activeCompliancePacks ?? ["GLOBAL_GHG_ISSB"]).join(", ")}`,
  );
  lines.push({
    text: "----------------------------------------------------------------------------------------",
    size: 9,
    gap: 14,
  });

  // Section 1: Scope 1/2/3, Methodology & Primary-Data Coverage
  const scope1 = resolveScope1(organization, esg);
  const scope2Location = resolveScope2Location(organization, esg);
  const scope2Market = resolveScope2Market(organization, esg);

  const missingScopes: string[] = [];
  if (!scope1.reported) missingScopes.push("Scope 1");
  if (!scope2Location.reported) missingScopes.push("Scope 2 (Location)");

  const primaryDataSharePct = Math.max(
    0,
    Math.min(100, esg.primaryDataSharePct ?? 0),
  );
  const estimatedDataSharePct =
    Math.round((100 - primaryDataSharePct) * 10) / 10;
  const scope3BasisLabel =
    primaryDataSharePct >= 100
      ? "Measured (100% Primary Supplier Data)"
      : primaryDataSharePct > 0
        ? "Hybrid (Measured Primary + Estimated Secondary)"
        : "Estimated Only (0% Primary Supplier Data)";

  pushHeading("1. GHG Protocol Scope 1 / 2 / 3 Inventory & Data Quality");
  const totalText =
    esg.totalTco2e === null ||
    esg.totalTco2e === undefined ||
    !Number.isFinite(esg.totalTco2e)
      ? "Not reported"
      : `${formatNumber(esg.totalTco2e)} tCO2e${missingScopes.length > 0 ? ` (Partial - ${missingScopes.join(" & ")} not reported)` : ""}`;
  pushBody(
    `Total Footprint (Location-Based): ${totalText} | Weighted PCAF-Aligned Score: ${esg.weightedPcafScore !== null && esg.weightedPcafScore !== undefined ? `${esg.weightedPcafScore} / 5.0` : "Not reported"} (1 = highest)`,
  );
  pushBody(
    `Scope 1 (Direct): ${scope1.displayText} | Scope 2 (Location): ${scope2Location.displayText}`,
  );
  pushBody(`Scope 2 (Market): ${scope2Market.displayText}`);
  pushBody(
    `Scope 3 Cat 1 (Purchased Goods): ${formatOptionalEmissions(esg.upstreamScope3Tco2e)} | Scope 3 Cat 4 (Freight): ${formatOptionalEmissions(esg.transportScope3Tco2e)}`,
  );
  pushBody(
    `Methodology & Data Basis: ${scope3BasisLabel} | Confidence: ${esg.confidence}`,
  );
  pushBody(
    `Primary Supplier Data: ${primaryDataSharePct}% (Measured) | Secondary / Estimated: ${estimatedDataSharePct}% (Estimated) | Verified Tier-1: ${esg.verifiedCoveragePct}%`,
  );
  if (
    esg.carbonIntensityPerEurMillion !== null &&
    esg.carbonIntensityPerEurMillion !== undefined
  ) {
    pushBody(
      `Carbon Intensity: ${esg.carbonIntensityPerEurMillion} tCO2e / EUR 1M revenue${esg.carbonIntensityPerTonne ? ` | ${esg.carbonIntensityPerTonne} tCO2e / tonne` : ""}`,
    );
  }
  lines.push({ text: "", size: 8, gap: 8 });

  // Section 2: Top Emission Hotspots
  pushHeading(
    isRedacted
      ? "2. Top Scope 3 Emission Hotspots (Tier-1 Redacted / Anonymized)"
      : "2. Top Scope 3 Emission Hotspots (Tier-1 Named Suppliers)",
  );
  if (hotspots.length === 0) {
    pushBody("No active Scope 3 Category 1 lanes recorded yet.");
  } else {
    hotspots.forEach((h, idx) => {
      const displayEntity = isRedacted
        ? `Redacted Tier-1 Supplier #${idx + 1}`
        : h.entityName;
      const hotspotEmissions = formatOptionalEmissions(
        h.tco2e as number | null | undefined,
      );
      const dataBasis = PRIMARY_ATTRIBUTION_METHODS.has(h.attributionMethod)
        ? "Measured (Primary)"
        : "Estimated";
      pushBody(
        `${idx + 1}. ${displayEntity} (${h.countryCode}) - ${h.materialCategory}: ${hotspotEmissions} (${h.shareOfScope3Pct}% of Scope 3) | Basis: ${dataBasis} (${h.attributionMethod}) | PCAF: ${h.pcafScore}${h.cbamCategory ? ` | CBAM: ${h.cbamCategory}` : ""}`,
      );
    });
  }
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
  for (const item of checklist) {
    pushBody(
      `[${item.status}] (${item.packId} / ${item.legalStatus}) ${item.title} - ${item.summary}`,
    );
  }
  lines.push({ text: "", size: 8, gap: 8 });

  // Privacy & Provenance Attestation
  pushHeading("5. Audit Trail & Privacy Attestation");
  pushBody(
    isRedacted
      ? "Redaction Scope: External Redacted edition. All Tier-1 supplier display names have been omitted from both visible text and extracted PDF text. Tier-2+ identities and verified partner revenues remain strictly confidential server-side per Kulgo Privacy Contract."
      : "Audience Scope: Internal Named edition. This document includes your workspace's Tier-1 supplier display names for internal board and management review. Tier-2+ identities and verified partner revenues remain strictly confidential server-side per Kulgo Privacy Contract.",
  );
  pushBody(
    "All Scope 3 Category 1 partner attributions follow GHG Protocol proportional attribution (zero 100%-entity over-attribution). Missing emissions are explicitly marked Not reported and kept distinct from measured zero values. Open-source factors: ADEME Base Carbone (Etalab 2.0), UK DESNZ 2026 (OGL v3.0), EU JRC CBAM (CC-BY 4.0), EXIOBASE v3.8.2 pxp (CC-BY-SA 4.0), US EPA USEEIO v1.3 (CC0 1.0), EEA/Ember 2026 (CC-BY 4.0).",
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
  const suffix =
    audience === "INTERNAL_NAMED" ? "internal-named" : "external-redacted";
  return `kulgo-esg-executive-summary-${organizationSlug}-${suffix}.pdf`;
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
