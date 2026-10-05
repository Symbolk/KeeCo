import { describe, expect, it } from 'vitest';
import { bundledPluginCatalog } from '../apps/api/src/bundled-plugin-catalog.js';
import {
  cordisSessionItems,
  cordisAgentItems,
  cordisSealedItems,
  cordisInstalledPackage
} from '../apps/api/src/cordis-plugin-views.js';
import type { AgentPluginView } from '@keeco/agent-platform';
import {
  OFFICE_PACKAGE_KEY,
  OFFICE_PACKAGE_VERSION
} from '../apps/api/src/first-party-office-package.js';
const documents = bundledPluginCatalog([
  { id: 'keeco-account-identity', name: '@keeco/identity', active: true },
  { id: 'keeco-office', name: '@keeco/office', active: true }
]);
const office: AgentPluginView = {
  installationHandle: 'office-installation',
  packageKey: OFFICE_PACKAGE_KEY,
  packageVersion: OFFICE_PACKAGE_VERSION,
  pluginKey: OFFICE_PACKAGE_KEY,
  displayName: 'Office',
  description: '',
  projectionDigest: 'sha256:' + 'a'.repeat(64),
  policyReceiptDigest: 'sha256:' + 'b'.repeat(64),
  componentKey: 'office',
  componentKind: 'builtin',
  definitionRevisionDigest: 'sha256:' + 'c'.repeat(64),
  interfaceSchemaDigest: 'sha256:' + 'd'.repeat(64),
  operations: ['inspect'],
  protocol: 'builtin'
};
describe('Cordis plugin surfaces share ownership and preserve distinct execution facts', () => {
  it('shows infrastructure without inventing an execution grant, and Office with its exact installed projection', () => {
    const items = cordisSessionItems(documents, [office]);
    expect(items[0]).toMatchObject({
      id: 'cordis:bundled:identity',
      selectable: false,
      removable: false,
      abilities: []
    });
    expect(items[1]).toMatchObject({
      id: OFFICE_PACKAGE_KEY,
      cordisIdentity: 'cordis:bundled:office',
      selectable: true,
      installationHandle: office.installationHandle
    });
    const agent = cordisAgentItems(documents, [office]);
    expect(agent[0]).toMatchObject({ selectable: false, projectionDigest: '', operations: [] });
    expect(agent[1]).toMatchObject({ selectable: true, projectionDigest: office.projectionDigest });
  });
  it('does not advertise a protocol record as a Cordis plugin or executable core Fiber', () => {
    const mcp = { ...office, pluginKey: 'identity', protocol: 'mcp' as const };
    expect(cordisSessionItems(documents, [mcp]).every((item) => !item.selectable)).toBe(true);
    expect(cordisAgentItems(documents, [mcp]).every((item) => !item.selectable)).toBe(true);
  });
  it('retains the historical sealed installation without adding current infrastructure to its closure', () => {
    const sealed = cordisSealedItems(
      [
        {
          id: 'historical-office',
          installationHandle: 'old-installation',
          packageKey: 'keeco.office',
          configurationRevision: 'old-digest'
        }
      ],
      cordisSessionItems(documents, [office])
    );
    expect(sealed).toHaveLength(1);
    expect(sealed[0]).toMatchObject({
      id: 'historical-office',
      installationHandle: 'old-installation',
      configurationRevision: 'old-digest',
      name: 'Office',
      selectable: false
    });
    expect(sealed[0]?.cordisIdentity).toBe('cordis:bundled:office');
  });
  it('marks installed composition views as managed and creates no activation lease or control digest', () => {
    const item = cordisInstalledPackage(documents[0]!, 'tenant');
    expect(item).toMatchObject({
      managedBy: 'composition',
      installationHandle: 'cordis:bundled:identity',
      activation: { status: 'active' }
    });
    expect(item.activation).not.toHaveProperty('leaseHandle');
    expect(item.evidence).not.toHaveProperty('installationControlDigest');
  });
});
