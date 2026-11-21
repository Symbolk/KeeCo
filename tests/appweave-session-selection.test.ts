import { expect, it } from 'vitest';
import { readySessionSelections } from '../apps/api/src/session-catalog.js';
import type { CordisPluginDocument } from '../apps/api/src/cordis-plugin-catalog.js';

function document(packageKey: string, installationId: string): CordisPluginDocument {
  return {
    product: { sourceNamespace: packageKey, packageKey },
    context: {
      installation: 'installed',
      health: 'available',
      admission: 'session_available'
    },
    sessionExecution: {
      selection: { installationId, controlVersion: 1, operations: ['query'] }
    }
  } as CordisPluginDocument;
}

it.each(['appweave', '@keeco/bundle-appweave', '@keeco/plugins/appweave'])(
  'selects MCP when a stale %s installation is present',
  (nativeKey) => {
    const native = document(nativeKey, 'native');
    const mcp = document('appweave-mcp', 'mcp');
    const other = document('other', 'other');
    expect(readySessionSelections([native, mcp, other])).toEqual([
      mcp.sessionExecution!.selection,
      other.sessionExecution!.selection
    ]);
    expect(readySessionSelections([mcp])).toEqual([mcp.sessionExecution!.selection]);
    expect(readySessionSelections([native])).toEqual([]);
  }
);
