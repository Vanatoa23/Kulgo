# Kulgo Domain Glossary & Authoritative Taxonomy Reference

> **Purpose:** Single human-readable, auditable reference defining Kulgo's core domain concepts, data classification boundaries, and alignment with statutory EU and international standards.
> **Executable Source of Truth:** [`packages/shared/src/`](../packages/shared/src/) (strict Zod contracts, canonical vocabularies, and crosswalk registries). If prose and code ever diverge, update both in the same PR.

---

## 1. Authoritative Legal & Statistical Standards Referenced

Kulgo deliberately avoids inventing proprietary ontologies where authoritative EU or international classifications already exist. Every core vocabulary in `@kulgo/shared` and `@kulgo/engine` anchors to the following standards:

| Domain | Primary Standard / Legal Basis | Maintained Crosswalks / Secondary Anchors | Code Location |
| :--- | :--- | :--- | :--- |
| **Economic Activity / Sector** | **NACE Rev. 2.1** — Commission Delegated Regulation (EU) 2023/137 (applicable from 1 January 2025; Estonian national extension **EMTAK 2025**) | **NACE Rev. 2** (Reg. (EC) No 1893/2006 / EMTAK 2008), **UN ISIC Rev. 5 & Rev. 4**, **NAICS 2022**, **GICS** (MSCI/S&P) | [`packages/shared/src/sector.ts`](../packages/shared/src/sector.ts) |
| **Goods & Materials** | **EU Combined Nomenclature (CN)** — Council Regulation (EEC) No 2658/87 & **WCO Harmonized System (HS)** (4/6-digit codes) | Kulgo v1 Standardized Material Taxonomy (20 procurement categories with canonical unit families) | [`packages/shared/src/catalogue.ts`](../packages/shared/src/catalogue.ts) |
| **Geography & Locations** | **ISO 3166-1 alpha-2** (countries), **ISO 3166-2** (subdivisions), **OGC WKT / ISO 13249-3** in WGS 84 (`EPSG:4326`) | **UN/LOCODE** (recommended for port/facility external identifiers in imports/exports) | [`packages/shared/src/network.ts`](../packages/shared/src/network.ts), [`packages/engine/src/chokepoints.ts`](../packages/engine/src/chokepoints.ts) |
| **GHG Accounting & Scope 3** | **GHG Protocol** Corporate Accounting and Reporting Standard & Corporate Value Chain (Scope 3) Standard (**Category 1** Purchased Goods & Services; **Category 4** Upstream Transportation & Distribution) | **GLEC Framework v3 / ISO 14083** (freight well-to-wheel kg CO₂e/tkm), **EXIOBASE 3.8.2** (EEIO spend factors) | [`packages/engine/src/esg.ts`](../packages/engine/src/esg.ts), [`packages/engine/src/esg-compliance.ts`](../packages/engine/src/esg-compliance.ts) |
| **ESG Data Quality** | **PCAF** Global GHG Accounting and Reporting Standard (Data Quality Scores **1–5**, where 1 = verified primary PCF/activity data and 5 = unverified spend/sector proxy) | **ISSB IFRS S1 & IFRS S2** global sustainability disclosure baseline | [`packages/shared/src/esg.ts`](../packages/shared/src/esg.ts) |
| **EU Sustainability Law** | **EU CSRD** (Directive (EU) 2022/2464) & **ESRS** (Delegated Regulation (EU) 2023/2772, notably ESRS E1), **EU CBAM** (Regulation (EU) 2023/956), **EU EUDR** (Regulation (EU) 2023/1115) | Regional compliance packs (`EU`, `UK`, `US`, `APAC`, `AFRICA`) layered atop `GLOBAL_GHG_ISSB` | [`packages/engine/src/esg-compliance.ts`](../packages/engine/src/esg-compliance.ts) |
| **Market Concentration & Risk** | **Herfindahl–Hirschman Index (HHI)** — consistent with EU Horizontal Merger Guidelines (2004/C 31/03) and US DOJ/FTC Merger Guidelines | Single Point of Failure (**SPOF**), Time-to-Survive (**TTS**), Time-to-Recover (**TTR**), Expected Annual Loss (**EAL**), Value at Risk (**VaR**) | [`packages/engine/src/hhi.ts`](../packages/engine/src/hhi.ts), [`packages/engine/src/financial-risk.ts`](../packages/engine/src/financial-risk.ts) |
| **Disruption & Sanctions Feeds** | **EU Consolidated Financial Sanctions List** (CFSP), **US OFAC SDN**, **UN Security Council Consolidated List**, **OASIS CAP 1.2** (MeteoAlarm / GDACS) | Canonical `RiskSignal` schema with provenance binding (`sourceUrls`, verbatim `evidenceQuotes`) | [`apps/api/src/intelligence/`](../apps/api/src/intelligence/) |
| **Privacy & Competition Law** | **GDPR** (Regulation (EU) 2016/679) & **Article 101 TFEU** (EU Horizontal Cooperation Guidelines restricting exchange of commercially sensitive pricing, revenue, or supplier-list data) | Kulgo's strict multi-tenant isolation & Two-Plane Training Vault | [`docs/PRIVACY_CONTRACT.md`](./PRIVACY_CONTRACT.md) |

---

## 2. Core Domain Entities & Relationships

### 2.1 Structural Supply-Network Entities

| Term (Code Symbol) | Auditable Definition | Data Classification |
| :--- | :--- | :--- |
| **Organization** (`Organization`) | A legal entity (company or enterprise) registered on Kulgo, identified by a UUID (`orgId`), optional public business registry identifier (`registryCode`, e.g. Estonian *Äriregister* code), ISO 3166-1 alpha-2 `countryCode`, and canonical NACE Rev. 2.1 `sector`. | Mixed: identity & opt-in directory metadata are `PUBLIC` (when `openToNewBuyers = true`); `annualRevenueEur`, internal Scope 1/2 figures, and workspace graphs are `TENANT_PRIVATE`. |
| **Facility** (`Facility`) | A physical operational site (factory, warehouse, port terminal, HQ, or supplier/client placeholder site) with a `FacilityRole` (`SUPPLIER`, `OWN`, `CLIENT`), geographic coordinates + OGC WKT point (`locationWkt`), `locationPrecision` (`EXACT`, `CITY`, `REGION`, `COUNTRY`), and canonical `sector`. | `TENANT_PRIVATE` (scoped strictly to `ownerOrgId`). |
| **Product** (`Product`) | A finished or intermediate output produced or sold by the tenant organization, with optional SKU, annual revenue, and gross margin used for downstream financial impact (EAL/VaR) modeling. | `TENANT_PRIVATE`. |
| **Supply Input** (`SupplyInput`) | A procured material, component, or bill-of-materials input required by a `Product`. Carries a canonical `baseUnit` / `unitFamily` (`MASS`, `VOLUME`, `COUNT`, `AREA`, `LENGTH`), optional 6-digit EU **CN code** (`cnCode`), `materialArchetype`, `materialCriticality`, and optional verified Product Carbon Footprint (`productEmissionFactorTco2ePerUnit`, `pcfVerified`). | `TENANT_PRIVATE`. |
| **Supply Lane** (`SUPPLIES_LANE`) | A directed physical logistics flow from an origin `Facility` to a destination `Facility`, carrying `transportMode` (`SEA`, `RAIL`, `ROAD`, `AIR`, `MULTIMODAL`), distance (km), transit lead time, and auto-tagged canonical `ChokepointCode` corridors. **Decoupled from commercial contracts:** physical transport lanes and commercial terms are modeled separately so multi-contract or spot-purchase flows remain auditable. | `TENANT_PRIVATE`. |
| **Contract & Contract Line** (`Contract`, `ContractLine`) | The commercial layer representing a procurement agreement (`FIXED_TERM`, `EVERGREEN`, `FRAMEWORK`, `SPOT`, or `ESTIMATE`), currency, validity window, expiry behavior (`HOLDOVER`, `AUTO_RENEW`, `AUTO_ARCHIVE`), and per-input volume/spend commitments. Drives period-window pro-rata analytics, renewal-cliff detection (`>30%` volume expiring within 90 days), and spend-based Scope 3 attribution. | `TENANT_PRIVATE` (excluded from portable network JSON exports by default). |
| **Relationship Declaration** (`RelationshipDeclaration`) | A tenant-private assertion that another entity acts as a supplier or buyer prior to mutual cryptographic/invitation verification. | `TENANT_PRIVATE`. |
| **Verified Partner Link** (`VERIFIED_PARTNER_LINK`) | A mutually consented, invitation-verified graph edge connecting a buyer's placeholder Tier-1 `Facility` (`Org A`) to a verified supplier `Organization` (`Org B`), optionally bound to a specific fulfilling facility (`fulfilledByFacilityId`) via two-sided facility reconciliation. Enables strictly server-side, cycle-safe Tier-2+ risk and Scope 3 traversal (`MAX_TRAVERSAL_DEPTH = 4`) without exposing `Org B`'s upstream topology to `Org A`. | `TENANT_PRIVATE` (server-side traversal only; outputs emitted solely as `ANONYMIZED_AGGREGATE`). |

### 2.2 Intelligence, Catalogue & Compliance Entities

| Term (Code Symbol) | Auditable Definition | Data Classification |
| :--- | :--- | :--- |
| **Risk Signal** (`RiskSignal`) | A canonical, deduplicated real-world disruption event ingested once globally ("Pull Once, Match Many") across 7 kinds (`SANCTIONS`, `GEOPOLITICAL`, `MARITIME_CHOKEPOINT`, `PORT_CONGESTION`, `CLIMATE`, `LABOR_INDUSTRIAL`, `CYBER_FINANCIAL`). Carries OGC WKT geometry (`polygonWkt`), ISO 3166-1 `affectedCountryCodes`, canonical `ChokepointCode`s, canonical NACE Rev. 2.1 `affectedSectors`, lifecycle (`PLANNED`, `ACTIVE`, `RESOLVED`), verification tier (`CONFIRMED` from authoritative structured feeds, `CORROBORATED` by ≥2 independent non-syndicated domains, or `ALLEGED` single-source), and verifiable provenance (`sourceUrls`, verbatim `evidenceQuotes`). | `PUBLIC` (global evidence plane). |
| **Chokepoint** (`ChokepointCode`) | A canonical maritime strait, canal, sea basin, or European overland freight corridor defined by an explicit WKT bounding polygon in [`CHOKEPOINT_REGISTRY`](../packages/engine/src/chokepoints.ts) (e.g., `SUEZ_CANAL`, `RED_SEA_BAB_EL_MANDEB`, `BALTIC_SEA`, `ALPINE_BRENNER_CORRIDOR`). | `PUBLIC`. |
| **Catalogue Item** (`CatalogueItem`) | A self-declared product or capability published by an opted-in supplier (`openToNewBuyers = true`), classified under [`KULGO_MATERIAL_TAXONOMY`](../packages/shared/src/catalogue.ts) (HS/CN-mapped) with optional verified PCF and certifications for the "See Alternatives" directory. | `PUBLIC` (opt-in only; never discloses existing buyers). |
| **Entity Alias** (`EntityAlias`) | A public mapping between legal names, trade names, registry codes (e.g., *Äriregister*), and HQ vs. production-site identifiers used to disambiguate public news and registry records. | `PUBLIC` (strictly public-registry entities; zero tenant-private aliases). |
| **Audit Event** (`AuditEvent`) | An immutable, org-scoped compliance log entry recording security- and governance-relevant actions (RBAC changes, partner link verification/revocation, exports, preference updates) without recording secrets or Tier-2+ partner PII. | `TENANT_PRIVATE`. |

---

## 3. Data Classification & Privacy Boundaries

Every DTO in `@kulgo/shared` enforces `.strict()` Zod validation so undeclared fields are rejected at runtime and verified by `pnpm test:privacy`:

1. **`PUBLIC` (Global Evidence Plane / Training Vault Plane A):** Official regulatory feeds, sanctions lists, weather/geospatial polygons, public business registry records, opt-in supplier directory profiles, and public-only news excerpts (`EXCERPT_ONLY` for copyrighted news; zero tenant identifiers).
2. **`TENANT_PRIVATE` (Single-Organization Workspace):** All facilities, products, inputs, lanes, contracts, unit costs, revenues, margins, and private partner declarations owned by a single `orgId`. Never readable by any other tenant.
3. **`ANONYMIZED_AGGREGATE` (Cross-Tenant Analytics & Training Vault Plane B):** Server-side computed outputs derived from `VERIFIED_PARTNER_LINK` traversal or operational feedback — e.g., anonymized regional Tier-2+ sanctions/chokepoint alerts, attributed Scope 3 Category 1 emission totals (using server-side emission intensity so supplier revenue is never disclosed), and non-invertible day-bucketed alert dismissal reason codes (respecting `allowAnonymizedTraining`).

---

## 4. Analytical & ESG Metric Definitions

| Metric | Standard / Formula | Interpretation & Audit Notes |
| :--- | :--- | :--- |
| **HHI (Supplier Concentration)** | $\text{HHI} = \sum_{i=1}^{N} s_i^2$, where $s_i \in [0, 100]$ is supplier $i$'s percentage share of an input's volume or spend (`0` to `10,000`). | `< 1,500` unconcentrated; `1,500–2,500` moderately concentrated; `> 2,500` highly concentrated (EU/US merger thresholds). Reported alongside **Coverage %** so partial data is never misrepresented as full diversification. |
| **SPOF (Single Point of Failure)** | An input, facility, or shared upstream Tier-2+ chokepoint where a single entity or corridor accounts for a critical share with no prequalified backup. | Evaluated both at Tier-1 and across diamond Tier-2+ topologies (anonymized). |
| **TTS vs. TTR** | **Time-to-Survive (TTS):** days of inventory/buffer before stockout. **Time-to-Recover (TTR):** estimated days to restore supply (probabilistic P50/P90/P95 distribution). | Financial disruption loss occurs when $\text{TTR} > \text{TTS}$. |
| **EAL & VaR** | **Expected Annual Loss (EAL):** probability-weighted annual financial impact (Low / Base / High). **Value at Risk (VaR):** tail-loss quantile under severe disruption scenarios. | All baseline corridor priors are version-stamped (`FINANCIAL_RISK_BENCHMARK_VERSION`) and explicitly labeled provisional. |
| **Scope 1 / 2 / 3 Attribution** | **Scope 1:** direct emissions. **Scope 2:** purchased electricity/heat (location- and market-based). **Scope 3 Cat. 1:** attributed strictly via (1) Product PCF (`volume × EF`), (2) server-side Economic Emission Intensity (`buyerSpend × supplierTotalTco2e / supplierRevenue`), or (3) explicit allocation / public sector proxy. **Scope 3 Cat. 4:** `distanceKm × annualTonnes × GLEC factor`. | A buyer is **never** attributed 100% of a supplier's total corporate footprint when purchasing a partial share. Every ledger line carries a **PCAF 1–5** data quality score and provenance tag. |

---

## 5. Canonical Sector Taxonomy & International Crosswalk Table

Defined programmatically in [`packages/shared/src/sector.ts`](../packages/shared/src/sector.ts). Primary anchor is **NACE Rev. 2.1** (Commission Delegated Regulation (EU) 2023/137), with full deterministic crosswalks to **NACE Rev. 2** (including the `J61–J63 → K61–K63` ICT section change and `G45 → G46/G47` trade consolidation), **EMTAK**, **ISIC Rev. 5**, **ISIC Rev. 4**, **NAICS 2022**, and **GICS**.

| Canonical `SectorCode` | Label | NACE Rev. 2.1 (EU 2025+) | NACE Rev. 2 (Legacy / EMTAK 2008) | ISIC Rev. 5 | ISIC Rev. 4 | NAICS 2022 Prefixes | GICS Prefixes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `AGRICULTURE_AND_FOOD` | Agriculture, Food & Beverages | `A01`, `A03`, `C10`, `C11`, `C12` | `A01`, `A03`, `C10`, `C11`, `C12` | `01`, `03`, `10`, `11`, `12` | `01`, `03`, `10`, `11`, `12` | `111`, `112`, `114`, `311`, `312` | `3020` |
| `WOOD_AND_FORESTRY` | Forestry, Timber & Wood Products | `A02`, `C16` | `A02`, `C16` | `02`, `16` | `02`, `16` | `113`, `321` | `151050` |
| `MINING_AND_RAW_MATERIALS` | Mining, Quarrying & Raw Minerals | `B05`–`B09` | `B05`–`B09` | `05`–`09` | `05`–`09` | `211`, `212`, `213` | `151040`, `101020` |
| `TEXTILES_AND_APPAREL` | Textiles, Apparel & Leather | `C13`, `C14`, `C15` | `C13`, `C14`, `C15` | `13`, `14`, `15` | `13`, `14`, `15` | `313`, `314`, `315`, `316` | `252030` |
| `PAPER_AND_PACKAGING` | Paper, Pulp & Packaging | `C17`, `C18` | `C17`, `C18` | `17`, `18` | `17`, `18` | `322`, `323` | `151030` |
| `REFINED_PETROLEUM_AND_FUELS` | Coke, Refined Petroleum & Fuels | `C19` | `C19` | `19` | `19` | `324` | `10102030`, `1010` |
| `CHEMICALS` | Chemicals & Chemical Products | `C20` | `C20` | `20` | `20` | `325` | `151010` |
| `PHARMACEUTICALS` | Pharmaceuticals & Life Sciences | `C21` | `C21` | `21` | `21` | `3254` | `3520` |
| `RUBBER_AND_PLASTICS` | Rubber, Plastics & Polymers | `C22` | `C22` | `22` | `22` | `326` | `15101020` |
| `MINERALS_GLASS_AND_CEMENT` | Non-Metallic Minerals, Glass & Cement | `C23` | `C23` | `23` | `23` | `327` | `151020` |
| `BASIC_METALS` | Basic Metals (Steel, Aluminum & Copper) | `C24` | `C24` | `24` | `24` | `331` | `15104010`, `15104025`, `15104050` |
| `FABRICATED_METALS` | Fabricated Metal Products & CNC Machining | `C25` | `C25` | `25` | `25` | `332` | `201060` |
| `ELECTRONICS_AND_OPTICS` | Computer, Electronic & Optical Products | `C26` | `C26` | `26` | `26` | `334` | `4520`, `4530` |
| `ELECTRICAL_EQUIPMENT_AND_BATTERIES` | Electrical Equipment, Motors & Batteries | `C27` | `C27` | `27` | `27` | `335` | `201040` |
| `MACHINERY_AND_AUTOMATION` | Machinery, Industrial Automation & Robotics | `C28`, `C33` | `C28`, `C33` | `28`, `33` | `28`, `33` | `333` | `20106020`, `2010` |
| `AUTOMOTIVE_AND_TRANSPORT_EQUIPMENT` | Automotive, Aerospace & Transport Equipment | `C29`, `C30` | `C29`, `C30` | `29`, `30` | `29`, `30` | `336` | `2510`, `201010` |
| `GENERAL_MANUFACTURING` | General & Other Manufacturing | `C31`, `C32`, `C` | `C31`, `C32`, `C` | `31`, `32` | `31`, `32` | `337`, `339` | `201050` |
| `ENERGY_AND_UTILITIES` | Electricity, Gas, Water & Waste Utilities | `D35`, `E36`–`E39` | `D35`, `E36`–`E39` | `35`–`39` | `35`–`39` | `221`, `562` | `5510` |
| `CONSTRUCTION_AND_INFRASTRUCTURE` | Construction & Civil Infrastructure | `F41`, `F42`, `F43` | `F41`, `F42`, `F43` | `41`, `42`, `43` | `41`, `42`, `43` | `236`, `237`, `238` | `201030` |
| `WHOLESALE_AND_DISTRIBUTION` | Wholesale Trade & Industrial Distribution | `G46`, `G47` | `G45`, `G46`, `G47` | `46`, `47` | `45`, `46`, `47` | `423`, `424`, `425`, `44`, `45` | `201070`, `2550` |
| `LAND_AND_RAIL_TRANSPORT` | Road, Rail & Pipeline Freight Transport | `H49` | `H49` | `49` | `49` | `482`, `484`, `486` | `203040` |
| `MARITIME_AND_WATER_TRANSPORT` | Maritime & Water Freight Transport | `H50` | `H50` | `50` | `50` | `483` | `203030` |
| `AIR_FREIGHT_AND_TRANSPORT` | Air Freight & Aviation Transport | `H51` | `H51` | `51` | `51` | `481` | `203010`, `203020` |
| `WAREHOUSING_AND_LOGISTICS` | Warehousing, Ports & Logistics Support | `H52`, `H53` | `H52`, `H53` | `52`, `53` | `52`, `53` | `488`, `492`, `493` | `2030`, `203050` |
| `ICT_AND_DIGITAL_INFRASTRUCTURE` | Telecommunications, Software & Computing Infrastructure | `K61`, `K62`, `K63` | `J61`, `J62`, `J63` | `61`, `62`, `63` | `61`, `62`, `63` | `517`, `518`, `519`, `5415` | `4510`, `5010` |
