import { afterEach, describe, expect, it } from 'vitest';
import {
  collaborationDefaultsFromWire,
  collaborationDefaultsStorageKey,
  collaborationDefaultsToWire,
  defaultCollaborationDefaults,
  normalizeCollaborationDefaults,
  updateCollaborationDefaults,
  writeCollaborationDefaults
} from './collaborationDefaults';

afterEach(() => {
  window.localStorage.removeItem(collaborationDefaultsStorageKey);
  writeCollaborationDefaults(defaultCollaborationDefaults);
});

describe('collaborationDefaults', () => {
  it('falls back to product defaults for missing or invalid storage', () => {
    expect(normalizeCollaborationDefaults(null)).toEqual(defaultCollaborationDefaults);
    expect(
      normalizeCollaborationDefaults({
        modelId: '  ',
        permission: 'unknown',
        thinking: 1,
        speed: 'turbo'
      })
    ).toEqual(defaultCollaborationDefaults);
  });

  it('persists valid collaboration defaults for later collaborations', () => {
    writeCollaborationDefaults({
      modelId: 'auto',
      permission: 'always_ask',
      thinking: 'high',
      speed: 'fast',
      pluginIds: ['platform-web-search']
    });
    updateCollaborationDefaults({ speed: 'stable' });
    expect(
      JSON.parse(window.localStorage.getItem(collaborationDefaultsStorageKey) ?? '{}')
    ).toMatchObject({
      modelId: 'auto',
      permission: 'always_ask',
      thinking: 'high',
      speed: 'stable'
    });
  });

  it('maps stored collaboration defaults to the backend wire shape', () => {
    expect(
      collaborationDefaultsFromWire(
        collaborationDefaultsToWire({
          modelId: 'auto',
          permission: 'full_access',
          thinking: 'low',
          speed: 'fast',
          pluginIds: ['platform-web-search']
        })
      )
    ).toEqual({
      modelId: 'auto',
      permission: 'full_access',
      thinking: 'low',
      speed: 'fast',
      pluginIds: ['platform-web-search']
    });
  });

  it('migrates legacy zh-CN stored values to the wire shape', () => {
    expect(
      normalizeCollaborationDefaults({
        modelId: 'auto',
        permission: '完全访问',
        thinking: '低',
        speed: '快速',
        pluginIds: ['platform-web-reader', 'platform-web-reader']
      })
    ).toEqual({
      modelId: 'auto',
      permission: 'full_access',
      thinking: 'low',
      speed: 'fast',
      pluginIds: ['platform-web-reader']
    });
  });
});
