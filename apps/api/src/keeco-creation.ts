import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { SqliteDatabase } from '@keeco/storage';
import type {
  KeeCoCreationCandidate,
  KeeCoCreationFile,
  KeeCoCreationKind,
  KeeCoCreationMemberTarget,
  KeeCoCreationRelease,
  KeeCoCreationSource
} from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import { z } from 'zod';
import {
  creationFileChanges,
  creationFiles,
  creationKind,
  creationReviewDigest,
  inspectCreationCandidate
} from './keeco-creation-candidate.js';
import {
  requireCreationMemberTarget,
  validateCreationMemberChange
} from './keeco-creation-members.js';

type Actor = { tenantId: string; userId: string; ownerId: string };
type Candidate = ReturnType<typeof inspectCreationCandidate>;
type Destination = Pick<KeeCoCreationRelease, 'resourceId' | 'revisionId'>;
type MemberChange = { fromId: string; target: KeeCoCreationMemberTarget; memberKey: string };
type Draft = {
  id: string;
  brief?: string;
  kind: KeeCoCreationKind;
  files: KeeCoCreationFile[];
  baseId: string | null;
  baseFingerprint: string | null;
  digest: string;
  release: KeeCoCreationRelease | null;
  sessionId: string | null;
  memberChange?: MemberChange;
};

export interface CreationPublisher {
  sources(actor: Actor, kind: KeeCoCreationKind): Promise<KeeCoCreationSource[]>;
  source(actor: Actor, source: KeeCoCreationSource): Promise<KeeCoCreationFile[]>;
  fingerprint(actor: Actor, kind: KeeCoCreationKind, destination: Destination): Promise<string>;
  validate(candidate: Candidate): void;
  publish(input: {
    actor: Actor;
    candidate: Candidate;
    id: string;
    baseline: Destination | null;
    fingerprint: string | null;
  }): Promise<Destination>;
}

const uuid = z.uuid();
const resourceKey = z.string().min(1).max(520);
const memberTarget = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('create'), parentKey: resourceKey, kind: creationKind }),
  z.strictObject({ mode: z.literal('optimize'), memberKey: resourceKey })
]);
const memberChangeSchema = z.strictObject({
  fromId: uuid,
  target: memberTarget,
  memberKey: resourceKey
});
const generation = z.strictObject({
  kind: creationKind,
  baseId: uuid.nullable(),
  brief: z.string().trim().min(1).max(8000),
  previousId: uuid.optional(),
  memberTarget: memberTarget.optional()
});
const approval = z.strictObject({ digest: z.string().regex(/^sha256:[0-9a-f]{64}$/u) });

class CreationProblem extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

/** The host owns every preview and decision. Model calls only return proposed text files. */
export async function registerKeeCoCreationRoutes(options: {
  app: FastifyInstance;
  db: SqliteDatabase;
  actor(request: FastifyRequest): Promise<Actor | null>;
  ownsSession(actor: Actor, sessionId: string): Promise<boolean>;
  publisher: CreationPublisher;
  generate(input: {
    actor: Actor;
    sessionId: string;
    kind: KeeCoCreationKind;
    targetKind: KeeCoCreationKind;
    mode: 'create' | 'optimize';
    brief: string;
    files: KeeCoCreationFile[];
    requestId: string;
    diagnostic?: string;
    memberTarget?: KeeCoCreationMemberTarget;
  }): Promise<KeeCoCreationFile[]>;
}) {
  const { app, db, publisher } = options;
  const schema = Number(
    (await db.query("SELECT version FROM keeco_schema_versions WHERE domain='keeco-creation'"))
      .rows[0]?.version ?? 0
  );
  if (schema < 2)
    await db.migrate('keeco-creation', 1, [
      {
        sql: `CREATE TABLE keeco_creation_candidates (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, owner_user_id TEXT NOT NULL,
    kind TEXT NOT NULL, files TEXT NOT NULL, base_id TEXT, base_fingerprint TEXT,
    digest TEXT NOT NULL, title TEXT NOT NULL, version TEXT NOT NULL, release TEXT
  )`
      },
      {
        sql: `CREATE INDEX keeco_creation_owner ON keeco_creation_candidates (tenant_id, owner_user_id, id)`
      }
    ]);
  if (schema < 3)
    await db.migrate('keeco-creation', 2, [
      { sql: 'ALTER TABLE keeco_creation_candidates ADD COLUMN session_id TEXT' },
      {
        sql: 'CREATE INDEX keeco_creation_session ON keeco_creation_candidates (tenant_id, owner_user_id, session_id, id)'
      }
    ]);
  if (schema < 4)
    await db.migrate('keeco-creation', 3, [
      { sql: 'ALTER TABLE keeco_creation_candidates ADD COLUMN member_change TEXT' }
    ]);
  await db.migrate('keeco-creation', 4, [
    { sql: 'ALTER TABLE keeco_creation_candidates ADD COLUMN brief TEXT' }
  ]);

  const scope = (actor: Actor) => [actor.tenantId, actor.userId];
  async function draft(actor: Actor, id: string): Promise<Draft> {
    const row = (
      await db.query(
        'SELECT * FROM keeco_creation_candidates WHERE tenant_id=? AND owner_user_id=? AND id=?',
        [...scope(actor), id]
      )
    ).rows[0];
    if (!row) throw new CreationProblem(404, '找不到此候选版本。');
    return {
      id,
      ...(typeof row.brief === 'string' ? { brief: row.brief } : {}),
      kind: creationKind.parse(row.kind),
      files: creationFiles.parse(JSON.parse(String(row.files))),
      baseId: row.base_id === null ? null : String(row.base_id),
      baseFingerprint: row.base_fingerprint === null ? null : String(row.base_fingerprint),
      digest: String(row.digest),
      release: row.release ? JSON.parse(String(row.release)) : null,
      sessionId: row.session_id === null ? null : String(row.session_id),
      ...(row.member_change
        ? { memberChange: memberChangeSchema.parse(JSON.parse(String(row.member_change))) }
        : {})
    };
  }

  async function baseline(actor: Actor, kind: KeeCoCreationKind, id: string | null) {
    if (!id) return null;
    const base = await draft(actor, id);
    if (base.kind !== kind || !base.release)
      throw new CreationProblem(409, '请选择同类的已发布版本。');
    return { ...base, release: base.release };
  }

  async function view(
    actor: Actor,
    current: Draft,
    candidate: Candidate,
    base: Draft | null
  ): Promise<KeeCoCreationCandidate> {
    const reviewFiles = (prepared: Candidate) => {
      if (prepared.kind !== 'Plugin') return prepared.files;
      const outputs = new Map(prepared.files.map(({ path, text }) => [path, text]));
      for (const { path, content } of prepared.supply.files)
        outputs.set(path, Buffer.from(content).toString('utf8'));
      return [...outputs].map(([path, text]) => ({ path, text }));
    };
    const outputs = reviewFiles(candidate);
    const change = current.memberChange;
    const origin = change && (await draft(actor, change.fromId));
    return {
      id: current.id,
      ...(current.brief ? { brief: current.brief } : {}),
      createdAt: new Date(
        Number.parseInt(current.id.replaceAll('-', '').slice(0, 12), 16)
      ).toISOString(),
      digest: current.digest,
      kind: current.kind,
      baseId: current.baseId,
      title: candidate.title,
      version: candidate.version,
      files: candidate.files,
      changes: creationFileChanges(
        base ? reviewFiles(inspectCreationCandidate(base.kind, base.files)) : [],
        outputs
      ),
      ...(change && origin
        ? {
            memberChange: {
              mode: change.target.mode,
              memberKey: change.memberKey,
              changes: creationFileChanges(
                reviewFiles(inspectCreationCandidate(origin.kind, origin.files)),
                outputs
              )
            }
          }
        : {}),
      members: candidate.members,
      operations: candidate.operations,
      dependencies: candidate.dependencies,
      permissions: candidate.permissions,
      release: current.release
    };
  }

  const route =
    (work: (actor: Actor, request: FastifyRequest) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: import('fastify').FastifyReply) => {
      const actor = await options.actor(request);
      if (!actor) return reply.code(401).send({ error: { code: 'authentication_required' } });
      try {
        return await work(actor, request);
      } catch (error) {
        if (error instanceof CreationProblem || error instanceof z.ZodError)
          return reply
            .code(error instanceof CreationProblem ? error.status : 400)
            .send({ error: { code: 'creation_invalid', message: error.message } });
        request.log.warn({ err: error }, 'KeeCo Creation request failed');
        return reply.code(409).send({
          error: {
            code: 'creation_failed',
            message: error instanceof Error ? error.message.slice(0, 1200) : '创作操作未完成。'
          }
        });
      }
    };

  const prefix = '/api/v1/keeco-creation';
  app.get(
    `${prefix}/sources`,
    route(async (actor, request) => ({
      sources: await publisher.sources(
        actor,
        z.object({ kind: creationKind }).parse(request.query).kind
      )
    }))
  );
  app.post(
    `${prefix}/baselines`,
    route(async (actor, request) => {
      const input = z
        .strictObject({
          kind: creationKind,
          resourceId: z.string().min(1).max(256),
          revisionId: uuid
        })
        .parse(request.body);
      const before = await publisher.fingerprint(actor, input.kind, input);
      const candidate = inspectCreationCandidate(
        input.kind,
        await publisher.source(actor, { ...input, title: '' })
      );
      if ((await publisher.fingerprint(actor, input.kind, input)) !== before)
        throw new CreationProblem(409, '选定版本已变化，请重新选择。');
      const id = newEntityId();
      const release = { ...input, id, title: candidate.title, version: candidate.version };
      const digest = creationReviewDigest(candidate, null, null, null);
      await db.query(
        `INSERT INTO keeco_creation_candidates
      (id, tenant_id, owner_user_id, kind, files, digest, title, version, release)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          ...scope(actor),
          input.kind,
          JSON.stringify(candidate.files),
          digest,
          candidate.title,
          candidate.version,
          JSON.stringify(release)
        ]
      );
      return view(
        actor,
        {
          id,
          kind: input.kind,
          files: candidate.files,
          baseId: null,
          baseFingerprint: null,
          digest,
          release,
          sessionId: null
        },
        candidate,
        null
      );
    })
  );
  app.get(
    `${prefix}/baselines/:id`,
    route(async (actor, request) => {
      const { id } = z.object({ id: uuid }).parse(request.params);
      const published = await baseline(actor, 'Plugin', id);
      return view(actor, published!, inspectCreationCandidate('Plugin', published!.files), null);
    })
  );
  app.get(
    `${prefix}/releases`,
    route(async (actor) => ({
      releases: (
        await db.query(
          `SELECT release FROM keeco_creation_candidates AS current
     WHERE tenant_id=? AND owner_user_id=? AND release IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM keeco_creation_candidates AS next
         WHERE next.tenant_id=current.tenant_id AND next.owner_user_id=current.owner_user_id
           AND next.base_id=current.id AND next.release IS NOT NULL)
     ORDER BY id DESC LIMIT 100`,
          scope(actor)
        )
      ).rows.map((row) => JSON.parse(String(row.release)))
    }))
  );

  async function requireSession(actor: Actor, request: FastifyRequest) {
    const { sessionId } = z.object({ sessionId: uuid }).parse(request.params);
    if (!(await options.ownsSession(actor, sessionId)))
      throw new CreationProblem(404, '找不到可用于创作的会话。');
    return sessionId;
  }

  const sessionPath = `${prefix}/sessions/:sessionId`;
  const sessionHead = async (actor: Actor, sessionId: string) =>
    (
      await db.query(
        `SELECT id FROM keeco_creation_candidates
     WHERE tenant_id=? AND owner_user_id=? AND session_id=? ORDER BY id DESC LIMIT 1`,
        [...scope(actor), sessionId]
      )
    ).rows[0]?.id;
  app.get(
    `${sessionPath}/candidate`,
    route(async (actor, request) => {
      const sessionId = await requireSession(actor, request);
      const head = await sessionHead(actor, sessionId);
      if (!head) return { candidate: null };
      const current = await draft(actor, String(head));
      return {
        candidate: await view(
          actor,
          current,
          inspectCreationCandidate(current.kind, current.files),
          await baseline(actor, current.kind, current.baseId)
        )
      };
    })
  );

  app.post(
    `${sessionPath}/candidates`,
    route(async (actor, request) => {
      const sessionId = await requireSession(actor, request);
      const input = generation.parse(request.body);
      const head = await sessionHead(actor, sessionId);
      const base = await baseline(actor, input.kind, input.baseId);
      const previous = input.previousId ? await draft(actor, input.previousId) : null;
      if (
        previous &&
        (head !== previous.id ||
          previous.sessionId !== sessionId ||
          previous.kind !== input.kind ||
          previous.baseId !== input.baseId ||
          previous.release)
      )
        throw new CreationProblem(409, '请从当前会话的待审阅候选继续。');
      const baseFingerprint = base
        ? await publisher.fingerprint(actor, base.kind, base.release)
        : null;
      const basePackage = base && inspectCreationCandidate(base.kind, base.files);
      const origin = previous ?? base;
      const change =
        input.memberTarget && origin
          ? {
              fromId: origin.id,
              target: input.memberTarget,
              source:
                origin === base ? basePackage! : inspectCreationCandidate(origin.kind, origin.files)
            }
          : undefined;
      if (input.memberTarget && !change) throw new CreationProblem(409, '请先选择要创作的插件包。');
      const targetKind = change
        ? requireCreationMemberTarget(change.source, change.target)
        : input.kind;
      const mode = change?.target.mode ?? (origin ? 'optimize' : 'create');
      const prepare = (files: KeeCoCreationFile[]) => {
        const candidate = inspectCreationCandidate(input.kind, files);
        publisher.validate(candidate);
        if (basePackage) {
          if (
            basePackage.key !== candidate.key ||
            basePackage.supply.packageKey !== candidate.supply.packageKey
          )
            throw new CreationProblem(409, '改进版本必须保留原资源的清单和包标识。');
          if (basePackage.version === candidate.version)
            throw new CreationProblem(409, '改进版本需要在 keeco.yaml 声明新的发行版本。');
        }
        const memberChange = change && {
          fromId: change.fromId,
          target: change.target,
          memberKey: validateCreationMemberChange(change.source, candidate, change.target)
        };
        return { candidate, memberChange };
      };
      const run = (files: KeeCoCreationFile[], diagnostic?: string) =>
        options.generate({
          actor,
          sessionId,
          kind: input.kind,
          targetKind,
          mode,
          brief: input.brief,
          files,
          requestId: randomUUID(),
          ...(change ? { memberTarget: change.target } : {}),
          ...(diagnostic ? { diagnostic } : {})
        });
      const original = previous?.files ?? base?.files ?? [];
      let proposed = original;
      let prepared: ReturnType<typeof prepare>;
      try {
        proposed = await run(original);
        prepared = prepare(proposed);
      } catch (cause) {
        if (proposed === original) throw cause;
        const diagnostic =
          cause instanceof Error ? cause.message.slice(0, 2000) : '候选包未通过校验。';
        prepared = prepare(await run(change ? original : proposed, diagnostic));
      }
      const { candidate, memberChange } = prepared;
      await requireSession(actor, request);
      if (base && (await publisher.fingerprint(actor, base.kind, base.release)) !== baseFingerprint)
        throw new CreationProblem(409, '创作过程中基线已更新，请从最新发布版开始。');
      const id = newEntityId();
      const digest = creationReviewDigest(
        candidate,
        input.baseId,
        baseFingerprint,
        sessionId,
        memberChange,
        input.brief
      );
      await db.coordinate(`keeco-creation-session:${sessionId}`, async () => {
        if (
          (await sessionHead(actor, sessionId)) !== head ||
          (previous && (await draft(actor, previous.id)).release)
        )
          throw new CreationProblem(409, '会话已有新的候选，请重新审阅。');
        await db.query(
          `INSERT INTO keeco_creation_candidates
      (id, tenant_id, owner_user_id, kind, files, base_id, base_fingerprint, digest, title, version, session_id, member_change, brief)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            ...scope(actor),
            input.kind,
            JSON.stringify(candidate.files),
            input.baseId,
            baseFingerprint,
            digest,
            candidate.title,
            candidate.version,
            sessionId,
            memberChange ? JSON.stringify(memberChange) : null,
            input.brief
          ]
        );
      });
      return view(
        actor,
        {
          ...input,
          files: candidate.files,
          id,
          digest,
          baseFingerprint,
          release: null,
          sessionId,
          ...(memberChange ? { memberChange } : {})
        },
        candidate,
        base
      );
    })
  );

  app.post(
    `${sessionPath}/candidates/:id/publish`,
    route(async (actor, request) => {
      const sessionId = await requireSession(actor, request);
      const id = z.object({ id: uuid }).parse(request.params).id;
      const { digest } = approval.parse(request.body);
      const initial = await draft(actor, id);
      if (initial.sessionId !== sessionId) throw new CreationProblem(404, '候选不属于当前会话。');
      const packageKey = inspectCreationCandidate(initial.kind, initial.files).supply.packageKey;
      return db.coordinate(`keeco-creation-session:${sessionId}`, () =>
        db.coordinate(
          `keeco-creation:${JSON.stringify([...scope(actor), initial.kind, packageKey])}`,
          async () => {
            const current = await draft(actor, id);
            const candidate = inspectCreationCandidate(current.kind, current.files);
            if (
              current.digest !== digest ||
              creationReviewDigest(
                candidate,
                current.baseId,
                current.baseFingerprint,
                sessionId,
                current.memberChange,
                current.brief
              ) !== digest
            )
              throw new CreationProblem(409, '候选内容已变化，请重新审阅。');
            if (current.release) return current.release;
            if ((await sessionHead(actor, sessionId)) !== current.id)
              throw new CreationProblem(409, '会话已有新的候选，请重新审阅。');
            publisher.validate(candidate);
            const base = await baseline(actor, current.kind, current.baseId);
            if (
              base &&
              (
                await db.query(
                  `SELECT 1 FROM keeco_creation_candidates
        WHERE tenant_id=? AND owner_user_id=? AND base_id=? AND release IS NOT NULL`,
                  [...scope(actor), base.id]
                )
              ).rows.length
            )
              throw new CreationProblem(409, '此基线已发布新版本，请重新选择。');
            const destination = await publisher.publish({
              actor,
              candidate,
              id,
              baseline: base?.release ?? null,
              fingerprint: current.baseFingerprint
            });
            const release = {
              id,
              ...destination,
              kind: current.kind,
              title: candidate.title,
              version: candidate.version
            };
            await db.query(
              'UPDATE keeco_creation_candidates SET release=? WHERE id=? AND tenant_id=? AND owner_user_id=?',
              [JSON.stringify(release), id, ...scope(actor)]
            );
            return release;
          }
        )
      );
    })
  );
}
