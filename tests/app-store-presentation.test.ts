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

import { createHash } from 'node:crypto';
import { nativeAppStoreDescriptionHistory } from '../packages/plugins/dist/composition/app-store-native-definitions.js';
it('preserves every shipped historical artifact byte digest after adding publishing content', () => {
  const history = nativeAppStoreDescriptionHistory();
  const expected = [
    ['agenda', '2026.10.31.1', 'a7115d4fa9057782580f14af0a593eca0896f03ea40ae68b87d14dd42e6c1b99'],
    ['meeting', '2026.10.31.1', 'd0c5ed023890ccb6820f66664de7cdce4363f3303a70450bdefddfa220776171'],
    [
      'sessions',
      '2026.10.31.1',
      'ca586e52a78981b50f62f72a7092895c3d0108d7b1155dc058e95f0bb93b3915'
    ],
    ['todos', '2026.10.31.1', '51e14f2b32e15e3987771ce77cc9c391931ce24142b1e4ae0c97193cae3c1b45'],
    [
      'documents',
      '2026.10.31.1',
      'eb46ab1577d297ea27972861b853b463c2f010c1e47984e47af9f9844abc5132'
    ],
    ['files', '2026.10.31.1', '636793854860b66effa44c343d78866a3c22a4eba7f11fcf4f2f0f5334c7ddf3'],
    ['data', '2026.10.31.1', '157498aa3b82b213ef849ccf8360704cb01912900435c28c6a9a13ab7216341c'],
    [
      'whiteboard',
      '2026.10.31.1',
      '6329e503686d227621eeaf742e350146ddcfc68449ddc243930b2c89f41f66a4'
    ],
    [
      'projects',
      '2026.10.31.1',
      'a5e535af6da6b0810b5a018ebd8773aabcbe131dc3c54d24f7149bbaa2c1ee08'
    ],
    [
      'directory',
      '2026.10.31.1',
      '100788ff032f81940e6c24c29990a4a614afc387c025d9ce1c0c78c7cf240ed2'
    ],
    [
      'notifications',
      '2026.10.31.1',
      '2d9f7776b2dfb3a5ed68a741594b08b122d7de117676cf0b25fa5ac45e104ac6'
    ],
    ['feishu', '2026.10.31.1', '18a49c978fb7a7da9849e8addccf4df7b06e2ea3b742ec7b450ed2662112dc4b'],
    ['agenda', '2026.11.01.1', '3a0415b6c7995f0d1205f27b8fdea99a6611f2603fefa0d1c2acd087db62fabb']
  ];
  for (const [key, revision, digest] of expected) {
    const definition = history.find(
      (entry) => entry.sourceKey === key && entry.revision === revision
    )!;
    expect(createHash('sha256').update(definition.artifact).digest('hex')).toBe(digest);
    expect(JSON.parse(definition.artifact).manifest).toEqual(definition.version.manifest);
    expect(definition.version.manifest.presentation).toBeUndefined();
  }
});
it('retains the exact .2 publication definitions already consumed by the trusted host', () => {
  const history = nativeAppStoreDescriptionHistory();
  for (const [key, digest] of [
    ['agenda', '412878a455fc42de53cb713aef6ec9b0b91fc8b8e75f5dea7bd852fec95355c5'],
    ['feishu', '3785b0792d3bd37122e05a377800613f492f351fb42e6c7a929b174d12e6871a']
  ]) {
    const definition = history.find(
      (entry) => entry.sourceKey === key && entry.revision === '2026.11.01.2'
    )!;
    expect(createHash('sha256').update(JSON.stringify(definition)).digest('hex')).toBe(digest);
  }
});

it('locks the final .3 publication bytes consumed by the trusted host', () => {
  const history = nativeAppStoreDescriptionHistory();
  for (const [key, digest] of [
    ['agenda', 'e87ccc417f4c58834477b2cf329cbde7ee8a0631dcf435d98243a43f14d078af'],
    ['feishu', '4987e301275e00613bd6ccf46b43099ffeca3bdda20f03c14097510d1e24cd21']
  ]) {
    const definition = history.find(
      (entry) => entry.sourceKey === key && entry.revision === '2026.11.01.3'
    )!;
    expect(createHash('sha256').update(JSON.stringify(definition)).digest('hex')).toBe(digest);
  }
});

it('adds Feishu credential metadata in a forward revision without claiming a prepared host', () => {
  const history = nativeAppStoreDescriptionHistory();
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

it('publishes the document copy as a successor without changing permissions or implementation references', () => {
  const history = nativeAppStoreDescriptionHistory();
  const previous = history.find(
    (entry) => entry.sourceKey === 'documents' && entry.revision === '2026.11.01.1'
  )!;
  const current = history.find(
    (entry) => entry.sourceKey === 'documents' && entry.revision === '2026.11.02.1'
  )!;
  expect(current.predecessor).toBe(previous.revision);
  expect(current.version.artifactDigest).not.toBe(previous.version.artifactDigest);
  const { presentation: oldCopy, ...oldManifest } = previous.version.manifest;
  const { presentation: newCopy, ...newManifest } = current.version.manifest;
  expect(newManifest).toEqual(oldManifest);
  expect(newCopy).not.toEqual(oldCopy);
  const {
    revision: oldRevision,
    predecessor: oldParent,
    manifest: oldArtifactManifest,
    ...oldArtifact
  } = JSON.parse(previous.artifact);
  const {
    revision: newRevision,
    predecessor: newParent,
    manifest: newArtifactManifest,
    ...newArtifact
  } = JSON.parse(current.artifact);
  expect(newArtifact).toEqual(oldArtifact);
  expect(newRevision).not.toBe(oldRevision);
  expect(newParent).not.toBe(oldParent);
  expect(newArtifactManifest).toEqual(current.version.manifest);
  expect(oldArtifactManifest).toEqual(previous.version.manifest);
});
