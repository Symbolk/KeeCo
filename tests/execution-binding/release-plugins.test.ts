import {
  type PluginInstallationView,
  type PluginPackageView,
  type ReleaseConfigurationView,
  type ReleaseSpecView
} from '@keeco/agent-runtime';
import { describe, expect, it } from 'vitest';
import {
  AGENT_IDS,
  bindingOf,
  claimRun,
  makeAuthority,
  PLATFORM_REQUIREMENTS,
  PLUGIN,
  pluginCapability,
  pluginInstallation,
  pluginPackage,
  refusalOf,
  releaseView,
  submit
} from './fixtures.js';
describe('execution-binding release: release-plugins', () => {
  it('seals plugin tool facts under plugin.<key> with exactly the spec operations', async () => {
    const spec: ReleaseSpecView = {
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [
        {
          id: PLUGIN.bindingId,
          pluginDependencyId: PLUGIN.dependencyId,
          operations: ['search.query']
        }
      ],
      dependencyRequirements: [
        { id: PLUGIN.dependencyId, kind: 'plugin', revisionDigest: PLUGIN.definitionDigest }
      ]
    };
    const fixture = makeAuthority({
      release: releaseView({
        spec,
        configuration: {
          models: [],
          skills: [],
          plugins: [
            {
              dependencyId: PLUGIN.dependencyId,
              pluginKey: PLUGIN.packageKey,
              definitionRevisionDigest: PLUGIN.definitionDigest,
              allowedOperations: ['search.query', 'extra.op']
            }
          ]
        }
      })
    });
    fixture.target.register(pluginCapability);
    fixture.state.packages.push(pluginPackage());
    fixture.state.installations.push(pluginInstallation());
    const binding = bindingOf(
      await submit(fixture, {
        agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
      })
    );
    expect(binding.tools).toEqual([
      {
        capability: `plugin.${PLUGIN.packageKey}`,
        // Round-5 rule: the capability version is the TARGET DECLARATION's
        // version (pluginCapability declares 0.0.1), never the package pin's
        // 1.4.2 — the pin keeps its own packageVersion below.
        capabilityVersion: pluginCapability.version,
        plugin: {
          installationId: PLUGIN.installationId,
          installationControlVersion: 2,
          packageKey: PLUGIN.packageKey,
          packageVersion: PLUGIN.version,
          packageDigest: PLUGIN.packageDigest
        },
        operations: ['search.query'],
        // B03: the sealed schema digest (input schema pin) rides with the
        // tool fact — deterministic per the declared schema.
        schemaDigest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/)
      }
    ]);
  });

  it('refuses spec operations outside the resolved grant', async () => {
    const spec: ReleaseSpecView = {
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [
        {
          id: PLUGIN.bindingId,
          pluginDependencyId: PLUGIN.dependencyId,
          operations: ['search.query', 'fs.write']
        }
      ],
      dependencyRequirements: [
        { id: PLUGIN.dependencyId, kind: 'plugin', revisionDigest: PLUGIN.definitionDigest }
      ]
    };
    const fixture = makeAuthority({
      release: releaseView({
        spec,
        configuration: {
          models: [],
          skills: [],
          plugins: [
            {
              dependencyId: PLUGIN.dependencyId,
              pluginKey: PLUGIN.packageKey,
              definitionRevisionDigest: PLUGIN.definitionDigest,
              allowedOperations: ['search.query']
            }
          ]
        }
      })
    });
    fixture.target.register(pluginCapability);
    fixture.state.packages.push(pluginPackage());
    fixture.state.installations.push(pluginInstallation());
    expect(
      refusalOf(
        await submit(fixture, {
          agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
        })
      ).reason
    ).toBe('plugin_operation_revoked');
  });

  it('refuses when no live enabled installation or live package exists', async () => {
    const spec: ReleaseSpecView = {
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [
        {
          id: PLUGIN.bindingId,
          pluginDependencyId: PLUGIN.dependencyId,
          operations: ['search.query']
        }
      ],
      dependencyRequirements: [
        { id: PLUGIN.dependencyId, kind: 'plugin', revisionDigest: PLUGIN.definitionDigest }
      ]
    };
    const configuration: ReleaseConfigurationView = {
      models: [],
      skills: [],
      plugins: [
        {
          dependencyId: PLUGIN.dependencyId,
          pluginKey: PLUGIN.packageKey,
          definitionRevisionDigest: PLUGIN.definitionDigest,
          allowedOperations: ['search.query']
        }
      ]
    };
    const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
    const withPluginState = (
      installation: PluginInstallationView | null,
      pkg: PluginPackageView
    ) => {
      const fixture = makeAuthority({ release: releaseView({ spec, configuration }) });
      fixture.target.register(pluginCapability);
      fixture.state.packages.push(pkg);
      if (installation) fixture.state.installations.push(installation);
      return fixture;
    };
    expect(
      refusalOf(
        await submit(
          withPluginState(pluginInstallation({ observedState: 'pending' }), pluginPackage()),
          {
            agent
          }
        )
      ).reason
    ).toBe('plugin_operation_revoked');
    expect(
      refusalOf(
        await submit(
          withPluginState(
            pluginInstallation({ revokedAt: '2026-09-19T00:00:00.000Z' }),
            pluginPackage()
          ),
          {
            agent
          }
        )
      ).reason
    ).toBe('plugin_operation_revoked');
    expect(
      refusalOf(
        await submit(
          withPluginState(pluginInstallation(), pluginPackage({ status: 'withdrawn' })),
          { agent }
        )
      ).reason
    ).toBe('plugin_operation_revoked');
  });

  it('refuses a live plugin whose capability no target executes (unknown_capability)', async () => {
    const spec: ReleaseSpecView = {
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [
        {
          id: PLUGIN.bindingId,
          pluginDependencyId: PLUGIN.dependencyId,
          operations: ['search.query']
        }
      ],
      dependencyRequirements: [
        { id: PLUGIN.dependencyId, kind: 'plugin', revisionDigest: PLUGIN.definitionDigest }
      ]
    };
    const fixture = makeAuthority({
      release: releaseView({
        spec,
        configuration: {
          models: [],
          skills: [],
          plugins: [
            {
              dependencyId: PLUGIN.dependencyId,
              pluginKey: PLUGIN.packageKey,
              definitionRevisionDigest: PLUGIN.definitionDigest,
              allowedOperations: ['search.query']
            }
          ]
        }
      })
    });
    // Package and installation live; the target never declares plugin.acme/tools.
    fixture.state.packages.push(pluginPackage());
    fixture.state.installations.push(pluginInstallation());
    const refusal = refusalOf(
      await submit(fixture, {
        agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
      })
    );
    expect(refusal.reason).toBe('unknown_capability');
    expect(refusal.message).toContain(`plugin.${PLUGIN.packageKey}`);
  });

  it('refuses plugin-backed releases without a closure or a plugin authority', async () => {
    const spec: ReleaseSpecView = {
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [
        {
          id: PLUGIN.bindingId,
          pluginDependencyId: PLUGIN.dependencyId,
          operations: ['search.query']
        }
      ],
      dependencyRequirements: [
        { id: PLUGIN.dependencyId, kind: 'plugin', revisionDigest: PLUGIN.definitionDigest }
      ]
    };
    const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
    const noClosure = makeAuthority({ release: releaseView({ spec }) });
    expect(refusalOf(await submit(noClosure, { agent })).reason).toBe('missing_service');
    const noAuthority = makeAuthority({
      deps: () => ({ plugins: null }),
      release: releaseView({
        spec,
        configuration: {
          models: [],
          skills: [],
          plugins: [
            {
              dependencyId: PLUGIN.dependencyId,
              pluginKey: PLUGIN.packageKey,
              definitionRevisionDigest: PLUGIN.definitionDigest,
              allowedOperations: ['search.query']
            }
          ]
        }
      })
    });
    expect(refusalOf(await submit(noAuthority, { agent })).reason).toBe('missing_service');
  });

  it('dispatch refuses when the pinned plugin installation dies after sealing', async () => {
    const spec: ReleaseSpecView = {
      executionRequirements: PLATFORM_REQUIREMENTS,
      pluginBindings: [
        {
          id: PLUGIN.bindingId,
          pluginDependencyId: PLUGIN.dependencyId,
          operations: ['search.query']
        }
      ],
      dependencyRequirements: [
        { id: PLUGIN.dependencyId, kind: 'plugin', revisionDigest: PLUGIN.definitionDigest }
      ]
    };
    const fixture = makeAuthority({
      release: releaseView({
        spec,
        configuration: {
          models: [],
          skills: [],
          plugins: [
            {
              dependencyId: PLUGIN.dependencyId,
              pluginKey: PLUGIN.packageKey,
              definitionRevisionDigest: PLUGIN.definitionDigest,
              allowedOperations: ['search.query']
            }
          ]
        }
      })
    });
    fixture.target.register(pluginCapability);
    fixture.state.packages.push(pluginPackage());
    fixture.state.installations.push(pluginInstallation());
    const claim = await claimRun(fixture, {
      key: 'plugin-claim-0001',
      agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
    });
    fixture.state.installations[0] = pluginInstallation({ revokedAt: '2026-09-19T00:00:00.000Z' });
    expect(await fixture.authority.revalidateForDispatch(claim)).toMatchObject({
      ok: false,
      reason: 'plugin_operation_revoked'
    });
  });
});
