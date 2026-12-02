import {
  KULGO_SECTOR_TAXONOMY,
  LoginInputSchema,
  RegisterInputSchema,
  type AuthMeResponse,
} from "@kulgo/shared";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Globe2,
  Loader2,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { ApiError, login, register } from "../lib/api.js";
import { CountrySelect } from "./CountrySelect.js";
import { ThemeSwitcher } from "./ThemeSwitcher.js";

export interface AuthViewProps {
  onAuthenticated: (session: AuthMeResponse) => void;
}

type AuthTab = "login" | "register";

const OTHER_SECTOR_VALUE = "__OTHER__";
const DEFAULT_SECTOR_LABEL =
  KULGO_SECTOR_TAXONOMY.find((s) => s.code === "GENERAL_MANUFACTURING")
    ?.label ?? "General & Other Manufacturing";

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const [tab, setTab] = useState<AuthTab>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [organizationName, setOrganizationName] = useState("");
  const [countryCode, setCountryCode] = useState("EE");
  const [sectorChoice, setSectorChoice] = useState(DEFAULT_SECTOR_LABEL);
  const [customSector, setCustomSector] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const switchTab = (nextTab: AuthTab) => {
    setTab(nextTab);
    setError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (tab === "login") {
      const parsed = LoginInputSchema.safeParse({
        email: email.trim(),
        password,
      });
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        setError(firstIssue?.message ?? "Please enter a valid email and password.");
        return;
      }

      setSubmitting(true);
      try {
        const session = await login(parsed.data);
        onAuthenticated(session);
      } catch (err) {
        if (err instanceof ApiError) {
          setError(err.message);
        } else {
          setError("Unable to sign in. Check that the Kulgo API is running.");
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const resolvedSector =
      sectorChoice === OTHER_SECTOR_VALUE
        ? customSector.trim()
        : sectorChoice.trim();

    const parsed = RegisterInputSchema.safeParse({
      email: email.trim(),
      password,
      organizationName: organizationName.trim(),
      countryCode: countryCode.trim().toUpperCase(),
      sector: resolvedSector,
    });

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      setError(
        firstIssue?.message ?? "Please complete all required organization fields.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const session = await register(parsed.data);
      onAuthenticated(session);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Unable to create account. Check that the Kulgo API is running.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F5F3] text-[#11181C] dark:bg-slate-950 dark:text-slate-100 flex flex-col justify-center px-4 py-10 relative overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(4,120,87,0.08),transparent_45%),radial-gradient(circle_at_bottom_left,rgba(14,165,233,0.06),transparent_45%)] dark:bg-[radial-gradient(circle_at_top_right,rgba(16,185,129,0.12),transparent_45%),radial-gradient(circle_at_bottom_left,rgba(14,165,233,0.08),transparent_45%)]"
      />

      <div className="absolute top-4 right-4 z-10 w-28">
        <ThemeSwitcher variant="compact" testIdPrefix="auth-theme" />
      </div>

      <div className="relative w-full max-w-md mx-auto space-y-6">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="h-11 w-11 rounded-xl bg-[#E6F4EF] border border-[#B3DFD0] text-[#047857] dark:bg-emerald-500/15 dark:border-emerald-500/30 dark:text-emerald-400 flex items-center justify-center shadow-sm dark:shadow-lg dark:shadow-emerald-950/50">
            <Globe2 className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#11181C] dark:text-white">
              Kulgo
            </h1>
            <p className="text-sm text-[#59656C] dark:text-slate-400 mt-0.5">
              Privacy-first supply chain mapping &amp; resilience
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E5E1] bg-white shadow-xl shadow-black/5 dark:border-slate-800/90 dark:bg-slate-900/90 backdrop-blur-sm dark:shadow-2xl dark:shadow-black/50 p-6 space-y-5">
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 rounded-xl bg-[#ECEEEB] p-1 border border-[#E2E5E1] dark:bg-slate-950/80 dark:border-slate-800/80"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "login"}
              onClick={() => switchTab("login")}
              className={`py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                tab === "login"
                  ? "bg-white text-[#11181C] shadow-sm dark:bg-slate-800 dark:text-white"
                  : "text-[#59656C] hover:text-[#11181C] dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "register"}
              onClick={() => switchTab("register")}
              className={`py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                tab === "register"
                  ? "bg-white text-[#11181C] shadow-sm dark:bg-slate-800 dark:text-white"
                  : "text-[#59656C] hover:text-[#11181C] dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              Create Workspace
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-[#F6C8C4] bg-[#FDF2F2] text-[#B42318] dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200 px-3.5 py-2.5 text-sm"
            >
              <AlertCircle className="h-4 w-4 text-[#B42318] dark:text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium uppercase tracking-wider text-[#59656C] dark:text-slate-400"
              >
                Work Email
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ops@nordic-mfg.ee"
                className="w-full rounded-xl border border-[#C7CDC5] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#11181C] placeholder-[#59656C]/70 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-[#047857]/20 dark:border-slate-800 dark:bg-slate-950/90 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:border-emerald-500/60 dark:focus:ring-emerald-500/20"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-medium uppercase tracking-wider text-[#59656C] dark:text-slate-400"
                >
                  Password
                </label>
                {tab === "register" && (
                  <span className="text-[11px] text-[#59656C] dark:text-slate-500">
                    Min 10 characters
                  </span>
                )}
              </div>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={
                    tab === "login" ? "current-password" : "new-password"
                  }
                  required
                  minLength={tab === "register" ? 10 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full rounded-xl border border-[#C7CDC5] bg-[#F9FAF8] pl-3.5 pr-10 py-2.5 text-sm text-[#11181C] placeholder-[#59656C]/70 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-[#047857]/20 dark:border-slate-800 dark:bg-slate-950/90 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:border-emerald-500/60 dark:focus:ring-emerald-500/20"
                />
                <button
                  type="button"
                  data-testid="toggle-password-visibility"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-[#59656C] hover:text-[#11181C] dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {tab === "register" && (
              <>
                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-org-name"
                    className="block text-xs font-medium uppercase tracking-wider text-[#59656C] dark:text-slate-400"
                  >
                    Organization Name
                  </label>
                  <input
                    id="auth-org-name"
                    type="text"
                    required
                    value={organizationName}
                    onChange={(e) => setOrganizationName(e.target.value)}
                    placeholder="Baltic Precision OÜ"
                    className="w-full rounded-xl border border-[#C7CDC5] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#11181C] placeholder-[#59656C]/70 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-[#047857]/20 dark:border-slate-800 dark:bg-slate-950/90 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:border-emerald-500/60 dark:focus:ring-emerald-500/20"
                  />
                </div>

                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="auth-country"
                      className="block text-xs font-medium uppercase tracking-wider text-[#59656C] dark:text-slate-400"
                    >
                      Country
                    </label>
                    <CountrySelect
                      id="auth-country"
                      value={countryCode}
                      onChange={setCountryCode}
                      required
                      className="w-full rounded-xl border border-[#C7CDC5] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#11181C] focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-[#047857]/20 dark:border-slate-800 dark:bg-slate-950/90 dark:text-slate-100 dark:focus:border-emerald-500/60 dark:focus:ring-emerald-500/20"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="auth-sector"
                      className="block text-xs font-medium uppercase tracking-wider text-[#59656C] dark:text-slate-400"
                    >
                      Sector
                    </label>
                    <select
                      id="auth-sector"
                      required
                      value={sectorChoice}
                      onChange={(e) => setSectorChoice(e.target.value)}
                      className="w-full rounded-xl border border-[#C7CDC5] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#11181C] focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-[#047857]/20 dark:border-slate-800 dark:bg-slate-950/90 dark:text-slate-100 dark:focus:border-emerald-500/60 dark:focus:ring-emerald-500/20"
                    >
                      {KULGO_SECTOR_TAXONOMY.map((s) => (
                        <option key={s.code} value={s.label}>
                          {s.label}
                        </option>
                      ))}
                      <option value={OTHER_SECTOR_VALUE}>
                        Other (specify)
                      </option>
                    </select>
                  </div>

                  {sectorChoice === OTHER_SECTOR_VALUE && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="auth-sector-other"
                        className="block text-xs font-medium uppercase tracking-wider text-[#59656C] dark:text-slate-400"
                      >
                        Specify Sector
                      </label>
                      <input
                        id="auth-sector-other"
                        type="text"
                        required
                        value={customSector}
                        onChange={(e) => setCustomSector(e.target.value)}
                        placeholder="e.g., Dairy Processing & Cold Chain"
                        className="w-full rounded-xl border border-[#C7CDC5] bg-[#F9FAF8] px-3.5 py-2.5 text-sm text-[#11181C] placeholder-[#59656C]/70 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-[#047857]/20 dark:border-slate-800 dark:bg-slate-950/90 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:border-emerald-500/60 dark:focus:ring-emerald-500/20"
                      />
                    </div>
                  )}
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#047857] hover:bg-[#065F46] text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-slate-950 disabled:opacity-60 disabled:cursor-not-allowed font-semibold text-sm py-2.5 px-4 transition-colors cursor-pointer shadow-md shadow-[#047857]/15 dark:shadow-lg dark:shadow-emerald-500/15"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>
                    {tab === "login"
                      ? "Signing in..."
                      : "Creating workspace..."}
                  </span>
                </>
              ) : (
                <>
                  <span>
                    {tab === "login"
                      ? "Sign In to Workspace"
                      : "Create Private Workspace"}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          <div className="pt-3 border-t border-[#E2E5E1] dark:border-slate-800/80 flex items-center justify-between text-[11px] text-[#59656C] dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-[#047857] dark:text-emerald-400" />
              Org-isolated private graph
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-[#59656C] dark:text-slate-500" />
              Encrypted sessions
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
