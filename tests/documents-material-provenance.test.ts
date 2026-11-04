import { expect, it } from 'vitest';
import { canonicalJson } from '@keeco/session';
import {
  peerMaterialProvenance,
  peerMaterialSeparator,
  validatePeerMaterialProvenance
} from '../apps/api/src/local-peer-material-provenance.js';
import type { ModelContentPart } from '@keeco/agent-protocol';
const digest = `sha256:${'a'.repeat(64)}`;
function fixture(kind: 'docx' | 'text' | 'image') {
  const mediaType =
    kind === 'docx'
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : kind === 'text'
        ? 'text/plain'
        : 'image/png';
  const text = 'original prepared content';
  const source = { kind: 'attachment' as const, attachmentId: 'attachment', digest, mediaType };
  const parts: ModelContentPart[] =
    kind === 'image'
      ? [
          { type: 'text', text },
          { type: 'image', source }
        ]
      : [
          {
            type: 'text',
            text,
            source: {
              ...source,
              processing: kind === 'docx' ? 'document-parse-v1' : 'plain-text-v1'
            }
          }
        ];
  const material = {
    attachmentId: 'attachment',
    digest,
    content: { text, contentDigest: digest, contentParts: parts }
  };
  const envelope = canonicalJson({
    context: {},
    materials: [{ attachmentId: 'attachment', digest, contentDigest: digest, content: text }]
  });
  return {
    prompt: 'request' + peerMaterialSeparator + envelope,
    orderKey: 'peer:original',
    provenance: peerMaterialProvenance('peer:original', envelope, [material]),
    parts: kind === 'image' ? parts : [],
    metadata: async () => ({ id: 'attachment', artifactId: 'artifact', digest, mediaType })
  };
}
it('refuses historical structured prompt material without processing evidence', async () => {
  const { provenance: _proof, ...input } = fixture('docx');
  await expect(validatePeerMaterialProvenance(input)).rejects.toThrow('provenance_unavailable');
});
it('refuses a lost native source without mistaking the companion text for free content', async () => {
  const input = fixture('image');
  input.parts = [input.parts[0]!];
  await expect(validatePeerMaterialProvenance(input)).rejects.toThrow('provenance_unavailable');
});
it('permits original native metadata companion and historical plain text', async () => {
  expect((await validatePeerMaterialProvenance(fixture('image'))).documents).toBe(false);
  const { provenance: _proof, ...input } = fixture('text');
  expect((await validatePeerMaterialProvenance(input)).documents).toBe(false);
});
it('rejects changed envelope, order, metadata, processing and injected source-less content', async () => {
  const input = fixture('docx');
  for (const next of [
    { ...input, prompt: input.prompt + ' ' },
    { ...input, orderKey: 'different' },
    {
      ...input,
      metadata: async () => ({
        id: 'attachment',
        artifactId: 'artifact',
        digest: `sha256:${'b'.repeat(64)}`,
        mediaType: 'text/plain'
      })
    },
    {
      ...input,
      provenance: {
        ...input.provenance,
        materials: input.provenance.materials.map((item) => ({
          ...item,
          processing: 'plain-text-v1' as const
        }))
      }
    },
    { ...input, parts: [{ type: 'text' as const, text: 'unproved cache' }] }
  ])
    await expect(validatePeerMaterialProvenance(next)).rejects.toThrow('provenance_invalid');
});
