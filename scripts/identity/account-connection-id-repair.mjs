// Repair a verified remote-account reference, never the local account identity.
import { DatabaseSync, backup } from 'node:sqlite';
import { chmod, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// Validation only: the new ID was allocated by the trusted server maintenance
// tool. Keep this repair runnable with the desktop's bundled Node, without npm.
const isEntityId = (s) =>
  typeof s === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);

const qi = (s) => '"' + s.replaceAll('"', '""') + '"';
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function snapshots(db, mapping, expected) {
  const out = {};
  for (const { name } of db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()) {
    const rows = db.prepare(`SELECT * FROM ${qi(name)}`).all();
    if (expected && name === 'identity_account_connections') {
      for (const r of rows) if (r.id === mapping.connectionId) r.remote_account_id = mapping.newId;
    }
    out[name] = { rows: rows.length, sha256: hash(rows.map(hash).sort()) };
  }
  return out;
}
export async function repairConnection(filename, backupPath, mapping) {
  if (!isEntityId(mapping.newId) || !/^acct:[A-Za-z0-9_-]{1,200}$/.test(mapping.oldId))
    throw Error('Only verified legacy-to-UUID-v7 reference repair is supported');
  if (
    await stat(backupPath).then(
      () => true,
      (e) => {
        if (e.code === 'ENOENT') return false;
        throw e;
      }
    )
  )
    throw Error('Backup path already exists');
  const db = new DatabaseSync(filename);
  try {
    db.exec('PRAGMA busy_timeout=10000');
    await backup(db, backupPath);
    await chmod(backupPath, 0o600);
    db.exec('BEGIN IMMEDIATE');
    const r = db
      .prepare('SELECT * FROM identity_account_connections WHERE id=?')
      .get(mapping.connectionId);
    if (
      !r ||
      r.remote_account_id !== mapping.oldId ||
      r.base_url !== mapping.baseUrl ||
      r.device_id !== mapping.deviceId ||
      r.state !== 'connected'
    )
      throw Error('Local connection identity changed');
    const expected = snapshots(db, mapping, true);
    db.prepare(
      'UPDATE identity_account_connections SET remote_account_id=? WHERE id=? AND remote_account_id=?'
    ).run(mapping.newId, mapping.connectionId, mapping.oldId);
    if (JSON.stringify(snapshots(db, mapping, false)) !== JSON.stringify(expected))
      throw Error('Unexpected local data change');
    if (db.prepare('PRAGMA foreign_key_check').all().length)
      throw Error('Local foreign key violation');
    db.exec('COMMIT');
    return {
      applied: true,
      connectionId: mapping.connectionId,
      oldId: mapping.oldId,
      newId: mapping.newId,
      verifiedTables: Object.keys(expected).length,
      deviceCredentialPreserved: true
    };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
    db.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, filename, backupPath, oldId, newId, connectionId, deviceId, baseUrl] =
    process.argv.slice(2);
  if (mode !== '--apply' || !baseUrl)
    throw Error('Usage: --apply SQLITE BACKUP OLD_ID NEW_ID CONNECTION_ID DEVICE_ID ORIGIN');
  repairConnection(filename, backupPath, { oldId, newId, connectionId, deviceId, baseUrl })
    .then((r) => console.log(JSON.stringify(r)))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
