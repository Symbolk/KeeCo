import { expect, it } from 'vitest';
import { sameLocalOwnerExecutionAuthority, type LocalOwnerExecutionProof } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';

const original = (): LocalOwnerExecutionProof => ({
  kind: 'local-owner',
  ownerId: newEntityId(),
  deviceId: newEntityId(),
  proof: { kind: 'loopback', channel: 'trusted-host', verifiedAt: '2026-11-01T10:00:00.000Z' }
});
it('compares separately verified owner authority without rewriting verification times', () => {
  const source = original();
  const current = { ...source, proof: { ...source.proof, verifiedAt: '2026-11-02T11:00:00.000Z' } };
  expect(sameLocalOwnerExecutionAuthority(source, current)).toBe(true);
  expect(source.proof.verifiedAt).toBe('2026-11-01T10:00:00.000Z');
  expect(current.proof.verifiedAt).toBe('2026-11-02T11:00:00.000Z');
});
it.each([
  'owner',
  'device',
  'channel',
  'source-time',
  'current-time',
  'source-missing',
  'current-missing',
  'both-missing'
] as const)('refuses changed or invalid %s authority', (change) => {
  let source: LocalOwnerExecutionProof | undefined = original(),
    current: LocalOwnerExecutionProof | undefined = structuredClone(source);
  if (change === 'owner') current = { ...current, ownerId: newEntityId() };
  if (change === 'device') current = { ...current, deviceId: newEntityId() };
  if (change === 'channel')
    current = { ...current, proof: { ...current.proof, channel: 'loopback' } };
  if (change === 'source-time')
    source = { ...source, proof: { ...source.proof, verifiedAt: 'invalid' } };
  if (change === 'current-time')
    current = { ...current, proof: { ...current.proof, verifiedAt: '' } };
  if (change === 'source-missing' || change === 'both-missing') source = undefined;
  if (change === 'current-missing' || change === 'both-missing') current = undefined;
  expect(sameLocalOwnerExecutionAuthority(source, current)).toBe(false);
});
