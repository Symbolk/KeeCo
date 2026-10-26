import { readStyles } from '../test/readStyles';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { ASSET_SOURCE_TEXT, localizedText } from '@keeco/contracts';
import type { PluginDisplayDocument } from './display';
import { parseDisplay } from '@linkeedeck/plugin-contracts';
import type {
  InstalledPluginPackage,
  PluginCatalogItem,
  PluginOfferDetail
} from '../api/pluginMarket';
import {
  VISUAL_BASELINE,
  catalogItemToDisplay,
  executionItemToDisplay,
  installedPackageToDisplay,
  offerDetailToDisplay
} from './display';

const require = createRequire(import.meta.url);
const displaySchema = JSON.parse(
  readFileSync(
    require.resolve('@linkeedeck/plugin-contracts/schema/plugin-display.schema.json'),
    'utf8'
  )
);
const validateDisplay = new Ajv2020({ allErrors: true, strict: false }).compile(displaySchema);

const protocolDisplay = (document: PluginDisplayDocument) => ({
  ...document,
  schemaVersion: 'tlaic.plugin.display/v1',
  product: {
    ...document.product,
    name: localizedText(document.product.name, 'en-US'),
    summary: localizedText(document.product.summary, 'en-US')
  }
});
const digest = `sha256:${'ab'.repeat(32)}`;

const item: PluginCatalogItem = {
  display: {
    name: 'DSH 持久记忆',
    summary: '租户隔离的持久记忆',
    providerName: 'haitang1',
    icon: '',
    abilities: ['memory'],
    labels: {
      'plugin.key': 'community.dsh-memory',
      'plugin.release': '1.0.0',
      'plugin.release_digest': digest,
      'manifest.origin': 'third-party'
    }
  },
  latestKnown: {
    offerId: 'plugin.community.dsh-memory.harness.tool.v1.memory',
    revisionId: 'rev-1',
    digest
  },
  source: 'plugin',
  contract: 'harness.tool.v1',
  assemblyClass: 'execution_extension',
  availability: {
    offer: {
      offerId: 'plugin.community.dsh-memory.harness.tool.v1.memory',
      revisionId: 'rev-1',
      digest
    },
    status: 'available',
    sourceRevisionId: 'src-1',
    sourceRevisionDigest: digest,
    observedAt: '2026-09-16T00:00:00Z',
    reasonCode: 'ready',
    observationDigest: digest
  },
  createdAt: '2026-09-16T00:00:00Z'
};

describe('catalogItemToDisplay', () => {
  it('maps an installed offer onto the shared display document', () => {
    const document = catalogItemToDisplay(item);
    expect(validateDisplay(protocolDisplay(document))).toBe(true);
    expect(document.schemaVersion).toBe('keeco.plugin.display/v4');
    expect(document.product.name).toBe('DSH 持久记忆');
    expect(parseDisplay(protocolDisplay(document))).toEqual(protocolDisplay(document));
    expect(document.product.packageKey).toBe('community.dsh-memory');
    expect(document.product.distributionSource).toBe('community');
    expect(document.product.delivery).toBe('remote');
    expect(document.release?.catalogOnly).toBe(false);
    expect(document.release?.version).toBe('1.0.0');
    expect(document.context.installation).toBe('installed');
    expect(document.context.health).toBe('available');
    expect(document.actions.some((action) => action.code === 'install')).toBe(false);
  });

  it('does not treat a system offer digest as a community release', () => {
    const bundled = catalogItemToDisplay({
      ...item,
      source: 'system',
      display: {
        ...item.display,
        providerName: 'KeeCo',
        labels: {}
      }
    });
    expect(bundled.product.distributionSource).toBe('bundled');
    expect(bundled.product.delivery).toBe('builtin-static');
    expect(bundled.release?.catalogOnly).toBe(true);
    expect(bundled.release?.version.startsWith('platform.')).toBe(true);
  });
});

describe('installedPackageToDisplay', () => {
  it('keeps an active lease with a missing dependency unavailable and prevents re-enabling it', () => {
    const plugin: InstalledPluginPackage = {
      installationHandle: 'installation-1',
      operationHandle: 'operation-1',
      scope: { kind: 'tenant', tenantHandle: 'tenant-1' },
      installationState: 'installed_disabled',
      pluginKey: 'community.consumer',
      pluginVersion: '1.0.0',
      name: 'Consumer',
      displayName: 'Consumer',
      developer: { name: 'Acme' },
      pluginCount: 1,
      manifest: {},
      manifestDigest: digest,
      evidence: { releaseHandle: 'release-1' },
      activation: {
        status: 'unavailable',
        recordedState: 'active',
        unavailableReason: 'plugin_dependency_inactive',
        unavailableDependency: 'community/acme.base',
        plugins: []
      },
      createdBy: 'actor-1',
      createdAt: '2026-09-16T00:00:00Z'
    };
    const document = installedPackageToDisplay(plugin);
    expect(
      installedPackageToDisplay({ ...plugin, name: 'package-key', displayName: '用户名称' }).product
        .name
    ).toBe('package-key');
    const projected = {
      ...plugin,
      name: 'English name',
      displayName: '旧名称',
      [ASSET_SOURCE_TEXT]: {
        name: '中文名称',
        i18n: {
          defaultLocale: 'zh-CN',
          translations: { 'zh-CN': { name: '中文名称' }, en: { name: 'English name' } }
        }
      }
    };
    expect(installedPackageToDisplay(projected).product.name).toBe('中文名称');
    expect(installedPackageToDisplay(projected).product.i18n?.translations.en?.name).toBe(
      'English name'
    );
    expect(validateDisplay(protocolDisplay(document)), JSON.stringify(validateDisplay.errors)).toBe(
      true
    );
    expect(document.context.health).toBe('unavailable');
    expect(document.actions.find((action) => action.code === 'enable')).toEqual({
      code: 'enable',
      executable: false,
      blockers: ['plugin-dependency-unavailable']
    });
  });
});

describe('offerDetailToDisplay', () => {
  it('copies the exact interface protocol from the offer revision', () => {
    const detail: PluginOfferDetail = {
      offer: {
        schemaVersion: 'plugin-market/v1',
        ref: item.latestKnown,
        source: 'plugin',
        visibility: { scope: 'tenant', tenantId: 'tenant-1' },
        contract: 'harness.tool.v1',
        assemblyClass: 'execution_extension',
        display: item.display,
        interface: {
          protocol: 'mcp',
          interfaceSchemaDigest: digest,
          allowedOperations: ['memory_read', 'memory_add']
        },
        binding: {
          bindingId: 'binding-1',
          authority: { kind: 'plugin', scopeId: 'tenant-1', grantId: 'grant-1' },
          resourceRef: 'resource-1',
          sourceRevisionId: 'src-1',
          sourceRevisionDigest: digest,
          configurationDigest: digest,
          permissionProfileRef: 'profile-1'
        },
        provider: {
          authorityKind: 'plugin',
          scopeId: 'tenant-1',
          id: 'provider-1',
          revisionId: 'rev-1',
          revisionDigest: digest
        },
        contributions: [],
        dependencies: []
      },
      availability: item.availability,
      createdAt: item.createdAt
    };
    const document = offerDetailToDisplay(detail);
    expect(document.release?.protocol).toBe('mcp');
    expect(document.release?.permissionSummary).toEqual(['memory_read', 'memory_add']);
  });
});

describe('executionItemToDisplay', () => {
  it('maps a selector catalog item onto the shared display document', () => {
    const document = executionItemToDisplay({
      id: 'plugin-1',
      packageKey: 'community.dsh-memory',
      pluginKey: 'memory',
      contract: 'harness.tool.v1',
      category: 'tool',
      name: 'DSH 持久记忆',
      summary: '租户隔离的持久记忆',
      providerName: 'haitang1',
      availability: 'ready',
      configurationRequired: false,
      configurationStatus: 'not_required',
      selectable: true,
      removable: true,
      abilities: [{ id: 'memory_read', kind: 'tool' }],
      surfaces: []
    });
    expect(document.product.packageKey).toBe('community.dsh-memory');
    expect(document.context.kind).toBe('selector');
    expect(document.release?.catalogOnly).toBe(true);
    expect(document.actions.some((action) => action.code === 'manage' && action.executable)).toBe(
      true
    );
  });
});

describe('plugin-display schema', () => {
  it('accepts mapped documents and the published example', () => {
    const example = JSON.parse(
      readFileSync(
        require.resolve('@linkeedeck/plugin-contracts/schema/examples/display.enterprise.v1.json'),
        'utf8'
      )
    );
    expect(validateDisplay(example)).toBe(true);
    expect(parseDisplay(example).product.packageKey).toBe('community.dsh-memory');
    for (const document of [
      catalogItemToDisplay(item),
      executionItemToDisplay({
        id: 'plugin-1',
        packageKey: 'community.dsh-memory',
        pluginKey: 'memory',
        contract: 'harness.tool.v1',
        category: 'tool',
        name: 'DSH 持久记忆',
        summary: '租户隔离的持久记忆',
        providerName: 'haitang1',
        availability: 'ready',
        configurationRequired: false,
        configurationStatus: 'not_required',
        selectable: true,
        removable: true,
        abilities: [{ id: 'memory_read', kind: 'tool' }],
        surfaces: []
      })
    ]) {
      expect(
        validateDisplay(protocolDisplay(document)),
        JSON.stringify(validateDisplay.errors)
      ).toBe(true);
      expect(parseDisplay(protocolDisplay(document)).schemaVersion).toBe('tlaic.plugin.display/v1');
    }
  });
});

describe('VISUAL_BASELINE', () => {
  it('keeps desktop and narrow measurements in the shared Community stylesheet', () => {
    const css =
      readStyles(new URL(import.meta.resolve('@linkeedeck/plugin-ui/style.css'))) +
      readStyles(join(dirname(fileURLToPath(import.meta.url)), 'plugin-ui.css'));
    expect(css).toContain(`min-height: ${VISUAL_BASELINE.desktop.cardMinHeight}px`);
    expect(css).toContain(`padding: ${VISUAL_BASELINE.desktop.cardPadding}px`);
    expect(css).toContain(`--lk-radius: ${VISUAL_BASELINE.desktop.cardRadius}px`);
    expect(css).toContain(`repeat(${VISUAL_BASELINE.desktop.listColumns}, minmax(0, 1fr))`);
    expect(css).toContain(`@media (max-width: ${VISUAL_BASELINE.narrow.detailBreakpoint}px)`);
    expect(css).toContain(`@media (max-width: ${VISUAL_BASELINE.narrow.listBreakpoint}px)`);
    expect(css).toContain("[data-viewport='narrow'] .lk-list");
    expect(css).toContain("[data-viewport='narrow'] .lk-layout");
  });
});
