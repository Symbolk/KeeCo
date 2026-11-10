// Read-only proof against a disposable copy. Run inside the private dev network.
// Never prints tokens, digests, ciphertext, identifiers, or secret material.
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import YAML from 'yaml';
import pg from 'pg';
import { SecretsBox } from '../../packages/secrets/dist/index.js';
import {
  GatewayKeyService,
  InMemoryGatewayApiKeyStore
} from '../../packages/model-gateway/dist/index.js';
import { schemeMatches } from '../../packages/model-gateway/dist/access/hashing.js';

const [configPath, privateDirectory, databaseName, reportPath] = process.argv.slice(2);
if (
  !configPath ||
  !privateDirectory ||
  !reportPath ||
  !/^keeco_prod_rehearsal_\d{8}$/.test(databaseName ?? '')
) {
  throw new Error('Required: CONFIG PRIVATE_DIRECTORY keeco_prod_rehearsal_YYYYMMDD REPORT');
}
const config = YAML.parse(await readFile(configPath, 'utf8'));
const url = new URL(config.database.connectionString);
url.pathname = `/${databaseName}`;
const gatewaySecrets = JSON.parse(
  await readFile(`${privateDirectory}/gateway-secrets.json`, 'utf8')
);
const apiSecrets = JSON.parse(await readFile(`${privateDirectory}/api-secrets.json`, 'utf8'));
const oldBox = new SecretsBox({
  masterKey: gatewaySecrets.masterKey,
  previousMasterKeys: [apiSecrets.masterKey]
});
const newBox = new SecretsBox({ masterKey: randomBytes(32).toString('base64') });
const pepper = Buffer.from(gatewaySecrets.legacyKeyPepper, 'utf8');
const client = new pg.Client({ connectionString: url.toString() });
const report = {
  databaseName,
  sourceReadOnly: true,
  sameApiGatewayPepper: apiSecrets.legacyKeyPepper === gatewaySecrets.legacyKeyPepper,
  groups: {},
  failures: 0
};
await client.connect();
try {
  await client.query('BEGIN READ ONLY');
  const actual = await client.query('SELECT current_database() AS name');
  if (actual.rows[0].name !== databaseName) throw new Error('Database identity mismatch');
  const { rows } = await client.query('SELECT * FROM public.gateway_api_keys WHERE NOT deleted');
  for (const row of rows) {
    const scheme = row.token_hash.startsWith('v2:')
      ? 'legacy-hmac-sha256-b64'
      : 'legacy-sha256-hex';
    const label = `${row.purpose}/${row.status}/${scheme}`;
    const counts = (report.groups[label] ??= {
      rows: 0,
      noCiphertext: 0,
      decrypted: 0,
      hashMatched: 0,
      reencryptedUnchanged: 0,
      authenticatedTwice: 0,
      inactiveRejected: 0,
      failures: 0
    });
    counts.rows++;
    if (!row.token_ciphertext) {
      counts.noCiphertext++;
      continue;
    }
    try {
      const token = oldBox.decrypt(row.token_ciphertext);
      counts.decrypted++;
      if (!schemeMatches(token, scheme, row.token_hash, pepper)) throw new Error('Digest mismatch');
      counts.hashMatched++;
      if (newBox.decrypt(newBox.encrypt(token)) !== token) throw new Error('Roundtrip mismatch');
      counts.reencryptedUnchanged++;
      const store = new InMemoryGatewayApiKeyStore();
      // Source IDs remain read-only locators in this in-memory verification.
      await store.insert({
        id: row.id,
        tenantId: row.tenant_id,
        userId: row.user_id,
        name: row.name,
        tokenHash: row.token_hash,
        tokenPreview: row.token_preview,
        scopes: row.scopes ?? {},
        status: row.status,
        expiresAt: row.expires_at?.toISOString() ?? null,
        lastUsedAt: null,
        revokedAt: row.revoked_at?.toISOString() ?? null,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        serviceAccountId: row.service_account_id,
        purpose: row.purpose,
        appKind: row.app_kind,
        rotationDueAt: row.rotation_due_at?.toISOString() ?? null,
        replacementKeyId: null,
        hashScheme: scheme
      });
      const service = new GatewayKeyService(store, { legacyPepper: pepper });
      const inactive =
        row.status !== 'active' ||
        (row.expires_at && row.expires_at <= new Date()) ||
        (row.rotation_due_at && row.rotation_due_at <= new Date());
      if (inactive) {
        let rejected = false;
        try {
          await service.verify(token);
        } catch (error) {
          rejected = [
            'gateway_key_revoked',
            'gateway_key_expired',
            'gateway_key_rotation_due'
          ].includes(error.code);
        }
        if (!rejected) throw new Error('Inactive accepted');
        counts.inactiveRejected++;
      } else {
        await service.verify(token);
        await service.verify(token);
        counts.authenticatedTwice++;
      }
    } catch {
      counts.failures++;
      report.failures++;
    }
  }
  await client.query('ROLLBACK');
} finally {
  await client.end();
}
await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
console.log(JSON.stringify(report));
if (report.failures) process.exitCode = 1;
