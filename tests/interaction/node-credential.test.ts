import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import {
  readNodeCredential,
  writeNodeCredential
} from '../../apps/cli/src/interaction-node-credential.js';

const directories: string[] = [];
afterEach(() => {
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'keeco-node-credential-'));
  directories.push(directory);
  return {
    path: join(directory, 'credential.json'),
    credential: {
      claims: {
        nodeId: newEntityId(),
        accountId: newEntityId(),
        deviceId: newEntityId(),
        kinds: ['browser' as const],
        providers: ['playwright'],
        authorityDomain: 'credential-test'
      },
      secret: randomBytes(32).toString('hex')
    }
  };
}

describe('persistent node credential sealing', () => {
  it('migrates plaintext atomically without changing the node/account/device identity', () => {
    const { path, credential } = fixture();
    const box = new SecretsBox({ masterKey: generateMasterKey() });
    writeFileSync(path, JSON.stringify(credential), { mode: 0o644 });
    expect(readNodeCredential(path, box)).toEqual(credential);
    expect(readFileSync(path, 'utf8')).not.toContain(credential.secret);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readNodeCredential(path, box)).toEqual(credential);
  });
  it('rejects claims tampering and leaves the original bytes intact on failure', () => {
    const { path, credential } = fixture();
    const box = new SecretsBox({ masterKey: generateMasterKey() });
    writeNodeCredential(path, credential, box);
    const file = JSON.parse(readFileSync(path, 'utf8'));
    file.claims.accountId = newEntityId();
    writeFileSync(path, JSON.stringify(file));
    const before = readFileSync(path, 'utf8');
    expect(() => readNodeCredential(path, box)).toThrow();
    expect(readFileSync(path, 'utf8')).toBe(before);
  });
  it('rotates ciphertext with a retained old key and preserves all authority claims', () => {
    const { path, credential } = fixture();
    const previous = generateMasterKey();
    writeNodeCredential(path, credential, new SecretsBox({ masterKey: previous }));
    const before = readFileSync(path, 'utf8');
    const active = generateMasterKey();
    expect(
      readNodeCredential(
        path,
        new SecretsBox({ masterKey: active, previousMasterKeys: [previous] })
      )
    ).toEqual(credential);
    expect(readFileSync(path, 'utf8')).not.toBe(before);
    expect(readNodeCredential(path, new SecretsBox({ masterKey: active }))).toEqual(credential);
  });
  it('preserves the recoverable file when the key is missing or wrong', () => {
    const { path, credential } = fixture();
    writeNodeCredential(path, credential, new SecretsBox({ masterKey: generateMasterKey() }));
    const before = readFileSync(path, 'utf8');
    expect(() =>
      readNodeCredential(path, new SecretsBox({ masterKey: generateMasterKey() }))
    ).toThrow();
    expect(readFileSync(path, 'utf8')).toBe(before);
  });
});
