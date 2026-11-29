import { describe, expect, it } from "vitest";
import {
  getSectorBaselineKey,
  getSectorCrosswalk,
  KULGO_SECTOR_BY_CODE,
  KULGO_SECTOR_TAXONOMY,
  lookupSectorByExternalCode,
  normalizeSectorList,
  resolveCanonicalSector,
  SectorCodeSchema,
  sectorsMatch,
} from "../sector.js";

describe("Canonical NACE Rev. 2.1 Sector Taxonomy & International Crosswalks", () => {
  it("covers every SectorCode enum value with complete external crosswalks", () => {
    expect(KULGO_SECTOR_TAXONOMY).toHaveLength(SectorCodeSchema.options.length);
    for (const code of SectorCodeSchema.options) {
      const def = KULGO_SECTOR_BY_CODE[code];
      expect(def).toBeDefined();
      expect(def.naceRev21Codes.length).toBeGreaterThan(0);
      expect(def.naceRev2Codes.length).toBeGreaterThan(0);
      expect(def.isicRev5Divisions.length).toBeGreaterThan(0);
      expect(def.isicRev4Divisions.length).toBeGreaterThan(0);
      expect(def.naics2022Prefixes.length).toBeGreaterThan(0);
      expect(def.gicsPrefixes.length).toBeGreaterThan(0);
      expect(def.aliases.length).toBeGreaterThan(0);
    }
  });

  it("resolves NACE Rev. 2.1 and legacy NACE Rev. 2 codes accurately including section shifts", () => {
    // NACE Rev. 2.1 ICT moved from Section J (J61-J63) to Section K (K61-K63)
    expect(lookupSectorByExternalCode("NACE_REV_2_1", "K62.01")).toBe(
      "ICT_AND_DIGITAL_INFRASTRUCTURE",
    );
    expect(lookupSectorByExternalCode("NACE_REV_2", "J62.01")).toBe(
      "ICT_AND_DIGITAL_INFRASTRUCTURE",
    );
    expect(resolveCanonicalSector("K62.01")).toBe(
      "ICT_AND_DIGITAL_INFRASTRUCTURE",
    );
    expect(resolveCanonicalSector("J62.01")).toBe(
      "ICT_AND_DIGITAL_INFRASTRUCTURE",
    );

    // NACE Rev. 2 G45 motor vehicle trade consolidated into G46/G47 in Rev. 2.1
    expect(lookupSectorByExternalCode("NACE_REV_2", "G45")).toBe(
      "WHOLESALE_AND_DISTRIBUTION",
    );
    expect(lookupSectorByExternalCode("NACE_REV_2_1", "G46.51")).toBe(
      "WHOLESALE_AND_DISTRIBUTION",
    );

    // Manufacturing & Logistics NACE Rev. 2.1 codes
    expect(resolveCanonicalSector("C26")).toBe("ELECTRONICS_AND_OPTICS");
    expect(resolveCanonicalSector("C26.11")).toBe("ELECTRONICS_AND_OPTICS");
    expect(resolveCanonicalSector("26.11")).toBe("ELECTRONICS_AND_OPTICS");
    expect(resolveCanonicalSector("H50")).toBe("MARITIME_AND_WATER_TRANSPORT");
    expect(resolveCanonicalSector("H52.22")).toBe("WAREHOUSING_AND_LOGISTICS");

    // Estonian 5-digit EMTAK codes
    expect(lookupSectorByExternalCode("EMTAK", "26111")).toBe(
      "ELECTRONICS_AND_OPTICS",
    );
    expect(resolveCanonicalSector("EMTAK:62011")).toBe(
      "ICT_AND_DIGITAL_INFRASTRUCTURE",
    );
  });

  it("resolves ISIC Rev. 5/4, NAICS 2022, and GICS codes with longest-prefix precision", () => {
    expect(lookupSectorByExternalCode("ISIC_REV_5", "24")).toBe("BASIC_METALS");
    expect(lookupSectorByExternalCode("ISIC_REV_4", "50")).toBe(
      "MARITIME_AND_WATER_TRANSPORT",
    );
    expect(resolveCanonicalSector("ISIC:28")).toBe("MACHINERY_AND_AUTOMATION");

    // NAICS 2022: 3254 (Pharmaceuticals) must beat 325 (Chemicals)
    expect(lookupSectorByExternalCode("NAICS_2022", "325412")).toBe(
      "PHARMACEUTICALS",
    );
    expect(lookupSectorByExternalCode("NAICS_2022", "325199")).toBe("CHEMICALS");
    expect(resolveCanonicalSector("NAICS:334413")).toBe("ELECTRONICS_AND_OPTICS");

    // GICS: 203030 (Marine) must beat 2030 (Transportation/Logistics)
    expect(lookupSectorByExternalCode("GICS", "20303010")).toBe(
      "MARITIME_AND_WATER_TRANSPORT",
    );
    expect(lookupSectorByExternalCode("GICS", "20305010")).toBe(
      "WAREHOUSING_AND_LOGISTICS",
    );
    expect(resolveCanonicalSector("GICS:453010")).toBe("ELECTRONICS_AND_OPTICS");
  });

  it("resolves legacy Kulgo sector labels and supports cross-scheme matching", () => {
    expect(resolveCanonicalSector("Electronics")).toBe("ELECTRONICS_AND_OPTICS");
    expect(resolveCanonicalSector("Metals")).toBe("BASIC_METALS");
    expect(resolveCanonicalSector("Chemicals")).toBe("CHEMICALS");
    expect(resolveCanonicalSector("Logistics")).toBe("WAREHOUSING_AND_LOGISTICS");
    expect(resolveCanonicalSector("Maritime")).toBe(
      "MARITIME_AND_WATER_TRANSPORT",
    );
    expect(resolveCanonicalSector("Industrial Automation")).toBe(
      "MACHINERY_AND_AUTOMATION",
    );
    expect(resolveCanonicalSector("Robotics")).toBe("MACHINERY_AND_AUTOMATION");
    expect(resolveCanonicalSector("Forestry")).toBe("WOOD_AND_FORESTRY");
    expect(resolveCanonicalSector("Packaging")).toBe("PAPER_AND_PACKAGING");
    expect(resolveCanonicalSector("Manufacturing")).toBe(
      "GENERAL_MANUFACTURING",
    );

    // Cross-scheme matching
    expect(sectorsMatch("Electronics", "ELECTRONICS_AND_OPTICS")).toBe(true);
    expect(sectorsMatch("Electronics", "C26.11")).toBe(true);
    expect(sectorsMatch("NAICS:3344", "GICS:4530")).toBe(true);
    expect(sectorsMatch("Logistics", "H52")).toBe(true);
    expect(sectorsMatch("Electronics", "BASIC_METALS")).toBe(false);
    expect(sectorsMatch("Custom Niche Sector", "custom niche sector")).toBe(
      true,
    );
  });

  it("normalizes sector lists, drops unknown values, and maps baseline & crosswalk helpers", () => {
    expect(
      normalizeSectorList([
        "Logistics",
        "H52",
        "WAREHOUSING_AND_LOGISTICS",
        "C26",
        "NotARealSectorXYZ",
        "",
        null,
      ]),
    ).toEqual(["WAREHOUSING_AND_LOGISTICS", "ELECTRONICS_AND_OPTICS"]);

    const crosswalk = getSectorCrosswalk("ELECTRONICS_AND_OPTICS");
    expect(crosswalk.naceRev21).toContain("C26");
    expect(crosswalk.isicRev5).toContain("26");
    expect(crosswalk.naics2022).toContain("334");
    expect(crosswalk.gics).toContain("4530");

    expect(getSectorBaselineKey("C26.11")).toBe("Electronics");
    expect(getSectorBaselineKey("BASIC_METALS")).toBe("Metals");
    expect(getSectorBaselineKey("H50")).toBe("Logistics");
    expect(getSectorBaselineKey("unknown")).toBe("Manufacturing");
  });

  it("uses word-boundary matching for alias phrases so short aliases do not false-positive", () => {
    expect(resolveCanonicalSector("Conflict Minerals")).toBeNull();
    expect(resolveCanonicalSector("District Heating")).toBeNull();
    expect(resolveCanonicalSector("Sports")).toBeNull();
    expect(resolveCanonicalSector("Imports & Exports")).toBeNull();
    expect(resolveCanonicalSector("European ICT Services")).toBe(
      "ICT_AND_DIGITAL_INFRASTRUCTURE",
    );
    expect(resolveCanonicalSector("Baltic Ports Operations")).toBe(
      "WAREHOUSING_AND_LOGISTICS",
    );
  });
});
