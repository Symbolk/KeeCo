import { expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { BoundTool } from '@keeco/agent-runtime';
import {
  enterpriseToolCapabilities,
  enterpriseCapabilityProvided
} from '../apps/api/src/enterprise-resource-provenance.js';

it('distinguishes enterprise capability sources from mere enterprise membership', () => {
  const contexts = [
    { tenantId: 'personal', kind: 'personal' },
    { tenantId: 'company', kind: 'organization' }
  ];
  expect(enterpriseCapabilityProvided({ domain: '知识' }, contexts)).toBe(false);
  expect(enterpriseCapabilityProvided({ domain: '通讯录' }, contexts)).toBe(true);
  expect(enterpriseCapabilityProvided({ domain: '通讯录' }, contexts.slice(0, 1))).toBe(false);
  expect(enterpriseCapabilityProvided({ domain: '文件', tenantId: 'personal' }, contexts)).toBe(
    false
  );
  expect(enterpriseCapabilityProvided({ domain: '文件', tenantId: 'company' }, contexts)).toBe(
    true
  );
  expect(
    enterpriseCapabilityProvided({ domain: '文件', tenantId: 'another-company' }, contexts)
  ).toBe(false);
  expect(
    enterpriseCapabilityProvided(
      {
        domain: 'MCP',
        instances: [{ scope: { tenantId: 'personal' } }, { scope: { tenantId: 'company' } }]
      },
      contexts
    )
  ).toBe(true);
  expect(
    enterpriseCapabilityProvided(
      { domain: 'MCP', instances: [{ scope: { tenantId: 'personal' } }] },
      contexts
    )
  ).toBe(false);
});

it('marks only the installed enterprise resource and organization connectors', async () => {
  const query = vi.fn(async (_sql: string, _params: unknown[]) => ({
    rows: [{ id: 'organization-installation' }]
  }));
  const base = { capabilityVersion: '1', operations: [], plugin: null };
  const tools: BoundTool[] = [
    { ...base, capability: 'builtin' },
    {
      ...base,
      capability: 'company-tool',
      sessionPlugin: {
        installationId: 'organization-installation',
        controlVersion: 1,
        operations: []
      }
    },
    {
      ...base,
      capability: 'personal-tool',
      sessionPlugin: { installationId: 'personal-installation', controlVersion: 1, operations: [] }
    },
    {
      ...base,
      capability: 'personal-connector',
      connector: {
        connectorId: 'c',
        connectionId: 'personal',
        ownerAccountId: 'a',
        visibility: 'personal',
        accountLabel: 'Personal',
        grantedOperations: []
      }
    },
    {
      ...base,
      capability: 'company-connector',
      connector: {
        connectorId: 'c',
        connectionId: 'company',
        ownerAccountId: 'a',
        visibility: 'organization',
        accountLabel: 'Company',
        grantedOperations: []
      }
    }
  ];
  expect(
    await enterpriseToolCapabilities({ query } as unknown as Pick<Pool, 'query'>, tools)
  ).toEqual(['company-tool', 'company-connector']);
  expect(query).toHaveBeenCalledTimes(1);
  expect(query.mock.calls[0]?.[1]).toEqual([
    ['organization-installation', 'personal-installation']
  ]);
});
