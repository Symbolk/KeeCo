import { expect, it } from 'vitest';
import { versionedVideoPath } from '../packages/model-gateway/src/video/provider-path.js';

it('does not append a second version after an alpha or numbered preview', () => {
  expect(versionedVideoPath('/v1alpha2', '/videos')).toBe('/v1alpha2/videos');
  expect(versionedVideoPath('/api/v1beta1/', '/videos')).toBe('/api/v1beta1/videos');
  expect(versionedVideoPath('/api/', '/videos')).toBe('/api/v1/videos');
});
