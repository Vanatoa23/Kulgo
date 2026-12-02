export const DEFAULT_API_PORT: number;
export const DEFAULT_WEB_PORT: number;

export const DEMO_CREDENTIALS: Readonly<{
  email: string;
  password: string;
  organizationName: string;
  countryCode: string;
  sector: string;
}>;

export interface DevCliOptions {
  demo: boolean;
  db: boolean;
  open: boolean;
  help: boolean;
}

export function parseDevArgs(argv: string[]): DevCliOptions;

export function generateStrongSecret(
  encoding: "hex" | "base64url",
  numBytes: number,
): string;

export function buildLocalDevEnvContent(
  template: string,
  overrides: Record<string, string>,
): string;

export function resolvePnpmCommand(
  pnpmArgs: string[],
  runtime?: {
    platform?: NodeJS.Platform;
    execPath?: string;
    env?: NodeJS.ProcessEnv;
  },
): { command: string; args: string[] };

export function ensureLocalEnvFile(
  repoRoot: string,
  options?: { webOrigin?: string },
): { created: boolean; envPath: string };

export function extractSessionCookie(
  headers: Headers,
  cookieName?: string,
): string | null;

export interface SeedDemoWorkspaceResult {
  seeded: boolean;
  alreadyExisted: boolean;
  reason?: string;
  email: string;
  password: string;
  summary?: {
    products: number;
    facilities: number;
    lanes: number;
  };
}

export function seedDemoWorkspace(
  apiBaseUrl: string,
  fetchFn?: typeof fetch,
): Promise<SeedDemoWorkspaceResult>;
