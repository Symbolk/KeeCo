import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createNodeProcessHost,
  InMemoryMcpIntentStore,
  McpClientRuntime,
  type ApprovedMcpConnection
} from '@keeco/protocol-mcp';

/**
 * WP09 — the fake @playwright/mcp host as a REAL stdio child, driven through
 * the production pieces: `createNodeProcessHost` (operator-approved
 * executables, exact leased environment, confirmed kill) and the platform
 * `McpClientRuntime` stateful session machinery (per-message authority
 * re-checks, intent idempotency, serialized admission). The provider's
 * contract suite therefore runs against the same trust posture a production
 * Playwright MCP connection has — local child, one connection per resource,
 * server state living inside the child.
 *
 * Why stdio and not HTTP: the modern HTTP protocol is stateless per request
 * (`createMcpHandler` builds the factory once per request), so a page state
 * machine cannot live server-side over HTTP; `serveStdio` builds it once per
 * connection — exactly the stateful owner shape. The real @playwright/mcp
 * browser server is deployed the same way.
 */

/** Page-state machine snapshot the child persists for test observation. */
export interface FixturePage {
  url: string;
  title: string;
  keys: string[];
  clicks: string[];
  uploads: Array<{ path: string; size: number }>;
  chooserOpen: boolean;
  navigations: number;
}

export const FIXTURE_EXECUTABLE_ID = 'browser-mcp-fixture';
const SERVER_PATH = fileURLToPath(new URL('./server.mjs', import.meta.url));

export async function browserMcpStdioFixture(catalog = 'normal') {
  const stateDir = await mkdtemp(join(tmpdir(), 'keeco-browser-mcp-fixture-'));
  const statePath = join(stateDir, 'state.json');
  // The production host: the fixture child is the sole operator-approved
  // executable; fixture configuration rides the LEASED environment (exactly
  // how a real stdio MCP server receives its config — never host env).
  const host = createNodeProcessHost({
    executables: {
      [FIXTURE_EXECUTABLE_ID]: { entry: process.execPath, args: [SERVER_PATH, 'stdio'] }
    }
  });
  const connection: ApprovedMcpConnection = {
    id: 'connection',
    revision: 'r1',
    installationId: 'install',
    credentialRef: null,
    transport: { kind: 'stdio', executableId: FIXTURE_EXECUTABLE_ID, isolationProfile: 'fixture' }
  };
  const runtime = new McpClientRuntime({
    authority: { authorize: async () => connection },
    credentials: {
      resolve: async () => ({
        headers: {},
        environment: { FIXTURE_STATE: statePath, FIXTURE_CATALOG: catalog },
        sensitiveValues: []
      })
    },
    store: new InMemoryMcpIntentStore(),
    host
  });
  return {
    connection,
    runtime,
    host,
    /** Children spawned / confirmed exited so far (statefulness evidence). */
    stats: () => host.stats(),
    /** Read the child's persisted page state — null until the first mutation. */
    async page(): Promise<FixturePage | null> {
      try {
        return JSON.parse(await readFile(statePath, 'utf8')) as FixturePage;
      } catch {
        return null;
      }
    },
    close: async () => {
      await rm(stateDir, { recursive: true, force: true }).catch(() => undefined);
    }
  };
}

/** Principal for activation-scope MCP invocations (composition-provided). */
export const ACTIVATION_PRINCIPAL = {
  tenantId: 'tenant',
  workspaceId: 'workspace',
  subjectId: 'interaction-node',
  subjectKind: 'service',
  source: 'trusted-local'
} as const;
