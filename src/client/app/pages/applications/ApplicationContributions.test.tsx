import { expect, it } from 'vitest';
import { packageFromFiles } from './ApplicationContributions';

function file(name: string, text: string, path = '') {
  const bytes = new TextEncoder().encode(text);
  return {
    name,
    size: bytes.length,
    webkitRelativePath: path,
    arrayBuffer: async () => bytes.buffer
  } as File;
}
it('preserves UTF-8 declaration bytes and package-relative component paths without interpreting another manifest', async () => {
  const source = '# 知识库\nschemaVersion: 1\n';
  expect(
    await packageFromFiles([
      file('app.yaml', source, 'knowledge/app.yaml'),
      file('SKILL.md', 'instructions', 'knowledge/skills/SKILL.md')
    ])
  ).toEqual({
    files: [
      { path: 'app.yaml', base64: btoa(String.fromCharCode(...new TextEncoder().encode(source))) },
      { path: 'skills/SKILL.md', base64: btoa('instructions') }
    ]
  });
  await expect(packageFromFiles([file('app.yml', source)])).rejects.toThrow('app.yaml');
  await expect(
    packageFromFiles([file('app.yaml', source, 'knowledge/nested/app.yaml')])
  ).rejects.toThrow('app.yaml');
});
it('rejects oversized packages before reading file bytes', async () => {
  let read = false;
  await expect(
    packageFromFiles([
      {
        name: 'app.yaml',
        size: 64 * 1024 * 1024 + 1,
        arrayBuffer: async () => {
          read = true;
          return new ArrayBuffer(0);
        }
      } as File
    ])
  ).rejects.toThrow('64 MiB');
  expect(read).toBe(false);
});

it('accepts plugin.json only when the user explicitly chooses native Agent Plugins import', async () => {
  const files = [
    file('plugin.json', '{"name":"hello"}', 'hello/plugin.json'),
    file('SKILL.md', 'raw skill', 'hello/skills/hello/SKILL.md')
  ];
  await expect(packageFromFiles(files)).rejects.toThrow('app.yaml');
  expect((await packageFromFiles(files, 'agent-plugins')).files).toEqual([
    { path: 'plugin.json', base64: btoa('{"name":"hello"}') },
    { path: 'skills/hello/SKILL.md', base64: btoa('raw skill') }
  ]);
});
