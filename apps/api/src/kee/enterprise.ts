import type { PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import { PeerTrustError, type CloudPeerSessionBinding } from '@keeco/identity';
import { signedKeeContribution, type KeeCollaborationReceipt } from '@keeco/contracts';
import { verifyKeeContribution } from './signing.js';

type Actor = { tenantId: string; userId: string };
const columns = `r.id, r.subject_id AS "subjectId",r.mode,r.represented_user_id AS "representedUserId",
  r.membership_id AS "membershipId",r.membership_revision::int AS "membershipRevision",
  r.grant_id AS "grantId",r.grant_revision::int AS "grantRevision",r.device_id AS "deviceId",
  r.session_id AS "sessionId",r.recorded_at AS "recordedAt",r.record,
  CASE WHEN r.operation='observe' THEN (SELECT count(*)::int FROM kee_observed_receipts observed WHERE observed.observation=r.id) END AS "observedCount"`;

// Read at the recipient's current membership revision. A removed member cannot
// recover material through a cached grant, and a later invitation starts fresh.
export async function enterpriseKeeRecords(
  db: PoolClient,
  actor: Actor,
  sessionId: string,
  principalType: 'human' | 'agent' = 'human',
  principalId = actor.userId
) {
  return (
    await db.query<KeeCollaborationReceipt>(
      `SELECT ${columns}
    FROM kee_collaboration_receipts r JOIN kee_collaboration_audience a ON a.receipt_id=r.id
    JOIN session_memberships m ON m.id=a.membership_id AND m.policy_revision=a.revision
    JOIN sessions s ON s.id=m.session_id AND s.tenant_id=m.tenant_id
    WHERE r.tenant_id=$1 AND r.session_id=$2 AND m.session_id=r.session_id AND m.tenant_id=r.tenant_id
    AND m.principal_type=$3 AND m.principal_id=$4 AND m.status='active' AND s.lifecycle!='tombstoned'
    ORDER BY r.recorded_at DESC,r.id DESC`,
      [actor.tenantId, sessionId, principalType, principalId]
    )
  ).rows;
}

export async function collaborateWithKee(
  db: PoolClient,
  actor: Actor,
  binding: CloudPeerSessionBinding,
  identity: string | undefined,
  body: unknown
) {
  const parsed = signedKeeContribution.safeParse(body);
  if (!parsed.success) throw new PeerTrustError('kee_invalid_record', 400);
  const { record, signature } = parsed.data;
  const target = record.target;
  if (
    identity !== record.identity ||
    target.sessionId !== binding.sessionId ||
    target.targetDeviceId !== binding.instanceId ||
    target.pairingId !== binding.pairingId ||
    target.grantId !== binding.grantId ||
    !verifyKeeContribution(record, signature)
  )
    throw new PeerTrustError('kee_identity_mismatch');
  const subjectId = identity.split('.')[0]!;
  const membership = async (kind: 'human' | 'agent', id: string) =>
    (
      await db.query<{
        id: string;
        policy_revision: number;
        role: string;
      }>(
        `SELECT m.id,m.policy_revision,m.role FROM session_memberships m JOIN sessions s ON s.id=m.session_id AND s.tenant_id=m.tenant_id
    WHERE m.tenant_id=$1 AND m.session_id=$2 AND m.principal_type=$3 AND m.principal_id=$4
    AND m.status='active' AND s.lifecycle='open' FOR SHARE OF m,s`,
        [actor.tenantId, binding.sessionId, kind, id]
      )
    ).rows[0];
  const human = await membership('human', actor.userId);
  const member = record.mode === 'self' ? await membership('agent', subjectId) : human;
  if (
    !human ||
    !member ||
    (record.operation === 'publish' && !['owner', 'editor'].includes(member.role))
  )
    throw new PeerTrustError('kee_session_permission_denied');
  await db.query(
    'INSERT INTO kee_enterprise_subjects(subject_id,identity_card,account_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [subjectId, identity, binding.accountId]
  );
  if (
    !(
      await db.query(
        'SELECT 1 FROM kee_enterprise_subjects WHERE subject_id=$1 AND identity_card=$2 AND account_id=$3',
        [subjectId, identity, binding.accountId]
      )
    ).rowCount
  )
    throw new PeerTrustError('kee_identity_mismatch');
  const previouslyShared =
    record.operation === 'observe'
      ? (
          await enterpriseKeeRecords(
            db,
            actor,
            binding.sessionId,
            record.mode === 'self' ? 'agent' : 'human',
            record.mode === 'self' ? subjectId : actor.userId
          )
        ).filter((r) => r.record.operation === 'publish')
      : [];
  const id = newEntityId();
  const inserted = await db.query(
    `INSERT INTO kee_collaboration_receipts(id,tenant_id,session_id,account_id,subject_id,signature,operation,record,mode,represented_user_id,membership_id,membership_revision,grant_id,grant_revision,device_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT(signature) DO NOTHING`,
    [
      id,
      actor.tenantId,
      binding.sessionId,
      binding.accountId,
      subjectId,
      signature,
      record.operation,
      JSON.stringify(record),
      record.mode,
      record.mode === 'self' ? null : actor.userId,
      member.id,
      member.policy_revision,
      binding.grantId,
      binding.revision,
      binding.deviceId
    ]
  );
  if (inserted.rowCount)
    await db.query(
      `INSERT INTO kee_collaboration_audience(receipt_id,membership_id,revision)
    SELECT $1,id,policy_revision FROM session_memberships WHERE tenant_id=$2 AND session_id=$3 AND status='active'
    AND ($4='publish' OR id=$5 OR id=$6)`,
      [id, actor.tenantId, binding.sessionId, record.operation, human.id, member.id]
    );
  const receipt = (
    await db.query<KeeCollaborationReceipt>(
      `SELECT ${columns} FROM kee_collaboration_receipts r
       JOIN kee_collaboration_audience a ON a.receipt_id=r.id AND a.membership_id=$2 AND a.revision=$3
       WHERE r.signature=$1 AND r.membership_id=$4 AND r.membership_revision=$5
       AND r.grant_id=$6 AND r.grant_revision=$7 AND r.device_id=$8 AND r.account_id=$9`,
      [
        signature,
        human.id,
        human.policy_revision,
        member.id,
        member.policy_revision,
        binding.grantId,
        binding.revision,
        binding.deviceId,
        binding.accountId
      ]
    )
  ).rows[0];
  if (!receipt) throw new PeerTrustError('kee_receipt_authority_changed', 409);
  if (record.operation !== 'observe') return { receipt, records: [] };
  let bytes = 0;
  const observedNow: KeeCollaborationReceipt[] = [];
  if (inserted.rowCount)
    for (const entry of previouslyShared) {
      bytes += Buffer.byteLength(JSON.stringify(entry)) + 1;
      if (bytes > 96 * 1024) break;
      observedNow.push(entry);
    }
  if (observedNow.length)
    await db.query(
      'INSERT INTO kee_observed_receipts(observation,publication) SELECT $1,unnest($2::text[])',
      [receipt.id, observedNow.map((r) => r.id)]
    );
  const observed = await db.query<{ publication: string }>(
    'SELECT publication FROM kee_observed_receipts WHERE observation=$1',
    [receipt.id]
  );
  const ids = new Set(observed.rows.map((r) => r.publication));
  return {
    receipt: { ...receipt, observedCount: ids.size },
    records: previouslyShared.filter((r) => ids.has(r.id))
  };
}
