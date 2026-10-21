import { expect, it } from 'vitest';
import {
  planProjectTreeImport,
  validateProjectTreeTransfer,
  type ProjectTreeTransfer
} from '../packages/plugins/src/builtin/sessions/service/src/project-tree-transfer.js';
const snapshot: ProjectTreeTransfer = {
  source: 'src',
  nodes: [
    { path: 'src', kind: 'directory', mode: 0o755 },
    { path: 'src/a.bin', kind: 'file', mode: 0o644, content: Buffer.from([0, 255]) }
  ]
};
it('validates the entire incoming tree before publication and rejects invalid hierarchy and destination depth', () => {
  expect(
    validateProjectTreeTransfer(snapshot, 'target/copied').nodes.map((node) => node.path)
  ).toEqual(['target/copied', 'target/copied/a.bin']);
  expect(() =>
    validateProjectTreeTransfer(
      { ...snapshot, nodes: [...snapshot.nodes, snapshot.nodes[1]!] },
      'target'
    )
  ).toThrow('结构无效');
  expect(() =>
    validateProjectTreeTransfer(
      {
        ...snapshot,
        nodes: [snapshot.nodes[0]!, { ...snapshot.nodes[1]!, path: 'outside/a.bin' }]
      },
      'target'
    )
  ).toThrow('结构无效');
  expect(() => validateProjectTreeTransfer(snapshot, Array(16).fill('deep').join('/'))).toThrow(
    '无效'
  );
});
it('checks destination collisions, absent parents and aggregate quota before writes', () => {
  const state = { files: [], directories: [{ id: 'existing', path: 'occupied', revision: 1 }] };
  expect(() => planProjectTreeImport(state, snapshot, 'occupied')).toThrow('已存在');
  expect(() => planProjectTreeImport(state, snapshot, 'missing/copied')).toThrow('不存在');
  const full = {
    files: Array.from({ length: 2000 }, (_, index) => ({
      id: String(index),
      path: `file-${index}`,
      digest: '',
      version: 1,
      sizeBytes: 0
    })),
    directories: []
  };
  expect(() => planProjectTreeImport(full, snapshot, 'new')).toThrow('超过上限');
  expect(() =>
    validateProjectTreeTransfer(
      {
        source: 'large',
        nodes: [{ path: 'large', kind: 'file', mode: 0o644, content: Buffer.alloc(1048577) }]
      },
      'copied'
    )
  ).toThrow('1 MiB');
});
