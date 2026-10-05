import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  standardMarketPackage,
  type StandardMarketSnapshot
} from '../apps/api/src/plugin-market-standard.js';

const digest = `sha256:${'a'.repeat(64)}`;

function readySnapshot(): StandardMarketSnapshot {
  const tenantId = newEntityId();
  const installationId = newEntityId();
  const packageId = newEntityId();
  const componentId = newEntityId();
  const controlVersion = 2;
  const now = new Date().toISOString();
  return {
    installation: {
      id: installationId,
      tenantId,
      packageId,
      scopeKind: 'tenant',
      scopeId: null,
      desiredState: 'enabled',
      observedState: 'active',
      controlVersion,
      idempotencyKey: 'install-test',
      activatedAt: now,
      revokedAt: null,
      revokeReason: null,
      lastError: null,
      createdAt: now,
      updatedAt: now
    },
    control: {
      installationId,
      tenantId,
      phase: 'idle',
      operationId: null,
      operation: null,
      targetPackageId: null,
      acquisitions: [
        {
          key: `${installationId}:${controlVersion}:${componentId}`,
          componentId,
          packageId,
          controlVersion,
          resourceId: 'live-resource',
          released: false
        }
      ],
      reason: null
    },
    revision: {
      packageId,
      tenantId,
      packageKey: 'probe',
      digest,
      sequence: 1,
      originalVersion: '1.0.0',
      originalManifest: { name: 'Probe' },
      directories: [],
      components: [
        { id: componentId, kind: 'mcp-server', name: 'probe', assetPaths: [], descriptor: {} }
      ],
      assets: [],
      createdAt: now
    }
  };
}

const project = (snapshot: StandardMarketSnapshot) =>
  standardMarketPackage(snapshot, (resourceId) => resourceId === 'live-resource');

describe('standard package market projection', () => {
  it('advertises only a settled, exactly owned acquisition as active', () => {
    expect(project(readySnapshot()).activation.status).toBe('active');
  });

  it('does not advertise a resource while its control operation is unfinished', () => {
    const snapshot = readySnapshot();
    const projected = project({
      ...snapshot,
      control: { ...snapshot.control, phase: 'releasing', operation: 'disable' }
    });
    expect(projected.activation).toMatchObject({
      status: 'unavailable',
      unavailableReason: 'releasing'
    });
  });

  it('fails closed on a stale package, generation, acquisition key or duplicate', () => {
    const snapshot = readySnapshot();
    const acquisition = snapshot.control.acquisitions[0]!;
    for (const changed of [
      { ...acquisition, packageId: newEntityId() },
      { ...acquisition, controlVersion: 1 },
      { ...acquisition, key: 'stale-acquisition' }
    ]) {
      expect(
        project({ ...snapshot, control: { ...snapshot.control, acquisitions: [changed] } })
          .activation.status
      ).toBe('unavailable');
    }
    expect(
      project({
        ...snapshot,
        control: { ...snapshot.control, acquisitions: [acquisition, acquisition] }
      }).activation.status
    ).toBe('unavailable');
  });

  it('shows observed-active state drift as unavailable, not inactive', () => {
    const snapshot = readySnapshot();
    const projected = project({
      ...snapshot,
      installation: { ...snapshot.installation, desiredState: 'disabled' }
    });
    expect(projected.activation.status).toBe('unavailable');
    expect(projected.activation.unavailableReason).toBe('installation_state_drift');
    expect(projected.activation.leaseHandle).toBe(snapshot.installation.id);
  });

  it('refuses mismatched control and revision ownership', () => {
    const snapshot = readySnapshot();
    expect(
      project({
        ...snapshot,
        control: { ...snapshot.control, tenantId: newEntityId() }
      }).activation.status
    ).toBe('unavailable');
    expect(
      project({
        ...snapshot,
        revision: { ...snapshot.revision, packageId: newEntityId() }
      }).activation.status
    ).toBe('unavailable');
    expect(
      project({
        ...snapshot,
        revision: {
          ...snapshot.revision,
          components: [...snapshot.revision.components, snapshot.revision.components[0]!]
        },
        control: {
          ...snapshot.control,
          acquisitions: [...snapshot.control.acquisitions, snapshot.control.acquisitions[0]!]
        }
      }).activation.status
    ).toBe('unavailable');
  });
});
