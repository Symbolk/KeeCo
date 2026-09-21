import { describe, expect, it } from 'vitest';
import type { MemoryPluginFileEntry } from '@tlaic/shared/api';
import { buildPluginFileTree } from './MemoryPluginFilesPanel';

describe('buildPluginFileTree', () => {
  it('keeps unloaded directories expandable and attaches loaded children', () => {
    const directory: MemoryPluginFileEntry = {
      name: 'events',
      uri: 'viking://user/user-1/memories/events/',
      isDirectory: true
    };
    const file: MemoryPluginFileEntry = {
      name: 'example.md',
      uri: `${directory.uri}example.md`,
      isDirectory: false
    };

    expect(buildPluginFileTree([directory], {})).toEqual([
      { key: directory.uri, title: 'events', isLeaf: false, children: undefined }
    ]);
    expect(buildPluginFileTree([directory], { [directory.uri]: [file] })).toEqual([
      {
        key: directory.uri,
        title: 'events',
        isLeaf: false,
        children: [{ key: file.uri, title: 'example.md', isLeaf: true, children: undefined }]
      }
    ]);
  });
});
