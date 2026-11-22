import { describe, expect, it } from 'vitest';
import { resolvePluginStdioContributions } from '../packages/plugins/src/composition/stdio-contributions.js';

const fixture = {
  executables: { 'fixture-peer': { entry: '/approved/node', args: ['/approved/peer.js'] } },
  sessionPackages: ['fixture-conversations']
};

it('registers an arbitrary plugin executable and retains only its declared conversation packages', () => {
  const result = resolvePluginStdioContributions([fixture], [{ id: 'operator-peer' }]);
  expect(result.executables).toEqual(fixture.executables);
  expect(result.holdSession('fixture-conversations')).toBe(true);
  expect(result.holdSession('operator-peer')).toBe(false);
  expect(result.holdSession('another-package')).toBe(false);
  expect(resolvePluginStdioContributions([], []).executables).toEqual({});
});

describe('executable authority', () => {
  it('rejects collisions with an operator-approved executable', () => {
    expect(() => resolvePluginStdioContributions([fixture], [{ id: 'fixture-peer' }])).toThrow(
      'plugin_stdio_executable_duplicate'
    );
  });
  it('rejects collisions between plugins', () => {
    expect(() => resolvePluginStdioContributions([fixture, fixture], [])).toThrow(
      'plugin_stdio_executable_duplicate'
    );
  });
  it('does not let a contribution replace the host Node executable', () => {
    expect(() =>
      resolvePluginStdioContributions(
        [{ executables: { node: { entry: '/other/node' } }, sessionPackages: [] }],
        []
      )
    ).toThrow('plugin_stdio_executable_duplicate');
  });
});
