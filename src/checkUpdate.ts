/**
 * Manual-only `check-update` helper.
 *
 * Never runs in the background or during any other command. Network requests
 * occur strictly when `checkForUpdate` is explicitly invoked.
 *
 * @packageDocumentation
 */

/** Result of a manual npm registry version check. */
export interface CheckUpdateResult {
  /** Package name checked. */
  packageName: string;
  /** Currently installed version. */
  currentVersion: string;
  /** Latest version reported by the registry, or null if unavailable. */
  latestVersion: string | null;
  /** True when `latestVersion` is strictly newer than `currentVersion`. */
  updateAvailable: boolean;
  /** Optional error message if the registry check failed. */
  error?: string;
}

/** Injectable fetch signature for deterministic offline testing. */
export type RegistryFetcher = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

function parseSemver(version: string): readonly [number, number, number] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!m?.[1] || !m[2] || !m[3]) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Compare two `X.Y.Z` semver strings; returns 1 if `a > b`, -1 if `a < b`, 0 if equal. */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    const av = pa[i] ?? 0;
    const bv = pb[i] ?? 0;
    if (av !== bv) return av > bv ? 1 : -1;
  }
  return 0;
}

/** Explicitly query the npm registry for the latest published version of `sovereign-rag`. */
export async function checkForUpdate(
  currentVersion: string,
  options: { packageName?: string; fetcher?: RegistryFetcher } = {},
): Promise<CheckUpdateResult> {
  const packageName = options.packageName ?? "sovereign-rag";
  const fetcher: RegistryFetcher =
    options.fetcher ??
    (async (url: string): Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }> => {
      const resp = await fetch(url, {
        headers: { Accept: "application/vnd.npm.install-v1+json" },
        signal: AbortSignal.timeout(5000),
      });
      return { ok: resp.ok, status: resp.status, json: () => resp.json() };
    });

  try {
    const resp = await fetcher(`https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`);
    if (!resp.ok) {
      return {
        packageName,
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        error: `registry returned HTTP ${String(resp.status)}`,
      };
    }
    const body = (await resp.json()) as Record<string, unknown>;
    const latest = typeof body["version"] === "string" ? body["version"] : null;
    return {
      packageName,
      currentVersion,
      latestVersion: latest,
      updateAvailable: latest !== null && compareSemver(latest, currentVersion) > 0,
    };
  } catch (err) {
    return {
      packageName,
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
