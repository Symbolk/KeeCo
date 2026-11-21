import { describe, expect, it } from 'vitest';
import { parseAgentPluginMcp } from '../packages/imports/src/local-preview/standard/mcp.js';
import { parseAgentPluginPackage } from '../packages/imports/src/local-preview/standard/package.js';
import { MCP_SCHEMA, PLUGIN_SCHEMA } from '../packages/imports/src/local-preview/standard/types.js';

const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));

describe('Agent Plugins core conformance', () => {
  it('keeps an invalid server isolated and refuses internal executable approvals in standard data', () => {
    const parsed = parseAgentPluginMcp(
      bytes({
        $schema: MCP_SCHEMA,
        mcpServers: {
          internal: { type: 'stdio', executableId: 'approved-tool', isolationProfile: 'sandbox' },
          valid: { type: 'stdio', command: 'node', args: ['${PLUGIN_ROOT}/server.js'] }
        }
      })
    );
    expect(parsed.servers.map((server) => server.name)).toEqual(['valid']);
    expect(parsed.diagnostics[0]?.path).toBe('mcp.json/internal');
  });

  it.each([undefined, '', 'release autumn'])(
    'accepts a minimal package with original version %j',
    (version) => {
      const parsed = parseAgentPluginPackage({
        market: 'agent-plugins',
        files: [
          {
            path: 'plugin.json',
            content: bytes({
              $schema: PLUGIN_SCHEMA,
              name: 'minimal',
              ...(version === undefined ? {} : { version })
            })
          }
        ]
      });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.pkg.originalVersion).toBe(version ?? null);
      expect(parsed.pkg.skills).toEqual([]);
      expect(parsed.pkg.servers).toEqual([]);
      expect(parsed.pkg.diagnostics.some((item) => item.code === 'platform_requires_semver')).toBe(
        false
      );
    }
  );
});
