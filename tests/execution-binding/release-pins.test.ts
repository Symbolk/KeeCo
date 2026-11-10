import { newEntityId } from '@keeco/ids';
import { describe, expect, it } from 'vitest';
import {
  AGENT_IDS,
  bindingOf,
  claimRun,
  digest,
  EMPTY_SPEC,
  LifecycleFailure,
  makeAuthority,
  PRINCIPAL,
  refusalOf,
  RELEASE_DIGESTS,
  releaseView,
  SCOPE,
  submit
} from './fixtures.js';
describe('execution-binding release: release-pins', () => {
  it('conflicts when a native idempotency key is reused for a newly selected publication', async () => {
    const fixture = makeAuthority({ release: releaseView() });
    const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
    const expected = {
      installationVersion: 2,
      releaseId: AGENT_IDS.releaseId,
      revisionId: AGENT_IDS.revisionId,
      revisionDigest: RELEASE_DIGESTS.revision
    };
    const input = { idempotencyKey: 'selected-publication-replay', prompt: 'Execute my selection' };
    const first = await fixture.service.submit(input, {
      principal: PRINCIPAL,
      agent: { ...agent, expected }
    });
    expect(first.outcome).toBe('created');
    if (first.outcome !== 'created') throw new Error('first run was not created');
    const changed = {
      ...expected,
      releaseId: 'rel_replacement',
      revisionId: 'rev_replacement',
      revisionDigest: digest(77)
    };
    fixture.state.release = releaseView(changed);
    const second = await fixture.service.submit(input, {
      principal: PRINCIPAL,
      agent: { ...agent, expected: changed }
    });
    expect(second).toMatchObject({ outcome: 'conflict', run: { id: first.run.id } });
    // An unpinned replay of the same Agent still identifies the original run.
    expect(await fixture.service.submit(input, { principal: PRINCIPAL, agent })).toMatchObject({
      outcome: 'duplicate',
      run: { id: first.run.id }
    });
    expect(
      await fixture.service.submit(input, { principal: PRINCIPAL, agent: null })
    ).toMatchObject({ outcome: 'conflict', run: { id: first.run.id } });
    expect(
      (await fixture.store.getRunByIdempotency(SCOPE, input.idempotencyKey))?.binding?.agent
    ).toMatchObject(expected);
  });

  it.each(['installationVersion', 'releaseId', 'revisionId', 'revisionDigest'] as const)(
    'refuses changed selected %s before writing a native Run and on inheritance',
    async (field) => {
      const fixture = makeAuthority({ release: releaseView() });
      const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
      const binding = bindingOf(await submit(fixture, { agent }));
      const expected = {
        installationVersion: 2,
        releaseId: AGENT_IDS.releaseId,
        revisionId: AGENT_IDS.revisionId,
        revisionDigest: RELEASE_DIGESTS.revision
      };
      const changed = { ...expected, [field]: field === 'installationVersion' ? 999 : 'changed' };
      const selected = { ...agent, expected: changed };
      const accepted = await submit(fixture, { agent: { ...agent, expected } });
      expect(accepted.ok).toBe(true);
      expect(refusalOf(await submit(fixture, { agent: selected, existing: binding })).reason).toBe(
        'agent_pin_drift'
      );
      expect(
        await fixture.service.submit(
          { idempotencyKey: 'selection-race', prompt: 'Do not replace the selected publication' },
          { principal: PRINCIPAL, agent: selected }
        )
      ).toMatchObject({ outcome: 'refused', reason: 'agent_pin_drift' });
      expect(await fixture.store.getRunByIdempotency(SCOPE, 'selection-race')).toBeNull();
    }
  );

  it('seals and revalidates a formal workflow tool against the release configuration', async () => {
    const pin = {
      workflowId: '019a1234-1234-7123-8123-123456789abc',
      runtimeRevisionId: 'revision-1',
      runtimeRevisionDigest: digest(71),
      workflowPlanDigest: digest(72)
    };
    const release = releaseView({
      configuration: { models: [], skills: [], plugins: [], workflows: [pin] }
    });
    const fixture = makeAuthority({
      release,
      extraTargets: [
        {
          id: 'workflow-target',
          kind: 'local-trusted',
          trusted: true,
          canExecute: (id) => id === 'workflow.task',
          describeCapability: (id) =>
            id === 'workflow.task'
              ? { id, version: '1.0.0', sideEffect: 'external-unknown', run: async () => ({}) }
              : null,
          execute: async () => {
            throw Error('not dispatched in authority test');
          }
        }
      ]
    });
    const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
    const binding = bindingOf(await submit(fixture, { agent }));
    expect(binding.agentDebug).toBeUndefined();
    expect(binding.tools[0]?.workflow).toEqual(pin);
    expect((await submit(fixture, { agent, existing: binding })).ok).toBe(true);
    fixture.state.release = {
      ...release,
      configuration: { models: [], skills: [], plugins: [], workflows: [] }
    };
    expect(refusalOf(await submit(fixture, { agent, existing: binding })).reason).toBe(
      'release_revoked'
    );
  });

  it('keeps accepted installation connector pins and refuses continuation selection changes', async () => {
    const selection = {
      connectorId: 'test-service',
      connectionId: newEntityId(),
      operations: ['read'],
      storeInstallationId: newEntityId()
    };
    let resolutions = 0;
    const fixture = makeAuthority({
      deps: () => ({
        sessionConnectors: async () => {
          resolutions++;
          return [
            {
              capability: 'connector.test-service.read',
              capabilityVersion: '1.0.0',
              operations: ['read'],
              plugin: null,
              connector: {
                connectorId: selection.connectorId,
                connectionId: selection.connectionId,
                ownerAccountId: newEntityId(),
                visibility: 'personal',
                accountLabel: 'HTTP 服务授权',
                grantedOperations: ['read'],
                storeBinding: {
                  installationId: selection.storeInstallationId,
                  itemId: newEntityId(),
                  revisionId: newEntityId(),
                  versionId: newEntityId(),
                  artifactDigest: 'sha256:' + 'a'.repeat(64)
                }
              }
            }
          ];
        }
      })
    });
    const request = {
      submission: { idempotencyKey: 'installed-connector', prompt: 'read' },
      principal: PRINCIPAL,
      scope: SCOPE,
      agent: null,
      existing: null,
      connectors: [selection]
    };
    const admitted = await fixture.authority.resolveForSubmission(request);
    expect(admitted.ok, JSON.stringify(admitted)).toBe(true);
    const binding = bindingOf(admitted);
    expect(
      bindingOf(await fixture.authority.resolveForSubmission({ ...request, existing: binding }))
    ).toEqual(binding);
    expect(resolutions).toBe(1);
    for (const changed of [
      { ...selection, storeInstallationId: newEntityId() },
      { ...selection, connectionId: newEntityId() },
      { ...selection, operations: ['write'] },
      {
        connectorId: selection.connectorId,
        connectionId: selection.connectionId,
        operations: ['read']
      }
    ])
      expect(
        refusalOf(
          await fixture.authority.resolveForSubmission({
            ...request,
            existing: binding,
            connectors: [changed]
          })
        ).reason
      ).toBe('connector_unauthorized');
    expect(resolutions).toBe(1);
    expect(fixture.state.modelCalls).toEqual([]);
  });

  it('resolves saved Agent connector references through live account authorization', async () => {
    const selection = {
      connectorId: 'test-service',
      connectionId: '019a1234-1234-7123-8123-123456789abc',
      operations: ['read']
    };
    const calls: unknown[] = [];
    let revoked = false;
    const fixture = makeAuthority({
      release: releaseView({ spec: { ...EMPTY_SPEC, connectorBindings: [selection] } }),
      deps: () => ({
        sessionConnectors: async (principal, selections) => {
          calls.push({ principal, selections });
          if (revoked) throw Error('authorization revoked');
          return [
            {
              capability: 'connector.test-service.read',
              capabilityVersion: '1.0.0',
              operations: ['read'],
              plugin: null,
              connector: {
                ...selection,
                ownerAccountId: '019a1234-1234-7123-8123-123456789def',
                visibility: 'personal',
                accountLabel: 'Research',
                grantedOperations: ['read']
              }
            }
          ];
        }
      })
    });
    const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
    const binding = bindingOf(await submit(fixture, { agent }));
    expect(binding.tools).toMatchObject([
      { connector: { connectionId: selection.connectionId, grantedOperations: ['read'] } }
    ]);
    expect(calls).toEqual([{ principal: PRINCIPAL, selections: [selection] }]);
    expect(binding.agentDebug).toBeUndefined();
    revoked = true;
    expect(refusalOf(await submit(fixture, { agent })).reason).toBe('connector_unauthorized');
  });

  it('seals the full agent pin chain for installed-agent runs', async () => {
    const fixture = makeAuthority({ release: releaseView() });
    const binding = bindingOf(
      await submit(fixture, {
        agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
      })
    );
    expect(binding.agent).toMatchObject({
      agentId: AGENT_IDS.agentId,
      installationId: AGENT_IDS.installationId,
      releaseId: AGENT_IDS.releaseId,
      revisionId: AGENT_IDS.revisionId,
      revisionDigest: RELEASE_DIGESTS.revision,
      candidateId: AGENT_IDS.candidateId,
      candidateDigest: RELEASE_DIGESTS.candidate,
      behaviorDigest: RELEASE_DIGESTS.behavior,
      decisionId: AGENT_IDS.decisionId
    });
  });

  it('refuses when the pinned installation is no longer the installed one', async () => {
    const fixture = makeAuthority({ release: releaseView() });
    const refusal = refusalOf(
      await submit(fixture, {
        agent: { agentId: AGENT_IDS.agentId, installationId: 'ins_other00001' }
      })
    );
    expect(refusal.reason).toBe('agent_pin_drift');
  });

  it('maps lifecycle failures: uninstalled, revoked release, unknown code', async () => {
    const fixture = makeAuthority();
    const agent = { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId };
    fixture.state.releaseFailure = new LifecycleFailure(
      'agent_installation_uninstalled',
      'installation gone'
    );
    expect(refusalOf(await submit(fixture, { agent })).reason).toBe('installation_uninstalled');
    fixture.state.releaseFailure = new LifecycleFailure('agent_release_revoked', 'release gone');
    expect(refusalOf(await submit(fixture, { agent })).reason).toBe('release_revoked');
    fixture.state.releaseFailure = new LifecycleFailure('agent_surprise', 'unexpected');
    expect(refusalOf(await submit(fixture, { agent })).reason).toBe('missing_service');
  });

  it('dispatch refuses agent pin drift after a release rotation', async () => {
    const fixture = makeAuthority({ release: releaseView() });
    const claim = await claimRun(fixture, {
      key: 'agent-claim-0001',
      agent: { agentId: AGENT_IDS.agentId, installationId: AGENT_IDS.installationId }
    });
    fixture.state.release = releaseView({
      releaseId: 'rel_rotated001',
      revisionId: 'rev_rotated001'
    });
    expect(await fixture.authority.revalidateForDispatch(claim)).toMatchObject({
      ok: false,
      reason: 'agent_pin_drift'
    });
  });
});
