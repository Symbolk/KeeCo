import type { SessionSqliteDatabase, SessionSqlStatement } from './sqlite.js';
import { applyDomainMigrations } from '@keeco/storage/driver';
export interface SessionPeerBinding {
  pairingId: string;
  grantId: string;
  revision: number;
  deviceId: string;
  sessionId: string;
}
/** Scope an original draft credential, not a second submission/retry ledger. */
export class SqliteSessionPeerAccess {
  constructor(private readonly db: SessionSqliteDatabase) {}
  static commitGuard(binding: SessionPeerBinding, action: string): SessionSqlStatement {
    if (binding.grantId === binding.pairingId)
      return {
        sql: `SELECT 1 FROM identity_peer_pairings
          WHERE id=? AND peer_device_id=? AND state='paired' AND acknowledged=1
            AND revocation_pending=0 AND use_owner_sessions=1 AND ?=1`,
        params: [binding.pairingId, binding.deviceId, binding.revision],
        expectRows: 1
      };
    return {
      sql: `SELECT g.id FROM identity_peer_grants g JOIN identity_peer_pairings p ON p.id=g.pairing_id
        WHERE g.id=? AND g.revision=? AND p.id=? AND p.peer_device_id=? AND p.state='paired'
          AND g.revoked_at IS NULL AND g.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')
          AND g.action='session.access'
          AND EXISTS(SELECT 1 FROM json_each(g.scope_json,'$.session.sessionIds') WHERE value=?)
          AND EXISTS(SELECT 1 FROM json_each(g.scope_json,'$.session.actions') WHERE value=?)`,
      params: [
        binding.grantId,
        binding.revision,
        binding.pairingId,
        binding.deviceId,
        binding.sessionId,
        action
      ],
      expectRows: 1
    };
  }
  async guard<T>(binding: SessionPeerBinding, action: string, work: () => Promise<T>): Promise<T> {
    if (!this.db.withCommitGuard) throw new Error('peer_commit_guard_unavailable');
    return this.db.withCommitGuard([SqliteSessionPeerAccess.commitGuard(binding, action)], work);
  }
  async initialize() {
    await this.db.migrate('session-peer-draft-binding', 1, [
      {
        sql: 'ALTER TABLE session_drafts ADD COLUMN peer_binding TEXT CHECK(peer_binding IS NULL OR json_valid(peer_binding))'
      }
    ]);
    await applyDomainMigrations(this.db, 'session-peer-admission-fence', [
      {
        version: 1,
        statements: [
          {
            sql: `CREATE TRIGGER session_peer_input_admission BEFORE INSERT ON session_inputs
        WHEN json_extract(NEW.authority_ceiling,'$.peerAccess') IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM identity_peer_grants g JOIN identity_peer_pairings p ON p.id=g.pairing_id
          JOIN session_drafts d ON d.tenant_id=NEW.tenant_id AND d.actor_id=NEW.actor_id
          WHERE g.id=json_extract(NEW.authority_ceiling,'$.peerAccess.grantId')
            AND g.revision=json_extract(NEW.authority_ceiling,'$.peerAccess.revision')
            AND p.id=json_extract(NEW.authority_ceiling,'$.peerAccess.pairingId')
            AND p.peer_device_id=json_extract(NEW.authority_ceiling,'$.peerAccess.deviceId')
            AND p.state='paired' AND g.revoked_at IS NULL
            AND g.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')
            AND g.action='session.access'
            AND json_extract(NEW.authority_ceiling,'$.peerAccess.sessionId')=NEW.session_id
            AND EXISTS(SELECT 1 FROM json_each(g.scope_json,'$.session.sessionIds') WHERE value=NEW.session_id)
            AND EXISTS(SELECT 1 FROM json_each(g.scope_json,'$.session.actions') WHERE value='input.submit')
            AND json_extract(d.peer_binding,'$.grantId')=g.id
            AND json_extract(d.peer_binding,'$.revision')=g.revision
            AND json_extract(d.peer_binding,'$.sessionId')=NEW.session_id
        ) BEGIN SELECT RAISE(ABORT,'peer_session_authorization_revoked'); END`
          }
        ]
      },
      {
        version: 2,
        statements: [
          { sql: 'DROP TRIGGER session_peer_input_admission' },
          {
            sql: `CREATE TRIGGER session_peer_input_admission BEFORE INSERT ON session_inputs
        WHEN json_extract(NEW.authority_ceiling,'$.peerAccess') IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM identity_peer_pairings p
          JOIN session_drafts d ON d.tenant_id=NEW.tenant_id AND d.actor_id=NEW.actor_id
          WHERE p.id=json_extract(NEW.authority_ceiling,'$.peerAccess.pairingId')
            AND p.peer_device_id=json_extract(NEW.authority_ceiling,'$.peerAccess.deviceId')
            AND p.state='paired'
            AND json_extract(NEW.authority_ceiling,'$.peerAccess.sessionId')=NEW.session_id
            AND json_extract(d.peer_binding,'$.grantId')=json_extract(NEW.authority_ceiling,'$.peerAccess.grantId')
            AND json_extract(d.peer_binding,'$.revision')=json_extract(NEW.authority_ceiling,'$.peerAccess.revision')
            AND json_extract(d.peer_binding,'$.sessionId')=NEW.session_id
            AND (
              (json_extract(d.peer_binding,'$.grantId')=p.id
                AND json_extract(d.peer_binding,'$.revision')=1
                AND p.acknowledged=1 AND p.revocation_pending=0 AND p.use_owner_sessions=1
                AND EXISTS (
                  SELECT 1 FROM identity_peer_devices pd
                  JOIN host_owners h ON h.owner_id=pd.owner_id
                  WHERE pd.id=p.local_device_id AND h.owner_user_id=NEW.actor_id AND h.tenant_id=NEW.tenant_id
                ))
              OR EXISTS (
                SELECT 1 FROM identity_peer_grants g
                WHERE g.pairing_id=p.id AND g.id=json_extract(d.peer_binding,'$.grantId')
                  AND g.revision=json_extract(d.peer_binding,'$.revision') AND g.revoked_at IS NULL
                  AND g.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND g.action='session.access'
                  AND EXISTS(SELECT 1 FROM json_each(g.scope_json,'$.session.sessionIds') WHERE value=NEW.session_id)
                  AND EXISTS(SELECT 1 FROM json_each(g.scope_json,'$.session.actions') WHERE value='input.submit')
              )
            )
        ) BEGIN SELECT RAISE(ABORT,'peer_session_authorization_revoked'); END`
          }
        ]
      }
    ]);
  }
  async bindDraft(tenantId: string, actorId: string, token: string, binding: SessionPeerBinding) {
    await this.db.transaction([
      {
        sql: `UPDATE session_drafts SET peer_binding=? WHERE tenant_id=? AND actor_id=? AND submission_token=? AND peer_binding IS NULL AND consumed_at IS NULL`,
        params: [JSON.stringify(binding), tenantId, actorId, token],
        expectRows: 1
      }
    ]);
  }
  async permitsDraft(
    tenantId: string,
    actorId: string,
    token: string,
    binding: SessionPeerBinding
  ) {
    const row = (
      await this.db.query(
        'SELECT peer_binding FROM session_drafts WHERE tenant_id=? AND actor_id=? AND submission_token=?',
        [tenantId, actorId, token]
      )
    ).rows[0];
    if (!row?.peer_binding) return false;
    const saved = JSON.parse(String(row.peer_binding)) as SessionPeerBinding;
    return (
      saved.pairingId === binding.pairingId &&
      saved.grantId === binding.grantId &&
      saved.revision === binding.revision &&
      saved.deviceId === binding.deviceId &&
      saved.sessionId === binding.sessionId
    );
  }
}
