import { expect, it } from 'vitest';
// @ts-expect-error plain-JS release tooling
import {
  checkMacSigning,
  notarizationCredentials,
  verifyMacRelease
} from '../scripts/release/mac-signing.mjs';

it('refuses missing, partial or ambiguous credentials instead of skipping notarization', () => {
  expect(() => notarizationCredentials({})).toThrow('exactly one');
  expect(() => notarizationCredentials({ APPLE_ID: 'private@example.test' })).toThrow(
    'APPLE_APP_SPECIFIC_PASSWORD'
  );
  expect(() =>
    notarizationCredentials({ APPLE_KEYCHAIN_PROFILE: 'release', APPLE_ID: 'private@example.test' })
  ).toThrow('exactly one');
  expect(() => notarizationCredentials({ APPLE_KEYCHAIN: '/private/keychain' })).toThrow(
    'APPLE_KEYCHAIN_PROFILE'
  );
  expect(notarizationCredentials({ APPLE_KEYCHAIN_PROFILE: 'release' })).toBe('keychain');
  expect(
    notarizationCredentials({
      APPLE_ID: 'private@example.test',
      APPLE_APP_SPECIFIC_PASSWORD: 'secret',
      APPLE_TEAM_ID: 'TEAM'
    })
  ).toBe('apple-id');
});

it('reports toolchain, certificate and credential blockers without leaking secrets', () => {
  const failures = checkMacSigning({
    platform: 'darwin',
    env: { APPLE_APP_SPECIFIC_PASSWORD: 'do-not-print-this' },
    run: () => ({ status: 1, stdout: '', stderr: 'do-not-print-this' })
  });
  expect(failures.join('\n')).toContain('license agreement');
  expect(failures.join('\n')).toContain('Developer ID Application');
  expect(failures.join('\n')).toContain('APPLE_ID');
  expect(failures.join('\n')).not.toContain('do-not-print-this');
});

it('does not treat an Apple Development certificate as a distribution identity', () => {
  const failures = checkMacSigning({
    platform: 'darwin',
    env: { APPLE_KEYCHAIN_PROFILE: 'release' },
    run: () => ({ status: 0, stdout: '1) ABC "Apple Development: Example"', stderr: '' })
  });
  expect(failures).toHaveLength(1);
  expect(failures[0]).toContain('Developer ID Application');
});

const validResult = (command: string, args: string[]) => ({
  status: 0,
  stdout: '',
  stderr:
    command === 'codesign' && args[0] === '-dv'
      ? 'Authority=Developer ID Application: Example (TEAM)\nCodeDirectory flags=0x10000(runtime)\n'
      : command === 'spctl'
        ? 'accepted\nsource=Notarized Developer ID\n'
        : ''
});

it('requires a valid stapled ticket even when codesign succeeds', () => {
  expect(() =>
    verifyMacRelease('/tmp/KeeCo.app', (command: string, args: string[]) =>
      command === 'xcrun' ? { status: 1 } : validResult(command, args)
    )
  ).toThrow('stapled');
});

it('rejects local Gatekeeper approval without notarized Developer ID provenance', () => {
  expect(() =>
    verifyMacRelease('/tmp/KeeCo.app', (command: string, args: string[]) =>
      command === 'spctl' ? { status: 0, stderr: 'source=Local Rule' } : validResult(command, args)
    )
  ).toThrow('Gatekeeper');
});

it('accepts strict Developer ID, hardened runtime, ticket and Gatekeeper verification together', () => {
  expect(() => verifyMacRelease('/tmp/KeeCo.app', validResult)).not.toThrow();
  expect(() => verifyMacRelease('/tmp/KeeCo.app', () => ({ status: 1 }))).toThrow('signature');
  expect(() =>
    verifyMacRelease('/tmp/KeeCo.app', (command: string, args: string[]) =>
      command === 'codesign' && args[0] === '-dv'
        ? { status: 0, stderr: 'Signature=adhoc\n' }
        : validResult(command, args)
    )
  ).toThrow('Developer ID');
});
