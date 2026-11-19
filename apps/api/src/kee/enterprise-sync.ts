import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { PoolClient } from 'pg';
import { PeerTrustError, type CloudPeerSessionBinding } from '@keeco/identity';
import { keeSyncPart, type KeeSnapshotRef } from '@keeco/contracts';
import { verifyKeeSync } from './signing.js';

// Both the source grant and its issuing device must still be live when reading a private replica.
const live = ` FROM kee_sync_streams k JOIN identity_peer_grants g ON g.id=k.grant_id AND g.revision=k.grant_revision
  JOIN sessions s ON s.id=k.session_id AND s.lifecycle<>'tombstoned'
  JOIN session_memberships m ON m.session_id=s.id AND m.tenant_id=s.tenant_id
    AND m.principal_type='human' AND m.principal_id=$3 AND m.status='active'
  JOIN identity_login_devices d ON d.id=k.device_id AND d.account_id=k.account_id AND d.blocked_at IS NULL
  JOIN identity_pairing_invitations pair ON pair.id=g.pairing_id AND pair.revoked_at IS NULL AND pair.consumed_device_id=d.id
  JOIN identity_device_credential_generations gen ON gen.device_id=d.id AND gen.generation=k.device_generation AND gen.retired_at IS NULL AND gen.issued_via='pairing:'||pair.id
  WHERE k.account_id=$1 AND k.session_id=$2 AND k.updated_at>clock_timestamp()-interval '2 minutes' AND (k.header->>'issuedAt')::timestamptz>clock_timestamp()-interval '2 minutes' AND k.published_revision>0 AND k.header->>'stopped'='false'
  AND g.revoked_at IS NULL AND g.expires_at>GREATEST(clock_timestamp(),COALESCE((SELECT floor FROM identity_trust_clock WHERE singleton=1),now()))
  AND (gen.expires_at IS NULL OR gen.expires_at>GREATEST(clock_timestamp(),COALESCE((SELECT floor FROM identity_trust_clock WHERE singleton=1),now())))`;
export async function snapshotRefs(
  db: PoolClient,
  accountId: string,
  sessionId: string,
  userId: string
) {
  return (
    await db.query<KeeSnapshotRef>(
      `SELECT k.id AS stream,k.published_revision::int AS revision,(k.header->>'parts')::int AS parts,
    k.header->>'digest' AS digest,k.subject_id AS "subjectId",k.session_id AS "sessionId",k.source_session AS "sourceSession",k.title,k.updated_at AS "updatedAt"` +
        live +
        ' ORDER BY k.updated_at DESC,k.id',
      [accountId, sessionId, userId]
    )
  ).rows;
}
export async function readSnapshotPart(
  db: PoolClient,
  account: string,
  session: string,
  userId: string,
  stream: string,
  revision: number,
  part: number
) {
  const row = (
    await db.query(
      'SELECT (SELECT data FROM kee_sync_parts p WHERE p.stream=k.id AND p.revision=k.published_revision AND p.part=$6) AS data' +
        live +
        ' AND k.id=$4 AND k.published_revision=$5',
      [account, session, userId, stream, revision, part]
    )
  ).rows[0];
  if (typeof row?.data !== 'string') throw new PeerTrustError('kee_snapshot_changed', 409);
  return { data: row.data };
}
export async function receiveSnapshot(
  db: PoolClient,
  binding: CloudPeerSessionBinding,
  card: string | undefined,
  body: unknown
) {
  const parsed = keeSyncPart.safeParse(body);
  if (!parsed.success) throw new PeerTrustError('kee_snapshot_invalid', 400);
  const { header: h, part, data, signature } = parsed.data,
    t = h.target;
  if (
    !card ||
    h.identity !== card ||
    t.grantId !== binding.grantId ||
    t.pairingId !== binding.pairingId ||
    t.targetDeviceId !== binding.instanceId ||
    t.sessionId !== binding.sessionId ||
    !verifyKeeSync(h, signature)
  )
    throw new PeerTrustError('kee_identity_mismatch');
  const age = Date.now() - Date.parse(h.issuedAt);
  if (age < -15000 || age >= 120000) throw new PeerTrustError('kee_source_proof_expired', 409);
  const subject = card.split('.')[0]!;
  await db.query(
    'INSERT INTO kee_enterprise_subjects(subject_id,identity_card,account_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [subject, card, binding.accountId]
  );
  if (
    !(
      await db.query(
        'SELECT 1 FROM kee_enterprise_subjects WHERE subject_id=$1 AND identity_card=$2 AND account_id=$3',
        [subject, card, binding.accountId]
      )
    ).rowCount
  )
    throw new PeerTrustError('kee_identity_mismatch');
  await db.query(
    `INSERT INTO kee_sync_streams(id,account_id,subject_id,grant_id,grant_revision,device_id,device_generation,session_id,source_session)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
    [
      h.stream,
      binding.accountId,
      subject,
      binding.grantId,
      binding.revision,
      binding.deviceId,
      binding.credentialGeneration,
      binding.sessionId,
      h.sourceSession
    ]
  );
  const row = (
    await db.query(
      `SELECT * FROM kee_sync_streams WHERE id=$1 AND grant_id=$2 AND grant_revision=$3 AND device_id=$4
    AND account_id=$5 AND subject_id=$6 AND session_id=$7 AND source_session=$8 FOR UPDATE`,
      [
        h.stream,
        binding.grantId,
        binding.revision,
        binding.deviceId,
        binding.accountId,
        subject,
        binding.sessionId,
        h.sourceSession
      ]
    )
  ).rows[0];
  if (
    !row ||
    Number(row.published_revision) > h.revision ||
    Number(row.pending_revision) > h.revision
  )
    throw new PeerTrustError('kee_snapshot_changed', 409);
  if (Number(row.published_revision) === h.revision) {
    if (
      row.header?.digest !== h.digest ||
      row.header?.parts !== h.parts ||
      row.header?.stopped !== h.stopped
    )
      throw new PeerTrustError('kee_snapshot_changed', 409);
    await db.query(
      "UPDATE kee_sync_streams SET updated_at=clock_timestamp(),header=$2,device_generation=$3 WHERE id=$1 AND (header->>'issuedAt')::timestamptz<=$4::timestamptz",
      [h.stream, JSON.stringify(h), binding.credentialGeneration, h.issuedAt]
    );
    return { revision: h.revision, digest: h.digest, complete: true };
  }
  if (h.revision > Number(row.pending_revision)) {
    await db.query('DELETE FROM kee_sync_parts WHERE stream=$1 AND revision<>$2', [
      h.stream,
      row.published_revision
    ]);
    await db.query('UPDATE kee_sync_streams SET pending_revision=$2 WHERE id=$1', [
      h.stream,
      h.revision
    ]);
  }
  await db.query(
    `INSERT INTO kee_sync_parts(stream,revision,part,digest,data) VALUES($1,$2,$3,$4,$5)
     ON CONFLICT(stream,revision,part) DO UPDATE SET digest=excluded.digest,data=excluded.data`,
    [h.stream, h.revision, part, h.digest, data]
  );
  const count = (
    await db.query(
      'SELECT count(*)::int AS n FROM kee_sync_parts WHERE stream=$1 AND revision=$2 AND digest=$3',
      [h.stream, h.revision, h.digest]
    )
  ).rows[0].n;
  if (count < h.parts) return { revision: h.revision, digest: h.digest, complete: false };
  const parts = (
    await db.query(
      'SELECT part,data FROM kee_sync_parts WHERE stream=$1 AND revision=$2 AND digest=$3 ORDER BY part',
      [h.stream, h.revision, h.digest]
    )
  ).rows;
  const raw = Buffer.concat(parts.map((p) => Buffer.from(p.data, 'base64url')));
  if (
    count !== h.parts ||
    parts.some((p, i) => p.part !== i) ||
    createHash('sha256').update(raw).digest('hex') !== h.digest
  ) {
    // Commit the discard so a full retry can recover this revision.
    await db.query('DELETE FROM kee_sync_parts WHERE stream=$1 AND revision=$2', [
      h.stream,
      h.revision
    ]);
    return { revision: h.revision, digest: h.digest, complete: false };
  }
  let title = '';
  if (!h.stopped) {
    const obj = JSON.parse(gunzipSync(raw, { maxOutputLength: 16 * 1024 * 1024 }).toString('utf8'));
    if (
      obj.identity !== card ||
      obj.subjectId !== subject ||
      obj.sessionId !== h.sourceSession ||
      !Array.isArray(obj.events) ||
      !Array.isArray(obj.activity)
    )
      throw new PeerTrustError('kee_snapshot_invalid', 400);
    title = String(obj.title ?? '').slice(0, 200);
  }
  await db.query(
    'UPDATE kee_sync_streams SET header=$2,published_revision=$3,title=$4,device_generation=$5,updated_at=clock_timestamp() WHERE id=$1',
    [h.stream, JSON.stringify(h), h.revision, title, binding.credentialGeneration]
  );
  await db.query('DELETE FROM kee_sync_parts WHERE stream=$1 AND (revision<>$2 OR $3)', [
    h.stream,
    h.revision,
    h.stopped
  ]);
  return { revision: h.revision, digest: h.digest, complete: true };
}
