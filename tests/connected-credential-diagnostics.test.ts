import { expect, it } from 'vitest';
import { connectedCredentialDiagnostics } from '../scripts/acceptance/connected-credential-diagnostics.js';

it('preserves a whitelisted underlying code and stage without recording secret material', async () => {
  const original = Object.assign(new Error('private-key-and-ciphertext'), {
    code: 'host_control_closed'
  });
  const diagnostics = connectedCredentialDiagnostics({
    activeKeyId: async () => 'slot',
    seal: async () => '',
    unseal: async () => {
      throw original;
    }
  });
  await expect(diagnostics.sealer.unseal('private-ciphertext')).rejects.toBe(original);
  const explained = diagnostics.explain(
    Object.assign(new Error('mapped'), { code: 'OUTBOUND_SECRETS_UNAVAILABLE' })
  );
  expect(explained).toMatchObject({
    message: 'OUTBOUND_SECRETS_UNAVAILABLE (unseal:host_control_closed)',
    phase: 'unseal',
    secretsCode: 'host_control_closed'
  });
  expect(JSON.stringify(explained)).not.toMatch(/private|ciphertext/);
  expect(explained).not.toHaveProperty('cause');
});

it('does not publish arbitrary upstream codes or rewrite unrelated failures', async () => {
  const diagnostics = connectedCredentialDiagnostics({
    activeKeyId: async () => 'slot',
    seal: async () => '',
    unseal: async () => {
      throw { code: 'sensitive-upstream-value' };
    }
  });
  await expect(diagnostics.sealer.unseal('private')).rejects.toEqual({
    code: 'sensitive-upstream-value'
  });
  expect(diagnostics.explain({ code: 'OUTBOUND_SECRETS_UNAVAILABLE' })).toMatchObject({
    secretsCode: 'unclassified'
  });
  const unrelated = new Error('unrelated');
  expect(diagnostics.explain(unrelated)).toBe(unrelated);
});
