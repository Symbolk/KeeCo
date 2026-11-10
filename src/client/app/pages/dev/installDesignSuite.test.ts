import { afterEach, expect, it, vi } from 'vitest';
import { installDesignSuite } from './installDesignSuite';

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

it('leaves ordinary pages untouched and scopes fixtures to the selected collaboration', async () => {
  const native = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', native);
  history.replaceState(null, '', '/?cid=demo');
  installDesignSuite();
  expect(window.fetch).toBe(native);
  history.replaceState(null, '', '/?cid=demo&designSuite=1');
  installDesignSuite();
  const response = await window.fetch(
    `${location.origin}/api/self/v1/collaborators?collaborationId=demo`
  );
  expect((await response.json()).data).toHaveLength(8);
  expect(native).not.toHaveBeenCalled();
  await window.fetch(`${location.origin}/api/self/v1/collaborators?collaborationId=other`);
  expect(native).toHaveBeenCalledTimes(1);
});

it('rejects unsupported demo writes without sending them to the real backend', async () => {
  const native = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', native);
  history.replaceState(null, '', '/?cid=demo&designSuite=1');
  installDesignSuite();
  const response = await window.fetch(`${location.origin}/api/self/v1/collaborators`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ collaborationId: 'demo', principal: { id: 'design-human-1' } })
  });
  expect(response.status).toBe(400);
  expect(native).not.toHaveBeenCalled();
});
