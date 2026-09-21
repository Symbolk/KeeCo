import { describe, expect, it } from 'vitest';
import { applyImportAdapter, detectImportAdapter } from './importAdapters';

describe('detectImportAdapter', () => {
  it('selects OpenClaw when export layout is present', () => {
    expect(
      detectImportAdapter([{ name: 'USER.md', webkitRelativePath: 'bundle/persona/USER.md' }])
    ).toBe('openclaw');
  });

  it('falls back to generic upload for plain files', () => {
    expect(detectImportAdapter([{ name: 'notes.md' }])).toBe('upload');
  });

  it('retargets parsed items without mutating the original preview', () => {
    const original = {
      bundleName: 'bundle',
      items: [
        {
          id: 'openclaw:one',
          occurredAt: null,
          title: 'one',
          summary: '',
          source: 'openclaw',
          kind: 'memory' as const,
          sourcePath: 'a.md',
          rawMarkdown: '# a',
          links: [{ to: 'openclaw:two', rel: 'session' }],
          pluginStatus: 'none' as const
        }
      ],
      ignoredTrajectories: 0,
      ignoredDeletedSessions: 0,
      sessionAttachmentCount: 0,
      dateRange: null
    };

    const preview = applyImportAdapter(original, 'upload');

    expect(preview.adapter).toBe('upload');
    expect(preview.items[0].id).toBe('upload:one');
    expect(preview.items[0].source).toBe('upload');
    expect(preview.items[0].links[0].to).toBe('upload:two');
    expect(original.items[0].id).toBe('openclaw:one');
  });
});
