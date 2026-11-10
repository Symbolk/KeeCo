import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { describe } from 'vitest';

/**
 * Opt-in gate for the REAL @playwright/mcp verification suite (Browser Use
 * ④-3). The real server is NOT a repository dependency — it is a pinned
 * registry reference (scripts/interaction/driver-manifest.json, 0.0.83,
 * status "reference-only") installed into an isolated gitignored spike
 * directory. This marker file points the suite at that install; without it
 * the suite skips silently, exactly like the pg suites without
 * .local/test-database.yaml. Nothing here is a claim about production
 * adoption — only about verified compatibility.
 *
 * Marker shape (.local/real-playwright-mcp.json):
 * {
 *   "cliPath": ".local/spikes/wp09-mcp-real/node_modules/@playwright/mcp/cli.js",
 *   "chromiumPath": "~/Library/Caches/ms-playwright/chromium-1248/…/Google Chrome for Testing",
 *   "version": "0.0.83"
 * }
 * `~` expands; relative paths resolve against the repository root.
 */
export const REAL_MCP_MARKER = resolve('.local/real-playwright-mcp.json');
export const realMcpConfigured = existsSync(REAL_MCP_MARKER);

export const describeRealMcp: typeof describe = (
  realMcpConfigured ? describe : describe.skip
) as typeof describe;

export interface RealMcpConfig {
  readonly cliPath: string;
  readonly chromiumPath: string;
  readonly version: string;
}

export function readRealMcpConfig(): RealMcpConfig {
  const parsed = JSON.parse(readFileSync(REAL_MCP_MARKER, 'utf8')) as {
    cliPath?: unknown;
    chromiumPath?: unknown;
    version?: unknown;
  };
  if (typeof parsed.cliPath !== 'string' || typeof parsed.chromiumPath !== 'string')
    throw new Error(`${REAL_MCP_MARKER} must carry string cliPath and chromiumPath`);
  return {
    cliPath: expand(parsed.cliPath),
    chromiumPath: expand(parsed.chromiumPath),
    version: typeof parsed.version === 'string' ? parsed.version : '0.0.83'
  };
}

function expand(path: string): string {
  // `~/rest` must lose the WHOLE prefix before joining — slicing off only
  // the tilde leaves `/rest`, an absolute path that resolve() then keeps
  // verbatim (the ④-3 gate hit this: the chromium lease resolved to
  // /Library/Caches/… instead of $HOME/Library/Caches/…).
  const tilde = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
  return isAbsolute(tilde) ? tilde : resolve(tilde);
}
