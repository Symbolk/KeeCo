import { describe, expect, it } from 'vitest';
import { buildCenterNavigation, buildTenantNavigation } from './navigation';
import { buildAdminDocsHref, resolveAdminDocsHref } from './docsNavigation';

describe('admin documentation navigation', () => {
  it('maps every center navigation item to its platform document', () => {
    const hrefs = Object.fromEntries(
      buildCenterNavigation().map((item) => [item.key, buildAdminDocsHref(item)])
    );

    expect(hrefs).toEqual({
      overview: '/docs/platform/workbench/overview',
      risks: '/docs/platform/workbench/risks',
      instances: '/docs/platform/operations/instances',
      sandboxes: '/docs/platform/operations/sandboxes',
      capacity: '/docs/platform/operations/capacity',
      observability: '/docs/platform/operations/observability',
      'runtime-events': '/docs/platform/operations/runtime-events',
      usage: '/docs/platform/governance/usage',
      tenants: '/docs/platform/workbench/workspaces',
      audit: '/docs/platform/security/audit',
      'model-specs': '/docs/platform/ai-resources/model-specs',
      branding: '/docs/platform/settings/branding',
      'login-hosts': '/docs/platform/settings/login-hosts'
    });
  });

  it('maps every workspace navigation item to its admin document', () => {
    const hrefs = Object.fromEntries(
      buildTenantNavigation('workspace-1').map((item) => [item.key, buildAdminDocsHref(item)])
    );

    const logicalHrefs = {
      overview: '/docs/admin/workbench/overview',
      endpoints: '/docs/admin/ai-resources/endpoints',
      models: '/docs/admin/ai-resources/models',
      tags: '/docs/admin/infrastructure/tags',
      'agent-center': '/docs/admin/agent-apps/agent-center',
      workflows: '/docs/admin/agent-apps/workflows',
      'agent-runtime-observability': '/docs/admin/agent-apps/agent-runtime-observability',
      'session-monitor': '/docs/admin/agent-apps/agent-runtime-observability',
      plugins: '/docs/admin/agent-apps/plugins',
      skills: '/docs/admin/agent-apps/skills',
      websearch: '/docs/admin/agent-apps/websearch',
      users: '/docs/admin/organization/users',
      'login-events': '/docs/admin/organization/login-events',
      teams: '/docs/admin/organization/teams',
      'enterprise-integration': '/docs/admin/organization/enterprise-auth',
      traces: '/docs/admin/ai-resources/traces',
      'speech-recognition': '/docs/admin/ai-resources/speech-recognition',
      'gateway-security': '/docs/admin/ai-resources/gateway-security',
      usage: '/docs/admin/governance/usage',
      'default-password': '/docs/admin/organization/default-password',
      'exchange-rates': '/docs/admin/governance/exchange-rates',
      audit: '/docs/admin/security/audit',
      risks: '/docs/admin/workbench/risks',
      instances: '/docs/admin/operations/instances',
      'interaction-ops': '/docs/admin/operations/interaction-ops',
      sandboxes: '/docs/admin/operations/sandboxes',
      capacity: '/docs/admin/operations/capacity',
      observability: '/docs/admin/operations/observability',
      'runtime-events': '/docs/admin/operations/runtime-events',
      quotas: '/docs/admin/governance/quotas',
      'capability-policies': '/docs/admin/security/capability-policies',
      'computer-use-guide': '/docs/admin/operations/computer-use-guide',
      'interaction-devices': '/docs/admin/organization/interaction-devices',
      'interaction-endpoints': '/docs/admin/organization/interaction-endpoints',
      'node-pairing': '/docs/admin/organization/node-pairing'
    };
    expect(hrefs).toEqual(
      Object.fromEntries(
        Object.entries(logicalHrefs).map(([key, href]) => [key, `${href}?tid=workspace-1`])
      )
    );
  });

  it('links the non-menu runtime policy page to its owned document', () => {
    expect(
      resolveAdminDocsHref('/tenant/runtime-policy', buildTenantNavigation('workspace-1')[0])
    ).toBe('/docs/admin/operations/sandboxes?tid=workspace-1');
  });
});
