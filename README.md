# Kulgo 🌍🔗

> *From the Estonian word "kulg" (flow, path, course) — bringing radical visibility, resilience, and ESG intelligence to global supply networks without exposing private partner relationships.*

## Stack
* **Frontend (`apps/web`):** React 19, Vite, TypeScript, Tailwind CSS v4, MapLibre GL JS, Deck.gl, React Flow
* **Backend (`apps/api`):** Hono, Node 24, TypeScript, Zod
* **Database:** ArcadeDB (Apache 2.0 multi-model graph + geospatial, private network only)
* **Shared & Analytics (`packages/shared`, `packages/engine`):** Strict Zod contracts + pure HHI, risk, and Scope 1/2/3 ESG engine

## Quickstart (Local Development)

Run **one command** in PowerShell, macOS, or Linux:

```powershell
# Fastest for testing with sample data (zero Docker, auto-installs deps,
# pre-seeds Estonia "Product X" demo account, opens http://localhost:5173):
pnpm dev:demo

# Clean zero-Docker start (in-memory API + Web UI, no pre-seeded account):
pnpm dev

# Full stack with persistent ArcadeDB in Docker (auto-creates .env,
# starts ArcadeDB, bootstraps schema, launches API + Web UI):
pnpm dev:db
```

> Pass `-- --no-open` to skip automatically opening the browser, or `pnpm dev:db -- --demo` to combine persistent ArcadeDB with the pre-seeded demo account. Press `Ctrl+C` to stop both servers cleanly.

<details>
<summary>Manual multi-terminal startup (optional)</summary>

```bash
# 1. Copy environment variables (set NODE_ENV=development, WEB_ORIGIN, SESSION_SECRET, ARCADEDB_PASSWORD)
cp .env.example .env

# 2. Start hardened ArcadeDB container
docker compose --env-file .env -f infra/docker-compose.yml up -d arcadedb

# 3. Install dependencies & bootstrap schema
pnpm install
pnpm db:bootstrap

# 4. Run API and Web in separate terminals
pnpm dev:api
pnpm dev:web
```
</details>

## Verification Commands
```bash
pnpm typecheck                       # Strict TypeScript check across all packages
pnpm build                           # Build web + verify API & packages
pnpm test                            # Run all unit and API tests
pnpm test:privacy                    # Run mandatory Tier-2+ privacy boundary test suite
pnpm --filter @kulgo/web test:e2e    # Run live Playwright browser E2E suite
pnpm --filter @kulgo/web test:e2e:map # Verify worker loading & GeoJSON rendering in dev and production
```

## Documentation
* [Product & Engineering Roadmap](docs/ROADMAP.md)
* [AI & Engineering Decision Ledger (Append-Only)](docs/AI_LEDGER.md)
* [Architecture](docs/ARCHITECTURE.md)
* [Domain Glossary & Authoritative Taxonomy](docs/DOMAIN_GLOSSARY.md)
* [Privacy Contract](docs/PRIVACY_CONTRACT.md)
* [Deployment & Operations Guide](docs/DEPLOYMENT.md)
* [Architecture Decisions](docs/DECISIONS.md)
* [Phase 2 Specifications](docs/specs/)

## Network import and export

JSON network exports are the portable format for products, inputs, facilities, lanes, and their associations. Import assigns stable organization-scoped identifiers to exported entities so partial restores can be retried. Rows without explicit facility IDs may be matched by name, kind, and country; ambiguous matches are reported. Contracts and verified partner links are not included in the network export.

CSV is a facilities-and-lanes format for spreadsheet editing; it does not include products, inputs, or lane-to-input associations. Use JSON when those associations need to be restored. Import is row-based and can partially succeed, so check the returned errors.
