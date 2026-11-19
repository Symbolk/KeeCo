import type { FastifyInstance, FastifyRequest } from 'fastify';
import { sessionApplicationFailureOf } from '../session-application-policy.js';
import { verifyProof } from './signing.js';
import { createHash, randomBytes } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import { PeerTrustError } from '@keeco/identity';
import { z } from 'zod';
import {
  keeReadMessage,
  keePublicIdentity,
  keeTargetSchema,
  keeContributionSchema,
  type KeeContribution
} from '@keeco/contracts';
import type { SessionSqliteDatabase } from '@keeco/session';
import type { KeeStore } from './store.js';
import type { KeeSigningIdentity } from './signing.js';

const inputSchema = z
  .strictObject({
    target: keeTargetSchema,
    mode: z.enum(['self', 'represent-owner']),
    eventId: z.uuidv7().optional(),
    requestId: z.uuidv7().optional(),
    operation: z.enum(['observe', 'publish'])
  })
  .refine((i) => (i.operation === 'publish') === !!i.eventId);
const receiptSchema = z.object({
  observedCount: z.number().int().nonnegative().nullable().optional(),
  id: z.uuidv7(),
  subjectId: z.uuidv7(),
  mode: z.enum(['self', 'represent-owner']),
  representedUserId: z.uuidv7().nullable(),
  grantId: z.uuidv7(),
  grantRevision: z.number().int().positive(),
  membershipId: z.string().min(1).max(180),
  membershipRevision: z.number().int().nonnegative(),
  sessionId: z.uuidv7(),
  deviceId: z.uuidv7(),
  recordedAt: z.iso.datetime(),
  record: keeContributionSchema
});

export async function registerKeeConnections(
  app: FastifyInstance,
  db: SessionSqliteDatabase,
  store: KeeStore,
  signing: KeeSigningIdentity,
  send: (request: FastifyRequest, packet: unknown) => Promise<unknown>,
  sendEnterprise: (
    owner: string,
    packet: import('@keeco/connections').PeerSessionRequest
  ) => Promise<unknown>,
  canRead: (actor: import('../app-core.js').LocalActor, sessionId: string) => Promise<boolean>
) {
  await signing.initialize();
  await db.migrate('kee-outbound-activity', 1, [
    {
      sql: `CREATE TABLE kee_outbound_activity(
    id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES host_owners(owner_id), operation_key TEXT NOT NULL,
    record TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',receipt TEXT,requested_at TEXT NOT NULL,
    UNIQUE(owner_id,operation_key))`
    }
  ]);
  const sourceOf = (ownerId: string) => store.homeSource(ownerId);
  app.get('/api/v1/kee/home-source', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    return request.localActor
      ? { source: await sourceOf(request.localActor.ownerId) }
      : reply.code(401).send();
  });
  app.post('/api/v1/kee/home-source', async (request, reply) => {
    const actor = request.localActor;
    if (!actor) return reply.code(401).send();
    if (request.headers.origin !== request.protocol + '://' + request.host)
      return reply.code(403).send();
    const parsed = z
      .strictObject({
        source: z
          .strictObject({
            target: keeTargetSchema,
            identity: keePublicIdentity,
            label: z.string().min(1).max(400)
          })
          .nullable(),
        expected: z
          .strictObject({ identity: keePublicIdentity, target: keeTargetSchema })
          .nullable()
      })
      .safeParse(request.body);
    if (!parsed.success) return reply.code(400).send();
    const source = parsed.data.source,
      expected = parsed.data.expected;
    if (source) {
      if (source.identity.split('.')[0] === (await store.identity(actor)))
        return reply.code(409).send({ error: { message: '本机已经是这个 Kee 的来源。' } });
      const { target } = source;
      const challenge = randomBytes(16).toString('hex');
      const result = await send(request, {
        version: 1,
        ...target,
        method: 'GET',
        path: '/api/v1/sessions/' + target.sessionId + '/kee',
        query: { challenge }
      });
      const remote = z
        .object({
          status: z.literal(200),
          transport: z.enum(['device', 'enterprise']),
          body: z.looseObject({
            identity: keePublicIdentity,
            subjectId: z.uuidv7(),
            proof: z.string().optional()
          })
        })
        .safeParse(result);
      if (
        !remote.success ||
        remote.data.body.identity !== source.identity ||
        remote.data.body.subjectId !== source.identity.split('.')[0]
      )
        return reply.code(409).send({ error: { message: '来源身份或读取授权已变化。' } });
      if (remote.data.transport === 'device') {
        const { proof, ...document } = (result as { body: Record<string, unknown> }).body;
        if (
          typeof proof !== 'string' ||
          !verifyProof(
            source.identity,
            Buffer.from(keeReadMessage(challenge, target, document)),
            proof
          )
        )
          return reply.code(409).send({ error: { message: '设备未能证明这个 Kee 的身份。' } });
      }
    }
    const ok = await db.coordinate('kee-home-source:' + actor.ownerId, async () => {
      const prior = await sourceOf(actor.ownerId);
      if (
        (prior?.identity ?? null) !== (expected?.identity ?? null) ||
        (prior &&
          expected &&
          JSON.stringify(keeTargetSchema.parse(prior.target)) !== JSON.stringify(expected.target))
      )
        return false;
      if (source)
        await db.query(
          `INSERT INTO kee_home_sources(owner_id,identity_card,target,label) VALUES(?,?,?,?) ON CONFLICT(owner_id)
        DO UPDATE SET identity_card=excluded.identity_card,target=excluded.target,label=excluded.label`,
          [actor.ownerId, source.identity, JSON.stringify(source.target), source.label]
        );
      else await db.query('DELETE FROM kee_home_sources WHERE owner_id=?', [actor.ownerId]);
      return true;
    });
    return ok
      ? { source }
      : reply.code(409).send({ error: { message: '主页来源已更改，请重新读取。' } });
  });
  app.get('/api/v1/kee/connections/activity', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const actor = request.localActor;
    if (!actor) return reply.code(401).send();
    const pinned = await store.homeSource(actor.ownerId);
    if (pinned) return { identity: pinned.identity, outbound: [], runtime: [] };
    return store.withRead(actor, async () => {
      const rows = (
        await db.query(
          'SELECT id,status,record,receipt,requested_at FROM kee_outbound_activity WHERE owner_id=? ORDER BY requested_at DESC,id DESC',
          [actor.ownerId]
        )
      ).rows;
      return {
        identity: await signing.publicIdentity(await store.identity(actor)),
        runtime: await store.conversationActivity(actor),
        outbound: rows.map((row) => ({
          id: row.id,
          status: row.status,
          requestedAt: row.requested_at,
          record: JSON.parse(String(row.record)),
          receipt: row.receipt ? JSON.parse(String(row.receipt)) : null
        }))
      };
    });
  });
  app.post('/api/v1/kee/connections/collaborate', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const actor = request.localActor;
    if (!actor) return reply.code(401).send();
    if (request.headers.origin !== request.protocol + '://' + request.host)
      return reply.code(403).send();
    if (await sourceOf(actor.ownerId))
      return reply.code(409).send({ error: { message: '请在当前 Kee 的来源设备发起对外分享。' } });
    const parsed = inputSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send();
    const input = parsed.data,
      subject = await store.identity(actor);
    const event = input.eventId
      ? (await store.withRead(actor, () => store.list(actor, undefined, true))).find(
          (e) => e.id === input.eventId && e.state === 'participated' && e.evidence.length
        )
      : undefined;
    if (
      input.eventId &&
      (!event?.delivery ||
        event.delivery.executorId !== subject ||
        !event.attribution ||
        event.attribution.observerId !== subject)
    )
      return reply.code(409).send({ error: { message: '这条判断缺少可核验的身份或授权记录。' } });
    if (event?.corrections?.length)
      return reply
        .code(409)
        .send({ error: { message: '这条判断的依据已更正，请选择重新核对后的判断。' } });
    if (event && !(await canRead(actor, event.sessionId)))
      return reply.code(403).send({ error: { message: '原会话的读取授权已变化。' } });
    const requestId = input.requestId ?? newEntityId();
    const record: KeeContribution = {
      version: 1,
      operation: input.operation,
      requestId,
      identity: await signing.publicIdentity(subject),
      target: input.target,
      mode: input.mode,
      sourceSessionId: event?.sessionId ?? null,
      eventId: event?.id ?? null,
      title: event?.title ?? '查看会话中共享的判断和做法',
      summary: event?.summary ?? '',
      methods: (event?.methods ?? []).map(({ revision, guidance, active }) => ({
        revision,
        guidance,
        active
      })),
      sourceMode: event?.delivery?.mode ?? null,
      sourceAuthorityId: event?.delivery?.authorityId ?? null,
      sourceDeliveredAt: event?.delivery?.deliveredAt ?? null
    };
    if (!keeContributionSchema.safeParse(record).success)
      return reply.code(413).send({ error: { message: '这条记录超出可共享的范围。' } });
    // Repeat publication of identical content resolves to the original signed request.
    const operationKey =
      input.operation === 'observe'
        ? requestId
        : createHash('sha256')
            .update(JSON.stringify({ ...record, requestId: null }))
            .digest('hex');
    let row;
    if (input.requestId) {
      row = (
        await db.query('SELECT id,record FROM kee_outbound_activity WHERE id=? AND owner_id=?', [
          input.requestId,
          actor.ownerId
        ])
      ).rows[0];
      if (
        !row ||
        JSON.stringify(keeContributionSchema.parse(JSON.parse(String(row.record)))) !==
          JSON.stringify(keeContributionSchema.parse(record))
      )
        return reply.code(409).send({ error: { message: '原请求或依据已变化。' } });
    } else {
      row = (
        await db.query(
          `INSERT INTO kee_outbound_activity(id,owner_id,operation_key,record,requested_at) VALUES(?,?,?,?,?)
       ON CONFLICT(owner_id,operation_key) DO UPDATE SET operation_key=excluded.operation_key RETURNING id,record`,
          [requestId, actor.ownerId, operationKey, JSON.stringify(record), new Date().toISOString()]
        )
      ).rows[0]!;
    }
    const saved = keeContributionSchema.parse(JSON.parse(String(row.record)));
    if (event) {
      const current = (
        await store.withRead(actor, () => store.list(actor, event.sessionId, true))
      ).find((e) => e.id === event.id);
      if (
        !current ||
        current.corrections?.length ||
        (await sourceOf(actor.ownerId)) ||
        !(await canRead(actor, event.sessionId)) ||
        JSON.stringify([current.delivery, current.evidence, current.summary, current.methods]) !==
          JSON.stringify([event.delivery, event.evidence, event.summary, event.methods])
      )
        return reply.code(409).send({ error: { message: '原会话的材料或授权已变化。' } });
    }
    const signature = await signing.sign(subject, saved);
    try {
      const result = z.object({ status: z.number(), body: z.unknown() }).parse(
        await store.withRead(actor, () =>
          sendEnterprise(actor.ownerId, {
            version: 1,
            ...saved.target,
            method: 'POST',
            path: '/api/v1/sessions/' + saved.target.sessionId + '/kee/contributions',
            query: {},
            body: { record: saved, signature }
          })
        )
      );
      if (
        result.status === 409 &&
        z
          .object({ error: z.object({ code: z.literal('kee_receipt_authority_changed') }) })
          .safeParse(result.body).success
      ) {
        // Preserve this request for audit and let a fresh publication obtain its own receipt.
        await db.query(
          "UPDATE kee_outbound_activity SET operation_key=id,status=CASE WHEN receipt IS NULL THEN 'unconfirmed' ELSE status END WHERE owner_id=? AND id=?",
          [actor.ownerId, row.id!]
        );
        return reply
          .code(409)
          .send({ error: { message: '原请求的授权已变更。请按当前身份重新发起协作。' } });
      }
      if (result.status !== 200)
        throw new PeerTrustError(
          'kee_request_not_confirmed',
          result.status >= 400 && result.status < 600 ? result.status : 502
        );
      const confirmed = z
        .object({ receipt: receiptSchema, records: z.array(receiptSchema) })
        .parse(result.body);
      const r = confirmed.receipt;
      if (
        r.subjectId !== subject ||
        r.sessionId !== saved.target.sessionId ||
        r.grantId !== saved.target.grantId ||
        r.mode !== saved.mode ||
        JSON.stringify(r.record) !== JSON.stringify(saved) ||
        (r.mode === 'self') !== (r.representedUserId === null)
      )
        throw new PeerTrustError('kee_receipt_mismatch', 502);
      await db.query(
        "UPDATE kee_outbound_activity SET receipt=?,status='confirmed' WHERE owner_id=? AND id=?",
        [JSON.stringify(r), actor.ownerId, row.id!]
      );
      return confirmed;
    } catch (error) {
      await db.query(
        "UPDATE kee_outbound_activity SET status='unconfirmed' WHERE owner_id=? AND id=? AND receipt IS NULL",
        [actor.ownerId, row.id!]
      );
      const application = sessionApplicationFailureOf(error);
      if (application)
        return reply
          .code(application.status)
          .send({ error: { code: application.code, message: application.message } });
      return reply
        .code(error instanceof PeerTrustError ? error.statusCode : 502)
        .send({ error: { message: '尚未收到有效回执，请检查连接和会话授权。' } });
    }
  });
}
