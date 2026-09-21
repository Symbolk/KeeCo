import { describe, expect, it } from 'vitest';
import type { SelfMaasProviderView } from '../api';
import { discoveredComposerModel } from './composerModelDiscovery';

const provider = {
  id: 'personal',
  name: '火山方舟',
  status: 'active',
  credentialStatus: 'ok'
} as SelfMaasProviderView;
describe('discovered model identity', () => {
  it('preserves versioned upstream IDs without requiring a standard asset', () => {
    const model = discoveredComposerModel(provider, {
      id: 'vendor/glm-5-2-260801',
      displayName: 'glm-5-2'
    });
    expect(model.modelId).toBe('personal/personal/vendor/glm-5-2-260801');
    expect(model.upstreamModelId).toBe('vendor/glm-5-2-260801');
    expect(model.modelSpecId).toBeUndefined();
    expect(model.modelCatalogId).toBeUndefined();
    expect(model.unavailableReason).toBeUndefined();
    expect(model.personalDirect).toBe(true);
  });
  it('distinguishes providers with identical model names', () => {
    const model = { id: 'unknown-model' };
    expect(discoveredComposerModel(provider, model).modelId).not.toBe(
      discoveredComposerModel({ ...provider, id: 'another' }, model).modelId
    );
  });
  it('keeps disabled providers and missing credentials unavailable', () => {
    expect(
      discoveredComposerModel({ ...provider, status: 'disabled' }, { id: 'model' })
        .unavailableReason
    ).toBeTruthy();
    expect(
      discoveredComposerModel({ ...provider, credentialStatus: 'missing' }, { id: 'model' })
        .unavailableReason
    ).toBeTruthy();
  });
});
