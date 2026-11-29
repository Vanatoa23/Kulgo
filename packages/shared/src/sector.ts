import { z } from "zod";

/**
 * Kulgo Canonical Sector Taxonomy & International Crosswalk Registry.
 *
 * Primary statutory anchor:
 * - **NACE Rev. 2.1** — Commission Delegated Regulation (EU) 2023/137 (applicable
 *   from 1 January 2025 across EU statistical and business registries, including
 *   Estonia's EMTAK 2025).
 *
 * Maintained crosswalks for international & legacy interoperability:
 * - **NACE Rev. 2** (Regulation (EC) No 1893/2006 / EMTAK 2008, still common in
 *   historical EU registry records — including the J61–J63 → K61–K63 ICT shift
 *   and G45 → G46/G47 trade consolidation)
 * - **ISIC Rev. 5** & **ISIC Rev. 4** (UN International Standard Industrial
 *   Classification of All Economic Activities)
 * - **NAICS 2022** (North American Industry Classification System)
 * - **GICS** (Global Industry Classification Standard — MSCI / S&P, widely used
 *   in financial, banking, and PCAF ESG reporting)
 */

export const SectorCodeSchemeSchema = z.enum([
  "NACE_REV_2_1",
  "NACE_REV_2",
  "EMTAK",
  "ISIC_REV_5",
  "ISIC_REV_4",
  "NAICS_2022",
  "GICS",
]);
export type SectorCodeScheme = z.infer<typeof SectorCodeSchemeSchema>;

export const SectorCodeSchema = z.enum([
  "AGRICULTURE_AND_FOOD",
  "WOOD_AND_FORESTRY",
  "MINING_AND_RAW_MATERIALS",
  "TEXTILES_AND_APPAREL",
  "PAPER_AND_PACKAGING",
  "REFINED_PETROLEUM_AND_FUELS",
  "CHEMICALS",
  "PHARMACEUTICALS",
  "RUBBER_AND_PLASTICS",
  "MINERALS_GLASS_AND_CEMENT",
  "BASIC_METALS",
  "FABRICATED_METALS",
  "ELECTRONICS_AND_OPTICS",
  "ELECTRICAL_EQUIPMENT_AND_BATTERIES",
  "MACHINERY_AND_AUTOMATION",
  "AUTOMOTIVE_AND_TRANSPORT_EQUIPMENT",
  "GENERAL_MANUFACTURING",
  "ENERGY_AND_UTILITIES",
  "CONSTRUCTION_AND_INFRASTRUCTURE",
  "WHOLESALE_AND_DISTRIBUTION",
  "LAND_AND_RAIL_TRANSPORT",
  "MARITIME_AND_WATER_TRANSPORT",
  "AIR_FREIGHT_AND_TRANSPORT",
  "WAREHOUSING_AND_LOGISTICS",
  "ICT_AND_DIGITAL_INFRASTRUCTURE",
]);
export type SectorCode = z.infer<typeof SectorCodeSchema>;

export type LegacySectorBaselineKey =
  | "Electronics"
  | "Metals"
  | "Chemicals"
  | "Packaging"
  | "Logistics"
  | "Manufacturing";

export interface SectorTaxonomyDefinition {
  readonly code: SectorCode;
  readonly label: string;
  /** Primary EU statutory standard: NACE Rev. 2.1 (Regulation (EU) 2023/137). */
  readonly naceRev21Section: string;
  readonly naceRev21Divisions: readonly string[];
  readonly naceRev21Codes: readonly string[];
  /** Legacy EU standard: NACE Rev. 2 (Regulation (EC) No 1893/2006 / EMTAK 2008). */
  readonly naceRev2Section: string;
  readonly naceRev2Divisions: readonly string[];
  readonly naceRev2Codes: readonly string[];
  /** UN ISIC Rev. 5 divisions (aligned with NACE Rev. 2.1). */
  readonly isicRev5Divisions: readonly string[];
  /** UN ISIC Rev. 4 divisions (aligned with NACE Rev. 2). */
  readonly isicRev4Divisions: readonly string[];
  /** NAICS 2022 3-digit / 4-digit prefixes (longest prefix wins). */
  readonly naics2022Prefixes: readonly string[];
  /** MSCI/S&P GICS 4-digit Industry Group or 6-digit Industry prefixes (longest prefix wins). */
  readonly gicsPrefixes: readonly string[];
  /** Maps into Kulgo's legacy Scope 1+2 provisional sector baseline table. */
  readonly legacyBaselineKey: LegacySectorBaselineKey;
  /** Human labels, legacy Kulgo sector strings, and common industry synonyms. */
  readonly aliases: readonly string[];
}

export const KULGO_SECTOR_TAXONOMY: readonly SectorTaxonomyDefinition[] = [
  {
    code: "AGRICULTURE_AND_FOOD",
    label: "Agriculture, Food & Beverages",
    naceRev21Section: "C",
    naceRev21Divisions: ["01", "03", "10", "11", "12"],
    naceRev21Codes: ["A01", "A03", "C10", "C11", "C12"],
    naceRev2Section: "C",
    naceRev2Divisions: ["01", "03", "10", "11", "12"],
    naceRev2Codes: ["A01", "A03", "C10", "C11", "C12"],
    isicRev5Divisions: ["01", "03", "10", "11", "12"],
    isicRev4Divisions: ["01", "03", "10", "11", "12"],
    naics2022Prefixes: ["111", "112", "114", "311", "312"],
    gicsPrefixes: ["3020"],
    legacyBaselineKey: "Manufacturing",
    aliases: [
      "agriculture",
      "food",
      "food and beverages",
      "food & beverage",
      "agribusiness",
      "aquaculture",
      "fishing",
    ],
  },
  {
    code: "WOOD_AND_FORESTRY",
    label: "Forestry, Timber & Wood Products",
    naceRev21Section: "C",
    naceRev21Divisions: ["02", "16"],
    naceRev21Codes: ["A02", "C16"],
    naceRev2Section: "C",
    naceRev2Divisions: ["02", "16"],
    naceRev2Codes: ["A02", "C16"],
    isicRev5Divisions: ["02", "16"],
    isicRev4Divisions: ["02", "16"],
    naics2022Prefixes: ["113", "321"],
    gicsPrefixes: ["151050"],
    legacyBaselineKey: "Packaging",
    aliases: [
      "forestry",
      "wood",
      "wood products",
      "timber",
      "lumber",
      "sawmill",
      "logging",
    ],
  },
  {
    code: "MINING_AND_RAW_MATERIALS",
    label: "Mining, Quarrying & Raw Minerals",
    naceRev21Section: "B",
    naceRev21Divisions: ["05", "06", "07", "08", "09"],
    naceRev21Codes: ["B05", "B06", "B07", "B08", "B09"],
    naceRev2Section: "B",
    naceRev2Divisions: ["05", "06", "07", "08", "09"],
    naceRev2Codes: ["B05", "B06", "B07", "B08", "B09"],
    isicRev5Divisions: ["05", "06", "07", "08", "09"],
    isicRev4Divisions: ["05", "06", "07", "08", "09"],
    naics2022Prefixes: ["211", "212", "213"],
    gicsPrefixes: ["151040", "101020"],
    legacyBaselineKey: "Metals",
    aliases: [
      "mining",
      "quarrying",
      "raw materials",
      "critical raw materials",
      "lithium mining",
      "ore extraction",
      "oil and gas extraction",
    ],
  },
  {
    code: "TEXTILES_AND_APPAREL",
    label: "Textiles, Apparel & Leather",
    naceRev21Section: "C",
    naceRev21Divisions: ["13", "14", "15"],
    naceRev21Codes: ["C13", "C14", "C15"],
    naceRev2Section: "C",
    naceRev2Divisions: ["13", "14", "15"],
    naceRev2Codes: ["C13", "C14", "C15"],
    isicRev5Divisions: ["13", "14", "15"],
    isicRev4Divisions: ["13", "14", "15"],
    naics2022Prefixes: ["313", "314", "315", "316"],
    gicsPrefixes: ["252030"],
    legacyBaselineKey: "Manufacturing",
    aliases: ["textiles", "apparel", "garments", "leather", "footwear"],
  },
  {
    code: "PAPER_AND_PACKAGING",
    label: "Paper, Pulp & Packaging",
    naceRev21Section: "C",
    naceRev21Divisions: ["17", "18"],
    naceRev21Codes: ["C17", "C18"],
    naceRev2Section: "C",
    naceRev2Divisions: ["17", "18"],
    naceRev2Codes: ["C17", "C18"],
    isicRev5Divisions: ["17", "18"],
    isicRev4Divisions: ["17", "18"],
    naics2022Prefixes: ["322", "323"],
    gicsPrefixes: ["151030"],
    legacyBaselineKey: "Packaging",
    aliases: [
      "packaging",
      "paper",
      "pulp",
      "paper and packaging",
      "corrugated packaging",
      "containers and packaging",
      "printing",
    ],
  },
  {
    code: "REFINED_PETROLEUM_AND_FUELS",
    label: "Coke, Refined Petroleum & Fuels",
    naceRev21Section: "C",
    naceRev21Divisions: ["19"],
    naceRev21Codes: ["C19"],
    naceRev2Section: "C",
    naceRev2Divisions: ["19"],
    naceRev2Codes: ["C19"],
    isicRev5Divisions: ["19"],
    isicRev4Divisions: ["19"],
    naics2022Prefixes: ["324"],
    gicsPrefixes: ["10102030", "1010"],
    legacyBaselineKey: "Chemicals",
    aliases: [
      "refined petroleum",
      "refining",
      "fuels",
      "oil refining",
      "petrochemicals",
      "coke and refined petroleum",
    ],
  },
  {
    code: "CHEMICALS",
    label: "Chemicals & Chemical Products",
    naceRev21Section: "C",
    naceRev21Divisions: ["20"],
    naceRev21Codes: ["C20"],
    naceRev2Section: "C",
    naceRev2Divisions: ["20"],
    naceRev2Codes: ["C20"],
    isicRev5Divisions: ["20"],
    isicRev4Divisions: ["20"],
    naics2022Prefixes: ["325"],
    gicsPrefixes: ["151010"],
    legacyBaselineKey: "Chemicals",
    aliases: [
      "chemicals",
      "chemical",
      "chemical products",
      "specialty chemicals",
      "industrial chemicals",
      "coatings",
      "adhesives",
    ],
  },
  {
    code: "PHARMACEUTICALS",
    label: "Pharmaceuticals & Life Sciences",
    naceRev21Section: "C",
    naceRev21Divisions: ["21"],
    naceRev21Codes: ["C21"],
    naceRev2Section: "C",
    naceRev2Divisions: ["21"],
    naceRev2Codes: ["C21"],
    isicRev5Divisions: ["21"],
    isicRev4Divisions: ["21"],
    naics2022Prefixes: ["3254"],
    gicsPrefixes: ["3520"],
    legacyBaselineKey: "Chemicals",
    aliases: [
      "pharmaceuticals",
      "pharma",
      "biotech",
      "biotechnology",
      "life sciences",
      "medical drugs",
    ],
  },
  {
    code: "RUBBER_AND_PLASTICS",
    label: "Rubber, Plastics & Polymers",
    naceRev21Section: "C",
    naceRev21Divisions: ["22"],
    naceRev21Codes: ["C22"],
    naceRev2Section: "C",
    naceRev2Divisions: ["22"],
    naceRev2Codes: ["C22"],
    isicRev5Divisions: ["22"],
    isicRev4Divisions: ["22"],
    naics2022Prefixes: ["326"],
    gicsPrefixes: ["15101020"],
    legacyBaselineKey: "Chemicals",
    aliases: [
      "rubber",
      "plastics",
      "rubber and plastics",
      "polymers",
      "injection molding",
      "composites",
    ],
  },
  {
    code: "MINERALS_GLASS_AND_CEMENT",
    label: "Non-Metallic Minerals, Glass & Cement",
    naceRev21Section: "C",
    naceRev21Divisions: ["23"],
    naceRev21Codes: ["C23"],
    naceRev2Section: "C",
    naceRev2Divisions: ["23"],
    naceRev2Codes: ["C23"],
    isicRev5Divisions: ["23"],
    isicRev4Divisions: ["23"],
    naics2022Prefixes: ["327"],
    gicsPrefixes: ["151020"],
    legacyBaselineKey: "Manufacturing",
    aliases: [
      "cement",
      "glass",
      "ceramics",
      "concrete",
      "building materials",
      "non-metallic minerals",
    ],
  },
  {
    code: "BASIC_METALS",
    label: "Basic Metals (Steel, Aluminum & Copper)",
    naceRev21Section: "C",
    naceRev21Divisions: ["24"],
    naceRev21Codes: ["C24"],
    naceRev2Section: "C",
    naceRev2Divisions: ["24"],
    naceRev2Codes: ["C24"],
    isicRev5Divisions: ["24"],
    isicRev4Divisions: ["24"],
    naics2022Prefixes: ["331"],
    gicsPrefixes: ["15104010", "15104025", "15104050"],
    legacyBaselineKey: "Metals",
    aliases: [
      "metals",
      "basic metals",
      "steel",
      "aluminum",
      "aluminium",
      "copper",
      "metallurgy",
      "smelting",
      "foundry",
    ],
  },
  {
    code: "FABRICATED_METALS",
    label: "Fabricated Metal Products & CNC Machining",
    naceRev21Section: "C",
    naceRev21Divisions: ["25"],
    naceRev21Codes: ["C25"],
    naceRev2Section: "C",
    naceRev2Divisions: ["25"],
    naceRev2Codes: ["C25"],
    isicRev5Divisions: ["25"],
    isicRev4Divisions: ["25"],
    naics2022Prefixes: ["332"],
    gicsPrefixes: ["201060"],
    legacyBaselineKey: "Metals",
    aliases: [
      "fabricated metals",
      "metalworking",
      "cnc machining",
      "fasteners",
      "sheet metal",
      "metal fabrication",
    ],
  },
  {
    code: "ELECTRONICS_AND_OPTICS",
    label: "Computer, Electronic & Optical Products",
    naceRev21Section: "C",
    naceRev21Divisions: ["26"],
    naceRev21Codes: ["C26"],
    naceRev2Section: "C",
    naceRev2Divisions: ["26"],
    naceRev2Codes: ["C26"],
    isicRev5Divisions: ["26"],
    isicRev4Divisions: ["26"],
    naics2022Prefixes: ["334"],
    gicsPrefixes: ["4520", "4530"],
    legacyBaselineKey: "Electronics",
    aliases: [
      "electronics",
      "semiconductors",
      "semiconductor",
      "pcb",
      "pcba",
      "optics",
      "sensors",
      "electronic components",
      "computer and electronic products",
    ],
  },
  {
    code: "ELECTRICAL_EQUIPMENT_AND_BATTERIES",
    label: "Electrical Equipment, Motors & Batteries",
    naceRev21Section: "C",
    naceRev21Divisions: ["27"],
    naceRev21Codes: ["C27"],
    naceRev2Section: "C",
    naceRev2Divisions: ["27"],
    naceRev2Codes: ["C27"],
    isicRev5Divisions: ["27"],
    isicRev4Divisions: ["27"],
    naics2022Prefixes: ["335"],
    gicsPrefixes: ["201040"],
    legacyBaselineKey: "Electronics",
    aliases: [
      "electrical equipment",
      "batteries",
      "battery",
      "electric motors",
      "power electronics",
      "wiring",
      "cables",
      "switchgear",
    ],
  },
  {
    code: "MACHINERY_AND_AUTOMATION",
    label: "Machinery, Industrial Automation & Robotics",
    naceRev21Section: "C",
    naceRev21Divisions: ["28", "33"],
    naceRev21Codes: ["C28", "C33"],
    naceRev2Section: "C",
    naceRev2Divisions: ["28", "33"],
    naceRev2Codes: ["C28", "C33"],
    isicRev5Divisions: ["28", "33"],
    isicRev4Divisions: ["28", "33"],
    naics2022Prefixes: ["333"],
    gicsPrefixes: ["20106020", "2010"],
    legacyBaselineKey: "Manufacturing",
    aliases: [
      "machinery",
      "industrial machinery",
      "industrial automation",
      "automation",
      "robotics",
      "hydraulics",
      "equipment manufacturing",
    ],
  },
  {
    code: "AUTOMOTIVE_AND_TRANSPORT_EQUIPMENT",
    label: "Automotive, Aerospace & Transport Equipment",
    naceRev21Section: "C",
    naceRev21Divisions: ["29", "30"],
    naceRev21Codes: ["C29", "C30"],
    naceRev2Section: "C",
    naceRev2Divisions: ["29", "30"],
    naceRev2Codes: ["C29", "C30"],
    isicRev5Divisions: ["29", "30"],
    isicRev4Divisions: ["29", "30"],
    naics2022Prefixes: ["336"],
    gicsPrefixes: ["2510", "201010"],
    legacyBaselineKey: "Manufacturing",
    aliases: [
      "automotive",
      "aerospace",
      "defense",
      "defence",
      "shipbuilding",
      "rail equipment",
      "motor vehicles",
      "transport equipment",
    ],
  },
  {
    code: "GENERAL_MANUFACTURING",
    label: "General & Other Manufacturing",
    naceRev21Section: "C",
    naceRev21Divisions: ["31", "32"],
    naceRev21Codes: ["C31", "C32", "C"],
    naceRev2Section: "C",
    naceRev2Divisions: ["31", "32"],
    naceRev2Codes: ["C31", "C32", "C"],
    isicRev5Divisions: ["31", "32"],
    isicRev4Divisions: ["31", "32"],
    naics2022Prefixes: ["337", "339"],
    gicsPrefixes: ["201050"],
    legacyBaselineKey: "Manufacturing",
    aliases: [
      "manufacturing",
      "general manufacturing",
      "industrial manufacturing",
      "furniture",
      "medical devices",
      "other manufacturing",
    ],
  },
  {
    code: "ENERGY_AND_UTILITIES",
    label: "Electricity, Gas, Water & Waste Utilities",
    naceRev21Section: "D",
    naceRev21Divisions: ["35", "36", "37", "38", "39"],
    naceRev21Codes: ["D35", "E36", "E37", "E38", "E39"],
    naceRev2Section: "D",
    naceRev2Divisions: ["35", "36", "37", "38", "39"],
    naceRev2Codes: ["D35", "E36", "E37", "E38", "E39"],
    isicRev5Divisions: ["35", "36", "37", "38", "39"],
    isicRev4Divisions: ["35", "36", "37", "38", "39"],
    naics2022Prefixes: ["221", "562"],
    gicsPrefixes: ["5510"],
    legacyBaselineKey: "Manufacturing",
    aliases: [
      "energy",
      "utilities",
      "electricity",
      "power grid",
      "renewable energy",
      "water supply",
      "waste management",
      "recycling",
    ],
  },
  {
    code: "CONSTRUCTION_AND_INFRASTRUCTURE",
    label: "Construction & Civil Infrastructure",
    naceRev21Section: "F",
    naceRev21Divisions: ["41", "42", "43"],
    naceRev21Codes: ["F41", "F42", "F43"],
    naceRev2Section: "F",
    naceRev2Divisions: ["41", "42", "43"],
    naceRev2Codes: ["F41", "F42", "F43"],
    isicRev5Divisions: ["41", "42", "43"],
    isicRev4Divisions: ["41", "42", "43"],
    naics2022Prefixes: ["236", "237", "238"],
    gicsPrefixes: ["201030"],
    legacyBaselineKey: "Manufacturing",
    aliases: ["construction", "civil engineering", "infrastructure"],
  },
  {
    code: "WHOLESALE_AND_DISTRIBUTION",
    label: "Wholesale Trade & Industrial Distribution",
    naceRev21Section: "G",
    naceRev21Divisions: ["46", "47"],
    naceRev21Codes: ["G46", "G47"],
    // NACE Rev. 2 had G45 (motor vehicle trade) before Rev. 2.1 consolidated trade into G46/G47.
    naceRev2Section: "G",
    naceRev2Divisions: ["45", "46", "47"],
    naceRev2Codes: ["G45", "G46", "G47"],
    isicRev5Divisions: ["46", "47"],
    isicRev4Divisions: ["45", "46", "47"],
    naics2022Prefixes: ["423", "424", "425", "44", "45"],
    gicsPrefixes: ["201070", "2550"],
    legacyBaselineKey: "Logistics",
    aliases: [
      "wholesale",
      "distribution",
      "retail",
      "trading",
      "industrial distribution",
      "distributors",
    ],
  },
  {
    code: "LAND_AND_RAIL_TRANSPORT",
    label: "Road, Rail & Pipeline Freight Transport",
    naceRev21Section: "H",
    naceRev21Divisions: ["49"],
    naceRev21Codes: ["H49"],
    naceRev2Section: "H",
    naceRev2Divisions: ["49"],
    naceRev2Codes: ["H49"],
    isicRev5Divisions: ["49"],
    isicRev4Divisions: ["49"],
    naics2022Prefixes: ["482", "484", "486"],
    gicsPrefixes: ["203040"],
    legacyBaselineKey: "Logistics",
    aliases: [
      "land transport",
      "road freight",
      "trucking",
      "rail",
      "rail freight",
      "pipeline transport",
    ],
  },
  {
    code: "MARITIME_AND_WATER_TRANSPORT",
    label: "Maritime & Water Freight Transport",
    naceRev21Section: "H",
    naceRev21Divisions: ["50"],
    naceRev21Codes: ["H50"],
    naceRev2Section: "H",
    naceRev2Divisions: ["50"],
    naceRev2Codes: ["H50"],
    isicRev5Divisions: ["50"],
    isicRev4Divisions: ["50"],
    naics2022Prefixes: ["483"],
    gicsPrefixes: ["203030"],
    legacyBaselineKey: "Logistics",
    aliases: [
      "maritime",
      "shipping",
      "sea freight",
      "ocean freight",
      "water transport",
      "marine transportation",
      "container shipping",
    ],
  },
  {
    code: "AIR_FREIGHT_AND_TRANSPORT",
    label: "Air Freight & Aviation Transport",
    naceRev21Section: "H",
    naceRev21Divisions: ["51"],
    naceRev21Codes: ["H51"],
    naceRev2Section: "H",
    naceRev2Divisions: ["51"],
    naceRev2Codes: ["H51"],
    isicRev5Divisions: ["51"],
    isicRev4Divisions: ["51"],
    naics2022Prefixes: ["481"],
    gicsPrefixes: ["203010", "203020"],
    legacyBaselineKey: "Logistics",
    aliases: ["air freight", "air transport", "air cargo", "aviation"],
  },
  {
    code: "WAREHOUSING_AND_LOGISTICS",
    label: "Warehousing, Ports & Logistics Support",
    naceRev21Section: "H",
    naceRev21Divisions: ["52", "53"],
    naceRev21Codes: ["H52", "H53"],
    naceRev2Section: "H",
    naceRev2Divisions: ["52", "53"],
    naceRev2Codes: ["H52", "H53"],
    isicRev5Divisions: ["52", "53"],
    isicRev4Divisions: ["52", "53"],
    naics2022Prefixes: ["488", "492", "493"],
    gicsPrefixes: ["2030", "203050"],
    legacyBaselineKey: "Logistics",
    aliases: [
      "logistics",
      "warehousing",
      "freight forwarding",
      "ports",
      "port operations",
      "3pl",
      "supply chain",
      "transportation",
      "courier",
      "customs brokerage",
    ],
  },
  {
    code: "ICT_AND_DIGITAL_INFRASTRUCTURE",
    label: "Telecommunications, Software & Computing Infrastructure",
    // NACE Rev. 2.1 split former Section J into J (Publishing/Broadcasting) and K (Telecom, IT, Computing Infrastructure).
    naceRev21Section: "K",
    naceRev21Divisions: ["61", "62", "63"],
    naceRev21Codes: ["K61", "K62", "K63"],
    naceRev2Section: "J",
    naceRev2Divisions: ["61", "62", "63"],
    naceRev2Codes: ["J61", "J62", "J63"],
    isicRev5Divisions: ["61", "62", "63"],
    isicRev4Divisions: ["61", "62", "63"],
    naics2022Prefixes: ["517", "518", "519", "5415"],
    gicsPrefixes: ["4510", "5010"],
    legacyBaselineKey: "Electronics",
    aliases: [
      "ict",
      "it",
      "software",
      "telecommunications",
      "telecom",
      "cloud",
      "data centers",
      "cybersecurity",
      "digital infrastructure",
      "information technology",
    ],
  },
] as const;

export const KULGO_SECTOR_BY_CODE: Readonly<
  Record<SectorCode, SectorTaxonomyDefinition>
> = Object.fromEntries(
  KULGO_SECTOR_TAXONOMY.map((def) => [def.code, def]),
) as Record<SectorCode, SectorTaxonomyDefinition>;

export interface SectorCrosswalkSummary {
  readonly code: SectorCode;
  readonly label: string;
  readonly naceRev21: readonly string[];
  readonly naceRev2: readonly string[];
  readonly isicRev5: readonly string[];
  readonly isicRev4: readonly string[];
  readonly naics2022: readonly string[];
  readonly gics: readonly string[];
}

export function getSectorCrosswalk(code: SectorCode): SectorCrosswalkSummary {
  const def = KULGO_SECTOR_BY_CODE[code];
  return {
    code: def.code,
    label: def.label,
    naceRev21: def.naceRev21Codes,
    naceRev2: def.naceRev2Codes,
    isicRev5: def.isicRev5Divisions,
    isicRev4: def.isicRev4Divisions,
    naics2022: def.naics2022Prefixes,
    gics: def.gicsPrefixes,
  };
}

function normalizeText(raw: string): string {
  return raw.normalize("NFKC").trim().replace(/\s+/g, " ");
}

function stripNonAlphanumeric(raw: string): string {
  return raw.normalize("NFKC").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

/**
 * Extracts a 2-digit NACE/ISIC division from strings such as:
 * "C26", "C26.11", "26.11", "2611", "26111" (Estonian 5-digit EMTAK), "K62.01", "J62".
 */
function extractSectionAndDivision(raw: string): {
  section: string | null;
  division: string | null;
} {
  const compact = stripNonAlphanumeric(raw);
  const withSection = compact.match(/^([A-U])(\d{2})/);
  if (withSection) {
    return { section: withSection[1]!, division: withSection[2]! };
  }
  const sectionOnly = compact.match(/^([A-U])$/);
  if (sectionOnly) {
    return { section: sectionOnly[1]!, division: null };
  }
  const divisionOnly = compact.match(/^(\d{2})/);
  if (divisionOnly) {
    return { section: null, division: divisionOnly[1]! };
  }
  return { section: null, division: null };
}

function longestPrefixMatch(
  digits: string,
  extractor: (def: SectorTaxonomyDefinition) => readonly string[],
): SectorCode | null {
  let bestCode: SectorCode | null = null;
  let bestLength = 0;
  for (const def of KULGO_SECTOR_TAXONOMY) {
    for (const prefix of extractor(def)) {
      if (digits.startsWith(prefix) && prefix.length > bestLength) {
        bestCode = def.code;
        bestLength = prefix.length;
      }
    }
  }
  return bestCode;
}

/**
 * Looks up a canonical Kulgo `SectorCode` from an external classification scheme.
 * Supports NACE Rev. 2.1, NACE Rev. 2, Estonian EMTAK (4/5-digit), ISIC Rev. 5,
 * ISIC Rev. 4, NAICS 2022, and GICS.
 */
export function lookupSectorByExternalCode(
  scheme: SectorCodeScheme,
  code: string,
): SectorCode | null {
  const cleaned = normalizeText(code);
  if (!cleaned) return null;

  const digitsOnly = cleaned.replace(/\D/g, "");

  if (scheme === "NAICS_2022") {
    if (digitsOnly.length < 2) return null;
    return longestPrefixMatch(digitsOnly, (def) => def.naics2022Prefixes);
  }

  if (scheme === "GICS") {
    if (digitsOnly.length < 4) return null;
    return longestPrefixMatch(digitsOnly, (def) => def.gicsPrefixes);
  }

  const { section, division } = extractSectionAndDivision(cleaned);

  if (scheme === "ISIC_REV_5") {
    if (!division) return null;
    return (
      KULGO_SECTOR_TAXONOMY.find((def) =>
        def.isicRev5Divisions.includes(division),
      )?.code ?? null
    );
  }

  if (scheme === "ISIC_REV_4") {
    if (!division) return null;
    return (
      KULGO_SECTOR_TAXONOMY.find((def) =>
        def.isicRev4Divisions.includes(division),
      )?.code ?? null
    );
  }

  if (scheme === "NACE_REV_2") {
    if (section && division) {
      const codeKey = `${section}${division}`;
      const exact = KULGO_SECTOR_TAXONOMY.find((def) =>
        def.naceRev2Codes.includes(codeKey),
      );
      if (exact) return exact.code;
    }
    if (division) {
      const byDiv = KULGO_SECTOR_TAXONOMY.find((def) =>
        def.naceRev2Divisions.includes(division),
      );
      if (byDiv) return byDiv.code;
    }
    if (section === "C") return "GENERAL_MANUFACTURING";
    return null;
  }

  // NACE_REV_2_1 and EMTAK (EMTAK 2025 aligns to NACE Rev. 2.1; fall back to
  // NACE Rev. 2 so legacy EMTAK 2008 codes such as J62 or G45 still resolve).
  if (section && division) {
    const codeKey = `${section}${division}`;
    const exactRev21 = KULGO_SECTOR_TAXONOMY.find((def) =>
      def.naceRev21Codes.includes(codeKey),
    );
    if (exactRev21) return exactRev21.code;
    const exactRev2 = KULGO_SECTOR_TAXONOMY.find((def) =>
      def.naceRev2Codes.includes(codeKey),
    );
    if (exactRev2) return exactRev2.code;
  }
  if (division) {
    const byRev21 = KULGO_SECTOR_TAXONOMY.find((def) =>
      def.naceRev21Divisions.includes(division),
    );
    if (byRev21) return byRev21.code;
    const byRev2 = KULGO_SECTOR_TAXONOMY.find((def) =>
      def.naceRev2Divisions.includes(division),
    );
    if (byRev2) return byRev2.code;
  }
  if (section === "C") return "GENERAL_MANUFACTURING";
  return null;
}

const PREFIXED_SCHEME_MAP: Record<string, SectorCodeScheme> = {
  NACE: "NACE_REV_2_1",
  "NACE2.1": "NACE_REV_2_1",
  NACE21: "NACE_REV_2_1",
  NACE_REV_2_1: "NACE_REV_2_1",
  NACE2: "NACE_REV_2",
  "NACE2.0": "NACE_REV_2",
  NACE_REV_2: "NACE_REV_2",
  EMTAK: "EMTAK",
  ISIC: "ISIC_REV_5",
  ISIC5: "ISIC_REV_5",
  ISIC_REV_5: "ISIC_REV_5",
  ISIC4: "ISIC_REV_4",
  ISIC_REV_4: "ISIC_REV_4",
  NAICS: "NAICS_2022",
  NAICS2022: "NAICS_2022",
  NAICS_2022: "NAICS_2022",
  GICS: "GICS",
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ALIAS_PHRASE_PATTERNS: readonly {
  readonly code: SectorCode;
  readonly length: number;
  readonly pattern: RegExp;
}[] = KULGO_SECTOR_TAXONOMY.flatMap((def) =>
  def.aliases
    .map((alias) => alias.toLowerCase())
    .filter((a) => a.length >= 3)
    .map((a) => ({
      code: def.code,
      length: a.length,
      pattern: new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(a)}(?:$|[^a-z0-9])`),
    })),
);

/**
 * Resolves any canonical `SectorCode`, explicit scheme-prefixed code
 * (`"NACE:C26"`, `"ISIC:26"`, `"NAICS:3344"`, `"GICS:4530"`, `"EMTAK:26111"`),
 * NACE Rev. 2.1 / Rev. 2 code (`"C26"`, `"26.11"`, `"K62.01"`, `"J62.01"`),
 * or human/legacy sector label (`"Electronics"`, `"Logistics"`, `"Metals"`)
 * into a canonical Kulgo `SectorCode`.
 */
export function resolveCanonicalSector(
  input: string | null | undefined,
  schemeHint?: SectorCodeScheme,
): SectorCode | null {
  if (!input) return null;
  const cleaned = normalizeText(input);
  if (!cleaned) return null;

  // 1. Exact canonical SectorCode (case-insensitive)
  const upperEnum = cleaned.toUpperCase().replace(/[\s-]+/g, "_");
  const enumParsed = SectorCodeSchema.safeParse(upperEnum);
  if (enumParsed.success) {
    return enumParsed.data;
  }

  // 2. Explicit scheme hint
  if (schemeHint) {
    const hinted = lookupSectorByExternalCode(schemeHint, cleaned);
    if (hinted) return hinted;
  }

  // 3. Explicit scheme prefix (e.g. "NACE:C26.11", "NAICS:3344", "GICS:4530")
  const prefixMatch = cleaned.match(/^([A-Za-z0-9._-]+)\s*:\s*(.+)$/);
  if (prefixMatch) {
    const schemeKey = prefixMatch[1]!.toUpperCase();
    const mappedScheme = PREFIXED_SCHEME_MAP[schemeKey];
    if (mappedScheme) {
      return lookupSectorByExternalCode(mappedScheme, prefixMatch[2]!);
    }
  }

  // 4. Unambiguous NACE/ISIC section+division or dotted code (e.g. "C26", "C26.11", "26.11", "K62.01", "J62.01")
  if (/^[A-Ua-u]\d{2}(?:\.?\d{1,3})?$/.test(cleaned) || /^\d{2}\.\d{1,3}$/.test(cleaned)) {
    const naceMatch = lookupSectorByExternalCode("NACE_REV_2_1", cleaned);
    if (naceMatch) return naceMatch;
  }

  // 5. Pure 2-digit NACE/ISIC division (e.g. "26", "50")
  if (/^\d{2}$/.test(cleaned)) {
    const divMatch = lookupSectorByExternalCode("NACE_REV_2_1", cleaned);
    if (divMatch) return divMatch;
  }

  // 6. Exact label or alias match (case-insensitive)
  const lower = cleaned.toLowerCase();
  for (const def of KULGO_SECTOR_TAXONOMY) {
    if (
      def.label.toLowerCase() === lower ||
      def.aliases.some((alias) => alias.toLowerCase() === lower)
    ) {
      return def.code;
    }
  }

  // 7. Pure numeric 3-8 digit codes: try NAICS (3-6 digits), GICS (4/6/8 digits), then EMTAK/NACE
  if (/^\d{3,8}$/.test(cleaned)) {
    if (cleaned.length <= 6) {
      const naics = lookupSectorByExternalCode("NAICS_2022", cleaned);
      if (naics) return naics;
    }
    if (cleaned.length === 4 || cleaned.length === 6 || cleaned.length === 8) {
      const gics = lookupSectorByExternalCode("GICS", cleaned);
      if (gics) return gics;
    }
    if (cleaned.length === 4 || cleaned.length === 5) {
      const emtak = lookupSectorByExternalCode("EMTAK", cleaned);
      if (emtak) return emtak;
    }
  }

  // 8. Phrase / word-boundary alias match (longest alias wins so "industrial automation" beats "industrial")
  let bestAliasCode: SectorCode | null = null;
  let bestAliasLength = 0;
  for (const entry of ALIAS_PHRASE_PATTERNS) {
    if (entry.length > bestAliasLength && entry.pattern.test(lower)) {
      bestAliasCode = entry.code;
      bestAliasLength = entry.length;
    }
  }
  return bestAliasCode;
}

/**
 * Normalizes a list of raw sector strings (canonical codes, NACE/ISIC/NAICS/GICS
 * codes, or human labels) into deduplicated canonical `SectorCode`s.
 * Unrecognized strings are dropped.
 */
export function normalizeSectorList(
  inputs: readonly (string | null | undefined)[],
  schemeHint?: SectorCodeScheme,
): SectorCode[] {
  const resolved = new Set<SectorCode>();
  for (const raw of inputs) {
    const code = resolveCanonicalSector(raw, schemeHint);
    if (code) {
      resolved.add(code);
    }
  }
  return Array.from(resolved);
}

/**
 * Canonical-aware sector equality.
 * Returns `true` when two sector values resolve to the same canonical `SectorCode`
 * (e.g., `"Electronics"`, `"C26"`, `"26.11"`, `"NAICS:3344"`, and `"ELECTRONICS_AND_OPTICS"`
 * all match), or when both are unmapped strings that match case-insensitively.
 */
export function sectorsMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  const normA = normalizeText(a);
  const normB = normalizeText(b);
  if (!normA || !normB) return false;

  const canonA = resolveCanonicalSector(normA);
  const canonB = resolveCanonicalSector(normB);
  if (canonA && canonB) {
    return canonA === canonB;
  }
  return normA.toLowerCase() === normB.toLowerCase();
}

/**
 * Maps any canonical, external (NACE/ISIC/NAICS/GICS), or legacy sector string
 * to Kulgo's provisional Scope 1+2 baseline table key.
 */
export function getSectorBaselineKey(
  input: string | null | undefined,
): LegacySectorBaselineKey {
  const canonical = resolveCanonicalSector(input);
  if (canonical) {
    return KULGO_SECTOR_BY_CODE[canonical].legacyBaselineKey;
  }
  return "Manufacturing";
}
