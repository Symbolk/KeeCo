import { feishuCalendarReleases } from '../packages/plugins/src/modules/feishu/calendar-releases.js';
import { expect, it } from 'vitest';
import { appStoreManifestSchema } from '@keeco/contracts';
const legacy = { schemaVersion: 1, hosts: ['desktop'], capabilities: [], permissions: [] };
it('retains old serialization while preserving version-bound published content', () => {
  expect(JSON.stringify(appStoreManifestSchema.parse(legacy))).toBe(JSON.stringify(legacy));
  const presentation = {
    body: '真实正文\n\n第二段',
    releaseNotes: '当前变化',
    media: [
      { url: '/app-store/agenda/2026.11.01.2/create-event.png', alt: '新建日程', host: 'desktop' }
    ],
    support: [{ label: '支持', url: 'https://example.org/help' }]
  };
  expect(appStoreManifestSchema.parse({ ...legacy, presentation }).presentation).toEqual(
    presentation
  );
});
it.each([
  'javascript:alert(1)',
  'data:image/png;base64,a',
  '//evil.test/a.png',
  'http://example.org/a.png',
  '/private/a.png',
  '/app-store/../private/a.png',
  '/app-store/%2e%2e/a.png',
  '/app-store/a.svg',
  '/app-store/a.png?token=private'
])('rejects unsafe media address %s', (url) => {
  expect(
    appStoreManifestSchema.safeParse({
      ...legacy,
      presentation: { media: [{ url, alt: 'preview', host: 'desktop' }] }
    }).success
  ).toBe(false);
});
it.each([
  'javascript:alert(1)',
  'data:text/html,a',
  '//example.org/help',
  'http://example.org/help'
])('rejects unsupported support protocol %s', (url) => {
  expect(
    appStoreManifestSchema.safeParse({
      ...legacy,
      presentation: { support: [{ label: '帮助', url }] }
    }).success
  ).toBe(false);
});
it('rejects oversized publishing content and capability notes detached from declarations', () => {
  expect(
    appStoreManifestSchema.safeParse({ ...legacy, presentation: { body: 'a'.repeat(32001) } })
      .success
  ).toBe(false);
  expect(
    appStoreManifestSchema.safeParse({
      ...legacy,
      presentation: {
        capabilityNotes: [{ capabilityKey: 'unpublished', text: 'Not a declared capability' }]
      }
    }).success
  ).toBe(false);
});

it('adds Feishu credential metadata in a forward revision without claiming a prepared host', () => {
  const history = feishuCalendarReleases();
  const previous = history.find(
    (entry) => entry.sourceKey === 'feishu' && entry.revision === '2026.11.01.3'
  )!;
  const current = history.find(
    (entry) => entry.sourceKey === 'feishu' && entry.revision === '2026.11.02.1'
  )!;
  expect(current.predecessor).toBe(previous.revision);
  expect(current.version.manifest.configuration).toEqual([
    { key: 'credential', kind: 'secret-reference', required: true }
  ]);
  expect(current.version.manifest.capabilities).toEqual(previous.version.manifest.capabilities);
  expect(current.version.manifest.presentation).toEqual(previous.version.manifest.presentation);
  expect(JSON.parse(current.artifact)).toMatchObject({
    hostPreparation: 'pending',
    permissionIntegration: 'pending'
  });
});
