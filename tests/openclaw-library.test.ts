import { expect, it } from 'vitest';
import { openClawCatalog, OpenClawNativeLibrary } from '../packages/plugins/src/builtin/external-agents/openclaw-library.js';

it('maps native session keys to the owning agent workspace without conflating durable IDs', () => {
  const result = openClawCatalog([{id: 'main', workspace: '/repo'}, {id: 'other', workspace: '/other'}], {
    hasMore: true,
    sessions: [
      {key: 'agent:main:main', sessionId: 'durable-id', agentId: 'main', label: 'Existing task', updatedAt: 1792500000000},
      {key: 'agent:main:main', agentId: 'main'},
      {key: 'agent:other:main', agentId: 'other', cwd: '/custom'},
      {key: 'agent:main:forged', agentId: 'other'}
    ]
  });
  expect(result.sessions).toEqual([
    {externalRef: 'agent:main:main', projectPath: '/repo', title: 'Existing task', updatedAt: new Date(1792500000000).toISOString()},
    {externalRef: 'agent:other:main', projectPath: '/custom', title: 'other · 会话', updatedAt: null}
  ]);
  expect(result.truncated).toBe(true);
  expect(result.projects.map(row => row.path)).toEqual(['/repo', '/other', '/custom']);
});

it('rejects malformed native responses and closes unavailable catalog owners', async () => {
  expect(() => openClawCatalog({}, {sessions: []})).toThrow('invalid_response');
  expect(() => openClawCatalog([], {})).toThrow('invalid_response');
  const library = new OpenClawNativeLibrary(null);
  expect((await library.read()).state).toBe('unavailable');
  await library.close();
  await expect(library.read()).rejects.toThrow('plugin_closed');
});
