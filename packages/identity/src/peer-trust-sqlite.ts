import { applyDomainMigrations } from '@keeco/storage/driver';
import {
  requireDefaultIdentityCrypto,
  assertIdentityCryptoShape,
  type IdentityCryptoPort
} from './platform-crypto.js';
import { newEntityId, isEntityId } from '@keeco/ids';
import type { SqliteOwnerDatabase, SqliteOwnerStatement } from './account-store-sqlite.js';
import type { OutboundCredentialSealer } from './device-trust.js';
import { applyIdentitySqliteMigrations } from './sqlite-schema.js';
import { effectiveTrustNow, trustFloorBump } from './trust-clock.js';
import {
  PeerTrustError,
  type LocalPeerDevice,
  type PeerCertificate,
  type PeerInvitation,
  type PeerListenerSettings,
  type PeerPair,
  type PeerPairReceipt,
  type PeerRelayRoute,
  type PeerPairRequest
} from './peer-trust.js';

const aad = (id: string) => new TextEncoder().encode(`identity-peer:${id}`);
const schema = `
CREATE TABLE identity_peer_devices (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE REFERENCES identity_accounts(id),
 label TEXT NOT NULL, certificate TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE,
 private_key_sealed TEXT NOT NULL, settings TEXT, created_at TEXT NOT NULL);
CREATE TABLE identity_peer_invitations (
 id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES identity_peer_devices(id),
 secret_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, consumed_pair_id TEXT,
 revoked_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE identity_peer_pairings (
 id TEXT PRIMARY KEY, local_device_id TEXT NOT NULL REFERENCES identity_peer_devices(id),
 invitation_id TEXT NOT NULL, peer_device_id TEXT NOT NULL, peer_certificate TEXT NOT NULL,
 peer_fingerprint TEXT NOT NULL, label TEXT NOT NULL, endpoint TEXT,
 direction TEXT NOT NULL CHECK(direction IN ('incoming','outgoing')),
 state TEXT NOT NULL CHECK(state IN ('pending','paired','rejected','revoked')),
 expires_at TEXT NOT NULL, acknowledged INTEGER NOT NULL DEFAULT 0,
 revocation_pending INTEGER NOT NULL DEFAULT 0, invitation_sealed TEXT,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(local_device_id,invitation_id));
CREATE UNIQUE INDEX identity_peer_active ON identity_peer_pairings(local_device_id,peer_device_id)
 WHERE state='paired';
CREATE TABLE identity_peer_grants (
 id TEXT PRIMARY KEY, pairing_id TEXT NOT NULL REFERENCES identity_peer_pairings(id),
 resource_id TEXT NOT NULL REFERENCES identity_peer_devices(id), action TEXT NOT NULL,
 purpose TEXT NOT NULL, expires_at TEXT NOT NULL, revision INTEGER NOT NULL,
 revoked_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE identity_peer_use_credentials (
 id TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES identity_peer_grants(id),
 token_hash TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, grant_revision INTEGER NOT NULL,
 expires_at TEXT NOT NULL);
`;

type Row = Record<string, string | number | null | Uint8Array>;
const localOf = (r: Row): LocalPeerDevice => ({
  deviceId: String(r.id),
  accountId: String(r.account_id),
  label: String(r.label),
  certificate: String(r.certificate),
  fingerprint: String(r.fingerprint)
});
const pairOf = (r: Row): PeerPair => ({
  id: String(r.id),
  localDeviceId: String(r.local_device_id),
  invitationId: String(r.invitation_id),
  peerDeviceId: String(r.peer_device_id),
  peerCertificate: String(r.peer_certificate),
  peerFingerprint: String(r.peer_fingerprint),
  label: String(r.label),
  endpoint: r.endpoint === null ? null : String(r.endpoint),
  direction: r.direction as PeerPair['direction'],
  state: r.state as PeerPair['state'],
  expiresAt: String(r.expires_at),
  acknowledged: r.acknowledged === 1,
  revocationPending: r.revocation_pending === 1,
  webRtcExpiresAt: r.webrtc_expires_at == null ? null : String(r.webrtc_expires_at),
  relayRoutes: JSON.parse(String(r.relay_routes ?? '[]')) as PeerRelayRoute[]
});

/** Identity's existing SQLite owner and host-key sealer own all trust facts. */
export class SqlitePeerTrustStore {
  private constructor(
    readonly db: SqliteOwnerDatabase,
    private readonly sealer: OutboundCredentialSealer,
    private readonly now: () => Date,
    readonly crypto: IdentityCryptoPort
  ) {}

  static async open(
    db: SqliteOwnerDatabase,
    sealer: OutboundCredentialSealer,
    now = () => new Date(),
    crypto: IdentityCryptoPort = requireDefaultIdentityCrypto()
  ) {
    assertIdentityCryptoShape(crypto);
    await applyIdentitySqliteMigrations(db);
    const current = Number(
      (
        await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
          'identity-peer-trust'
        ])
      ).rows[0]?.version ?? 0
    );
    if (current > 6) throw new PeerTrustError('peer_schema_newer_than_runtime', 503);
    await applyDomainMigrations(db, 'identity-peer-trust', [
      { version: 1, statements: [{ sql: schema, script: true }] },
      {
        version: 2,
        statements: [
          {
            script: true,
            sql: `
      CREATE TRIGGER identity_peer_device_created AFTER INSERT ON identity_peer_devices BEGIN
        INSERT INTO identity_audit_log(actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
        VALUES('account',NEW.account_id,'peer.device.create','peer_device',NEW.id,'{}',NEW.created_at);
      END;
      CREATE TRIGGER identity_peer_invitation_created AFTER INSERT ON identity_peer_invitations BEGIN
        INSERT INTO identity_audit_log(actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
        VALUES('host',NEW.device_id,'peer.invitation.create','peer_invitation',NEW.id,json_object('expiresAt',NEW.expires_at),NEW.created_at);
      END;
      CREATE TRIGGER identity_peer_pair_created AFTER INSERT ON identity_peer_pairings BEGIN
        INSERT INTO identity_audit_log(actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
        VALUES('host',NEW.local_device_id,'peer.pair.request','peer_pairing',NEW.id,
          json_object('peerDeviceId',NEW.peer_device_id,'direction',NEW.direction),NEW.created_at);
      END;
      CREATE TRIGGER identity_peer_pair_changed AFTER UPDATE ON identity_peer_pairings
        WHEN OLD.state<>NEW.state OR OLD.acknowledged<>NEW.acknowledged OR OLD.revocation_pending<>NEW.revocation_pending BEGIN
        INSERT INTO identity_audit_log(actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
        VALUES('host',NEW.local_device_id,'peer.pair.transition','peer_pairing',NEW.id,
          json_object('before',OLD.state,'after',NEW.state,'acknowledged',NEW.acknowledged,'revocationPending',NEW.revocation_pending),NEW.updated_at);
      END;
      CREATE TRIGGER identity_peer_grant_created AFTER INSERT ON identity_peer_grants BEGIN
        INSERT INTO identity_audit_log(actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
        SELECT 'account',d.account_id,'peer.grant.approve','peer_grant',NEW.id,
          json_object('pairingId',NEW.pairing_id,'resourceId',NEW.resource_id,'action',NEW.action,'expiresAt',NEW.expires_at),NEW.created_at
        FROM identity_peer_devices d WHERE d.id=NEW.resource_id;
      END;
      CREATE TRIGGER identity_peer_grant_revoked AFTER UPDATE ON identity_peer_grants WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL BEGIN
        INSERT INTO identity_audit_log(actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
        SELECT 'account',d.account_id,'peer.grant.revoke','peer_grant',NEW.id,json_object('revision',NEW.revision),NEW.revoked_at
        FROM identity_peer_devices d WHERE d.id=NEW.resource_id;
      END;
      CREATE UNIQUE INDEX identity_peer_active_grant ON identity_peer_grants(pairing_id,resource_id,action) WHERE revoked_at IS NULL;
    `
          }
        ]
      },
      {
        version: 3,
        statements: [
          {
            script: true,
            sql: `
        ALTER TABLE identity_peer_grants ADD COLUMN scope_json TEXT NOT NULL DEFAULT '{}';
        DROP INDEX identity_peer_active_grant;
        CREATE UNIQUE INDEX identity_peer_active_grant ON identity_peer_grants(pairing_id,resource_id,action,scope_json) WHERE revoked_at IS NULL;
      `
          }
        ]
      },
      {
        version: 4,
        statements: [
          {
            script: true,
            sql: `
        DROP TRIGGER identity_peer_grant_created;
        CREATE TRIGGER identity_peer_grant_created AFTER INSERT ON identity_peer_grants BEGIN
          INSERT INTO identity_audit_log(actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
          SELECT 'account',d.account_id,'peer.grant.approve','peer_grant',NEW.id,
            json_object('pairingId',NEW.pairing_id,'resourceId',NEW.resource_id,'action',NEW.action,'scope',json(NEW.scope_json),'expiresAt',NEW.expires_at),NEW.created_at
          FROM identity_peer_devices d WHERE d.id=NEW.resource_id;
        END;
      `
          }
        ]
      },
      {
        version: 5,
        statements: [
          {
            sql: "ALTER TABLE identity_peer_pairings ADD COLUMN relay_routes TEXT NOT NULL DEFAULT '[]'"
          }
        ]
      },
      {
        version: 6,
        statements: [
          { sql: 'ALTER TABLE identity_peer_pairings ADD COLUMN webrtc_expires_at TEXT' }
        ]
      }
    ]);
    return new SqlitePeerTrustStore(db, sealer, now, crypto);
  }

  async time(): Promise<string> {
    return this.db.coordinate('identity-peer-time', async () => {
      const { effective } = await effectiveTrustNow(this.db, this.now);
      await this.db.transaction([trustFloorBump(effective)]);
      return effective;
    });
  }

  /** Rechecked inside every local mutation transaction; UI never supplies accountId. */
  async session(token: string): Promise<{ accountId: string; guard: SqliteOwnerStatement }> {
    const guard: SqliteOwnerStatement = {
      sql: `SELECT a.id FROM identity_account_sessions s
        JOIN identity_accounts a ON a.id=s.account_id AND a.status='active'
        JOIN identity_local_defaults l ON l.account_id=a.id
        JOIN identity_account_credentials c ON c.account_id=a.id AND c.version=s.credential_version
        JOIN identity_login_devices d ON d.id=s.device_id AND d.account_id=a.id AND d.blocked_at IS NULL
        WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>?`,
      params: [this.crypto.sha256Hex(token), await this.time()],
      expectRows: 1
    };
    const rows = (await this.db.query(guard.sql, guard.params)).rows;
    if (rows.length !== 1) throw new PeerTrustError('peer_local_auth_required', 401);
    return { accountId: String(rows[0]!.id), guard };
  }

  async local(token: string): Promise<LocalPeerDevice | null> {
    const { accountId } = await this.session(token);
    const row = (
      await this.db.query('SELECT * FROM identity_peer_devices WHERE account_id=?', [accountId])
    ).rows[0];
    return row ? localOf(row) : null;
  }

  async ensureLocal(
    token: string,
    label: string,
    generate: (
      deviceId: string
    ) => Promise<{ certificate: string; fingerprint: string; privateKey: string }>
  ): Promise<LocalPeerDevice> {
    return this.db.coordinate('identity-peer-local', async () => {
      const existing = await this.local(token);
      if (!label.trim() || label.length > 64) throw new PeerTrustError('peer_invalid_label', 400);
      const proof = await this.session(token);
      if (existing) {
        await this.key(existing.deviceId);
        await this.db.transaction([
          proof.guard,
          {
            sql: 'UPDATE identity_peer_devices SET label=? WHERE id=? AND account_id=?',
            params: [label.trim(), existing.deviceId, proof.accountId]
          }
        ]);
        return { ...existing, label: label.trim() };
      }
      const deviceId = newEntityId();
      const keys = await generate(deviceId);
      const sealed = await this.sealer.seal(keys.privateKey, aad(deviceId));
      await this.db.transaction([
        proof.guard,
        {
          sql: 'INSERT INTO identity_peer_devices(id,account_id,label,certificate,fingerprint,private_key_sealed,created_at) VALUES(?,?,?,?,?,?,?)',
          params: [
            deviceId,
            proof.accountId,
            label.trim(),
            keys.certificate,
            keys.fingerprint,
            sealed,
            await this.time()
          ]
        }
      ]);
      return {
        deviceId,
        accountId: proof.accountId,
        label: label.trim(),
        certificate: keys.certificate,
        fingerprint: keys.fingerprint
      };
    });
  }

  async key(deviceId: string): Promise<{ device: LocalPeerDevice; privateKey: string }> {
    const row = (
      await this.db.query(
        `SELECT d.* FROM identity_peer_devices d
      JOIN identity_accounts a ON a.id=d.account_id AND a.status='active'
      JOIN identity_local_defaults l ON l.account_id=a.id WHERE d.id=?`,
        [deviceId]
      )
    ).rows[0];
    if (!row) throw new PeerTrustError('peer_local_unavailable', 503);
    const privateKey = await this.sealer.unseal(String(row.private_key_sealed), aad(deviceId));
    return { device: localOf(row), privateKey };
  }

  async configured(): Promise<{ device: LocalPeerDevice; settings: PeerListenerSettings } | null> {
    const row = (
      await this.db.query(`SELECT d.* FROM identity_peer_devices d
      JOIN identity_local_defaults l ON l.account_id=d.account_id WHERE d.settings IS NOT NULL`)
    ).rows[0];
    return row
      ? { device: localOf(row), settings: JSON.parse(String(row.settings)) as PeerListenerSettings }
      : null;
  }

  async configure(token: string, settings: PeerListenerSettings) {
    const proof = await this.session(token);
    await this.db.transaction([
      proof.guard,
      {
        sql: 'UPDATE identity_peer_devices SET settings=? WHERE account_id=? RETURNING id',
        params: [JSON.stringify(settings), proof.accountId],
        expectRows: 1
      }
    ]);
  }

  /** Trusted host may follow DHCP on the already approved interface; never enables a listener. */
  async refreshInterfaceAddress(deviceId: string, expected: PeerListenerSettings, address: string) {
    if (!expected.enabled || !/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) return false;
    const result = await this.db.query(
      'UPDATE identity_peer_devices SET settings=? WHERE id=? AND settings=? RETURNING id',
      [JSON.stringify({ ...expected, address }), deviceId, JSON.stringify(expected)]
    );
    return result.rows.length === 1;
  }

  async invite(token: string, endpoint: string): Promise<PeerInvitation> {
    const proof = await this.session(token);
    const local = await this.local(token);
    if (!local) throw new PeerTrustError('peer_local_unavailable', 503);
    await this.key(local.deviceId);
    const now = await this.time();
    const expiresAt = new Date(Date.parse(now) + 10 * 60_000).toISOString();
    const invitationId = newEntityId();
    const secret = this.crypto.randomUrlSafeToken();
    await this.db.transaction([
      proof.guard,
      // One open window per device; a previously consumed transaction remains recoverable.
      {
        sql: 'UPDATE identity_peer_invitations SET revoked_at=? WHERE device_id=? AND consumed_pair_id IS NULL AND revoked_at IS NULL',
        params: [now, local.deviceId]
      },
      {
        sql: 'INSERT INTO identity_peer_invitations(id,device_id,secret_hash,expires_at,created_at) VALUES(?,?,?,?,?)',
        params: [invitationId, local.deviceId, this.crypto.sha256Hex(secret), expiresAt, now]
      }
    ]);
    return {
      version: 1,
      invitationId,
      secret,
      deviceId: local.deviceId,
      certificate: local.certificate,
      endpoint,
      expiresAt,
      label: local.label
    };
  }

  async cancelInvites(token: string) {
    const proof = await this.session(token);
    const local = await this.local(token);
    if (!local) return;
    await this.db.transaction([
      proof.guard,
      {
        sql: 'UPDATE identity_peer_invitations SET revoked_at=? WHERE device_id=? AND consumed_pair_id IS NULL',
        params: [await this.time(), local.deviceId]
      }
    ]);
  }

  /** Explicit network-purpose consent, attached to the original independent peer relationship. */
  async configureWebRtc(token: string, pairingId: string, expiresAt: string | null) {
    const proof = await this.session(token);
    const pair = await this.owned(token, pairingId);
    const now = await this.time();
    if (
      pair.state !== 'paired' ||
      (expiresAt !== null &&
        (!Number.isFinite(Date.parse(expiresAt)) ||
          expiresAt <= now ||
          Date.parse(expiresAt) > Date.parse(now) + 86400000))
    )
      throw new PeerTrustError('peer_webrtc_policy_invalid', 400);
    await this.db.transaction([
      proof.guard,
      {
        sql: "UPDATE identity_peer_pairings SET webrtc_expires_at=?,updated_at=? WHERE id=? AND state='paired'",
        params: [expiresAt, now, pair.id],
        expectRows: 1
      },
      {
        sql: "INSERT INTO identity_audit_log(actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES('account',?,'peer.webrtc.configure','peer_pairing',?,?,?)",
        params: [proof.accountId, pair.id, JSON.stringify({ expiresAt }), now]
      }
    ]);
  }

  async configureRelay(token: string, pairingId: string, routes: PeerRelayRoute[]): Promise<void> {
    const proof = await this.session(token);
    const pair = await this.owned(token, pairingId);
    const now = await this.time();
    if (
      pair.state !== 'paired' ||
      routes.length > 4 ||
      new Set(routes.map((r) => r.connectionId)).size !== routes.length
    )
      throw new PeerTrustError('peer_relay_policy_invalid', 400);
    for (const route of routes) {
      if (
        ![route.connectionId, route.instanceId, route.remoteDeviceId].every(isEntityId) ||
        !Number.isFinite(Date.parse(route.expiresAt)) ||
        route.expiresAt <= now ||
        Date.parse(route.expiresAt) > Date.parse(now) + 86400000
      )
        throw new PeerTrustError('peer_relay_policy_invalid', 400);
    }
    await this.db.transaction([
      proof.guard,
      ...routes.map((route) => ({
        sql: "SELECT id FROM identity_account_connections WHERE id=? AND local_account_id=? AND instance_id=? AND state='connected'",
        params: [route.connectionId, proof.accountId, route.instanceId],
        expectRows: 1
      })),
      {
        sql: "UPDATE identity_peer_pairings SET relay_routes=?,updated_at=? WHERE id=? AND state='paired'",
        params: [JSON.stringify(routes), now, pair.id],
        expectRows: 1
      },
      {
        sql: "INSERT INTO identity_audit_log(actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES('account',?,'peer.relay.configure','peer_pairing',?,?,?)",
        params: [proof.accountId, pair.id, JSON.stringify({ routes }), now]
      }
    ]);
  }

  async pairs(token: string): Promise<PeerPair[]> {
    const local = await this.local(token);
    if (!local) return [];
    return (
      await this.db.query(
        'SELECT * FROM identity_peer_pairings WHERE local_device_id=? ORDER BY created_at DESC LIMIT 200',
        [local.deviceId]
      )
    ).rows.map(pairOf);
  }

  /** Called by trusted transport only after pinned-certificate verification at the candidate endpoint. */
  async refreshVerifiedEndpoint(
    id: string,
    fingerprint: string,
    endpoint: string
  ): Promise<PeerPair> {
    const now = await this.time();
    const result = await this.db.query(
      "UPDATE identity_peer_pairings SET endpoint=?,updated_at=? WHERE id=? AND peer_fingerprint=? AND state='paired' RETURNING id",
      [endpoint, now, id, fingerprint]
    );
    if (result.rows.length !== 1) throw new PeerTrustError('peer_not_authorized');
    return this.pair(id);
  }

  async pair(id: string): Promise<PeerPair> {
    const row = (await this.db.query('SELECT * FROM identity_peer_pairings WHERE id=?', [id]))
      .rows[0];
    if (!row) throw new PeerTrustError('peer_pair_not_found', 404);
    return pairOf(row);
  }

  /** Trusted runtime account, resolved by the existing execution authorization owner. */
  async pairsForAccount(accountId: string): Promise<PeerPair[]> {
    return (
      await this.db.query(
        `SELECT p.* FROM identity_peer_pairings p
       JOIN identity_peer_devices d ON d.id=p.local_device_id
       JOIN identity_accounts a ON a.id=d.account_id AND a.status='active'
       JOIN identity_local_defaults l ON l.account_id=a.id
       WHERE d.account_id=? ORDER BY p.created_at DESC LIMIT 200`,
        [accountId]
      )
    ).rows.map(pairOf);
  }

  async ownedByAccount(accountId: string, id: string): Promise<PeerPair> {
    const row = (
      await this.db.query(
        `SELECT p.* FROM identity_peer_pairings p
       JOIN identity_peer_devices d ON d.id=p.local_device_id
       JOIN identity_accounts a ON a.id=d.account_id AND a.status='active'
       JOIN identity_local_defaults l ON l.account_id=a.id
       WHERE d.account_id=? AND p.id=?`,
        [accountId, id]
      )
    ).rows[0];
    if (!row) throw new PeerTrustError('peer_pair_not_found', 404);
    return pairOf(row);
  }

  async owned(token: string, id: string): Promise<PeerPair> {
    const local = await this.local(token);
    const pair = await this.pair(id);
    if (!local || local.deviceId !== pair.localDeviceId)
      throw new PeerTrustError('peer_pair_not_found', 404);
    return pair;
  }

  async begin(
    token: string,
    invite: PeerInvitation,
    peer: PeerCertificate,
    replyPort: number | null
  ): Promise<PeerPair> {
    return this.db.coordinate('identity-peer-pair', async () => {
      const proof = await this.session(token);
      const local = await this.local(token);
      if (!local || local.deviceId === peer.deviceId)
        throw new PeerTrustError('peer_invalid_target', 400);
      const prior = (
        await this.db.query(
          'SELECT * FROM identity_peer_pairings WHERE local_device_id=? AND invitation_id=?',
          [local.deviceId, invite.invitationId]
        )
      ).rows[0];
      if (prior) {
        if (prior.peer_fingerprint !== peer.fingerprint || prior.endpoint !== invite.endpoint)
          throw new PeerTrustError('peer_pair_conflict', 409);
        return pairOf(prior);
      }
      const now = await this.time();
      if (invite.expiresAt <= now) throw new PeerTrustError('peer_invitation_expired', 410);
      const id = newEntityId();
      const request: PeerPairRequest = {
        version: 1,
        pairingId: id,
        invitationId: invite.invitationId,
        secret: invite.secret,
        label: local.label,
        replyPort,
        purpose: 'device-connect'
      };
      const sealed = await this.sealer.seal(
        JSON.stringify({ invitation: invite, request }),
        aad(id)
      );
      await this.db.transaction([
        proof.guard,
        {
          sql: `INSERT INTO identity_peer_pairings
        (id,local_device_id,invitation_id,peer_device_id,peer_certificate,peer_fingerprint,label,endpoint,direction,state,expires_at,invitation_sealed,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,'outgoing','pending',?,?,?,?)`,
          params: [
            id,
            local.deviceId,
            invite.invitationId,
            peer.deviceId,
            peer.certificate,
            peer.fingerprint,
            invite.label,
            invite.endpoint,
            invite.expiresAt,
            sealed,
            now,
            now
          ]
        }
      ]);
      return this.pair(id);
    });
  }

  async invitationForRetry(
    pair: PeerPair
  ): Promise<{ invitation: PeerInvitation; request: PeerPairRequest } | null> {
    const row = (
      await this.db.query('SELECT invitation_sealed FROM identity_peer_pairings WHERE id=?', [
        pair.id
      ])
    ).rows[0];
    return row?.invitation_sealed
      ? (JSON.parse(await this.sealer.unseal(String(row.invitation_sealed), aad(pair.id))) as {
          invitation: PeerInvitation;
          request: PeerPairRequest;
        })
      : null;
  }

  async receive(
    localDeviceId: string,
    peer: PeerCertificate,
    request: PeerPairRequest,
    endpoint: string | null
  ): Promise<PeerPairReceipt> {
    return this.db.coordinate('identity-peer-pair', async () => {
      await this.key(localDeviceId);
      if (!isEntityId(request.pairingId) || peer.deviceId === localDeviceId)
        throw new PeerTrustError('peer_invalid_request', 400);
      const existing = (
        await this.db.query('SELECT * FROM identity_peer_pairings WHERE id=?', [request.pairingId])
      ).rows[0];
      if (existing) {
        if (
          existing.local_device_id !== localDeviceId ||
          existing.peer_fingerprint !== peer.fingerprint ||
          existing.invitation_id !== request.invitationId ||
          existing.direction !== 'incoming' ||
          existing.label !== request.label ||
          existing.endpoint !== endpoint
        )
          throw new PeerTrustError('peer_pair_conflict', 409);
        return this.receipt(localDeviceId, peer, request.pairingId);
      }
      const now = await this.time();
      const invitation = (
        await this.db.query(
          `SELECT * FROM identity_peer_invitations
        WHERE id=? AND device_id=? AND secret_hash=? AND revoked_at IS NULL AND expires_at>? AND consumed_pair_id IS NULL`,
          [request.invitationId, localDeviceId, this.crypto.sha256Hex(request.secret), now]
        )
      ).rows[0];
      if (!invitation) throw new PeerTrustError('peer_invitation_unavailable');
      await this.db.transaction([
        {
          sql: `UPDATE identity_peer_invitations SET consumed_pair_id=? WHERE id=? AND device_id=? AND secret_hash=?
          AND revoked_at IS NULL AND expires_at>? AND consumed_pair_id IS NULL RETURNING id`,
          params: [
            request.pairingId,
            request.invitationId,
            localDeviceId,
            this.crypto.sha256Hex(request.secret),
            now
          ],
          expectRows: 1
        },
        {
          sql: `INSERT INTO identity_peer_pairings
          (id,local_device_id,invitation_id,peer_device_id,peer_certificate,peer_fingerprint,label,endpoint,direction,state,expires_at,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,'incoming','pending',?,?,?)`,
          params: [
            request.pairingId,
            localDeviceId,
            request.invitationId,
            peer.deviceId,
            peer.certificate,
            peer.fingerprint,
            request.label,
            endpoint,
            String(invitation.expires_at),
            now,
            now
          ]
        }
      ]);
      return this.receipt(localDeviceId, peer, request.pairingId);
    });
  }

  async receipt(
    localDeviceId: string,
    peer: PeerCertificate,
    id: string
  ): Promise<PeerPairReceipt> {
    const pair = await this.proof(localDeviceId, peer, id, false);
    return {
      version: 1,
      pairingId: pair.id,
      deviceId: localDeviceId,
      peerDeviceId: peer.deviceId,
      state:
        pair.state === 'pending' && pair.expiresAt <= (await this.time()) ? 'expired' : pair.state,
      acknowledged: pair.acknowledged
    };
  }

  async proof(
    localDeviceId: string,
    peer: PeerCertificate,
    id: string,
    paired = true
  ): Promise<PeerPair> {
    await this.key(localDeviceId);
    const pair = await this.pair(id);
    if (
      pair.localDeviceId !== localDeviceId ||
      pair.peerDeviceId !== peer.deviceId ||
      pair.peerFingerprint !== peer.fingerprint ||
      (paired && pair.state !== 'paired')
    )
      throw new PeerTrustError('peer_not_authorized');
    return pair;
  }

  async decide(token: string, id: string, approve: boolean): Promise<void> {
    await this.db.coordinate('identity-peer-pair', async () => {
      const proof = await this.session(token);
      const pair = await this.owned(token, id);
      const now = await this.time();
      const state = approve ? 'paired' : 'rejected';
      if (pair.direction !== 'incoming') throw new PeerTrustError('peer_invalid_decision', 400);
      if (pair.state === state) return;
      if (pair.state !== 'pending' || pair.expiresAt <= now)
        throw new PeerTrustError('peer_pair_not_pending', 409);
      await this.db.transaction([
        proof.guard,
        {
          sql: "UPDATE identity_peer_pairings SET state=?,updated_at=? WHERE id=? AND state='pending' AND expires_at>? RETURNING id",
          params: [state, now, id, now],
          expectRows: 1
        }
      ]);
    });
  }

  async applyReceipt(token: string, id: string, receipt: PeerPairReceipt): Promise<PeerPair> {
    const proof = await this.session(token);
    const pair = await this.owned(token, id);
    if (pair.direction !== 'outgoing') throw new PeerTrustError('peer_local_confirmation_required');
    if (
      receipt.pairingId !== id ||
      receipt.deviceId !== pair.peerDeviceId ||
      receipt.peerDeviceId !== pair.localDeviceId
    )
      throw new PeerTrustError('peer_receipt_mismatch');
    if (receipt.state !== 'pending' && pair.state !== 'revoked') {
      const state = receipt.state === 'expired' ? 'rejected' : receipt.state;
      await this.db.transaction([
        proof.guard,
        {
          sql: `UPDATE identity_peer_pairings SET state=?,invitation_sealed=NULL,updated_at=?
        WHERE id=? AND state IN ('pending','paired')`,
          params: [state, await this.time(), id]
        }
      ]);
    }
    return this.pair(id);
  }

  async acknowledge(localDeviceId: string, peer: PeerCertificate, id: string) {
    await this.proof(localDeviceId, peer, id);
    await this.db.query(
      "UPDATE identity_peer_pairings SET acknowledged=1 WHERE id=? AND state='paired'",
      [id]
    );
    return this.receipt(localDeviceId, peer, id);
  }

  async markAcknowledged(token: string, id: string) {
    const proof = await this.session(token);
    await this.owned(token, id);
    await this.db.transaction([
      proof.guard,
      {
        sql: "UPDATE identity_peer_pairings SET acknowledged=1 WHERE id=? AND state='paired'",
        params: [id]
      }
    ]);
  }

  async revoke(token: string, id: string) {
    const proof = await this.session(token);
    await this.owned(token, id);
    await this.db.transaction([
      proof.guard,
      {
        sql: `UPDATE identity_peer_pairings SET state='revoked',revocation_pending=1,invitation_sealed=NULL,updated_at=? WHERE id=?`,
        params: [await this.time(), id]
      }
    ]);
  }

  async receiveRevocation(localDeviceId: string, peer: PeerCertificate, id: string) {
    await this.proof(localDeviceId, peer, id, false);
    await this.db.query(
      "UPDATE identity_peer_pairings SET state='revoked',revocation_pending=0,invitation_sealed=NULL,updated_at=? WHERE id=?",
      [await this.time(), id]
    );
    return this.receipt(localDeviceId, peer, id);
  }

  async revocationDelivered(token: string, id: string) {
    const proof = await this.session(token);
    await this.owned(token, id);
    await this.db.transaction([
      proof.guard,
      {
        sql: "UPDATE identity_peer_pairings SET revocation_pending=0 WHERE id=? AND state='revoked'",
        params: [id]
      }
    ]);
  }
}
