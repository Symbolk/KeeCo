import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { workComponentDigest, type WorkComponent } from './workComponentProtocol';

afterEach(() => vi.unstubAllGlobals());

it('preserves component action integrity without the secure-context digest API', async () => {
  vi.stubGlobal('crypto', {});
  const component: WorkComponent = {
    schemaVersion: 1,
    id: 'sales',
    kind: 'chart',
    title: '实际数据',
    source: { kind: 'inline', label: '数据表' },
    points: [{ id: 'june', label: '六月', value: 5 }],
    actions: ['analyze']
  };
  const digest = await workComponentDigest(component);
  expect(digest).toBe(
    `sha256:${createHash('sha256').update(JSON.stringify(component)).digest('hex')}`
  );
  expect(
    await workComponentDigest({ ...component, points: [{ id: 'june', label: '六月', value: 6 }] })
  ).not.toBe(digest);
});
