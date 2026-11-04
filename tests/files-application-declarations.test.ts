import { seedFixedFilesOne } from './helpers/files-fixed-owner.js';
import { zipFromParts } from '@keeco/office-kernel';
import { ArtifactService, FsBlobStore, SqliteArtifactMetaStore } from '@keeco/artifacts';
import { resolvePersonalDataRoot } from '@keeco/storage';
import { DocumentHostAttachments } from '@keeco/execution-plane';
import { sessionRuntimeTools, type SessionRuntimeHost } from '@keeco/plugins/builtin/sessions';
import { createLocalFileSessionAttachmentReader } from '../apps/api/src/local-file-session-attachments.js';
import { localFilesAuthority } from '../apps/api/src/local-files-authority.js';
import { fileBuiltinTools } from '@keeco/plugins/builtin/files';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createRunToolApprovalPolicyCore } from '../packages/execution-plane/src/harness/approval-core.js';
import { applicationDeclarationOf } from '../packages/execution-plane/dist/application-permission-port.js';
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import { SqliteAuthorityCeilingSource } from '@keeco/identity';
import {
  SqliteRunStore,
  PgMirroringSessionLedgerQueries,
  buildExecutionBinding
} from '@keeco/agent-runtime';
import {
  CapabilityPermissions,
  SqliteCapabilityPermissionStorage,
  SqliteApplicationInvocation,
  createRunPrincipalReader
} from '@keeco/execution-plane';
import { SqliteRunLedgerPort } from '@keeco/plugin-platform';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { SqliteApplicationPermissionDeclarations } from '../packages/execution-plane/src/application-permission-declarations.js';

it.each([false, true])(
  'validates genuine files tool consumers and native declarations with Session binding=%s',
  async (sessionBound) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-files-declarations-'));
    const key = randomBytes(32);
    if (sessionBound) await seedFixedFilesOne(join(root, 'data'), key);
    const host = await startPersonalLocal(
      configSchema.parse({
        identity: {
          mode: 'local-default',
          localOrigin: 'http://127.0.0.1',
          cookieName: 'isolated_declarations'
        },
        personal: { dataRoot: join(root, 'data') },
        artifacts: { directory: join(root, 'attachments') },
        logging: { level: 'silent' }
      }),
      {
        admissionRuns: true,
        userTerminalHome: join(root, 'home'),
        hostKey: {
          id: 'isolated',
          state: async () => 'available',
          current: async () => ({ keyId: 'isolated', key }),
          historical: async () => null,
          close: async () => {}
        }
      }
    );
    try {
      const owner = (await host.owners.current())!;
      const db = host.runtime.context.sqliteDatabase;
      const sessionQueries = new PgMirroringSessionLedgerQueries(db);
      const store = await SqliteRunStore.open(db, { sessions: sessionQueries });
      const proof = await (
        await SqliteAuthorityCeilingSource.open(db)
      ).ceiling({
        subject: { kind: 'local-owner', ownerId: owner.ownerId },
        workspaceId: 'personal'
      });
      if (!proof.ok || !proof.facts.localOwnerAuthentication)
        throw new Error('owner proof missing');
      const principal = {
        tenantId: owner.tenantId,
        workspaceId: 'personal',
        subject: { kind: 'user' as const, id: owner.userId },
        source: 'trusted-local' as const,
        delegatedBy: null,
        localOwnerAuthentication: proof.facts.localOwnerAuthentication
      };
      const capability = 'files.list';
      const budget = { maxCalls: 10, maxAttemptsPerCall: 2, runDeadlineMs: 60_000 };
      const binding = buildExecutionBinding({
        principal,
        agent: null,
        model: null,
        skills: [],
        budget,
        tools: [capability, 'files.read', 'files.manage', 'session.attachment.read'].map(
          (capability) => ({
            capability,
            capabilityVersion: '1.0.0',
            plugin: null,
            operations: []
          })
        ),
        targetRequirements: { networkPolicy: null, deploymentTarget: null, sandboxProvider: null },
        compilerVersion: 'execution-binding-compiler/v1'
      });
      const runId = newEntityId();
      let session: { sessionId: string; inputId: string; inputSeq: number } | undefined;
      if (sessionBound) {
        const admission = host.runtime.context.personalLocalSessions.admission;
        const draft = await admission.createDraft(owner.tenantId, owner.userId, 60000, new Date());
        const accepted = await admission.accept({
          tenantId: owner.tenantId,
          workspaceId: 'personal',
          actor: { type: 'human', id: owner.userId },
          submissionToken: draft.submissionToken,
          payloadDigest: 'isolated-files-tool-input',
          kind: 'queue',
          content: { text: '管理我的文件' },
          now: new Date()
        });
        if (accepted.outcome !== 'accepted')
          throw new Error(`session admission: ${accepted.outcome}`);
        session = accepted;
      }
      await store.submitRun({
        ...(session
          ? {
              sessionAdmission: {
                sessionId: session.sessionId,
                inputId: session.inputId,
                stopEpoch: 0,
                role: 'root' as const
              },
              sessionContext: {
                sessionId: session.sessionId,
                sourceInputSeq: session.inputSeq,
                policyRevision: 0,
                digest: 'isolated-files-snapshot',
                sections: []
              }
            }
          : {}),
        runId,
        taskId: newEntityId(),
        tenantId: owner.tenantId,
        workspaceId: 'personal',
        authority: 'isolated',
        idempotencyKey: runId,
        idempotencyDigest: runId,
        prompt: '',
        tools: [capability, 'files.read', 'files.manage', 'session.attachment.read'],
        budget,
        binding,
        principal,
        history: null,
        executionKind: 'harness',
        approvalMode: 'full_access',
        now: new Date()
      });
      const ledger = new SqliteRunLedgerPort(db),
        runtimeSessionId = newEntityId();
      expect(
        (
          await ledger.claimQueuedRun({
            runId,
            runtimeSessionId,
            tenantId: owner.tenantId,
            workspaceId: 'personal',
            conversationId: newEntityId(),
            publicationId: 'isolated',
            generationId: 'isolated',
            createdAt: new Date().toISOString()
          })
        ).claimed
      ).toBe(true);
      const ownership = (await ledger.resolveRunForSession(runtimeSessionId))!;
      const run = (await store.getRun(runId))!;
      const reference = {
        kind: 'native-tool-preparation' as const,
        runId,
        runtimeSessionId,
        writerFence: ownership.writerFence,
        callId: 'tool:agenda-read',
        generation: run.leaseGeneration,
        bindingDigest: binding.closureDigest
      };
      const apps = host.runtime.context.appStore;
      const actor = { kind: 'local-owner' as const, id: owner.ownerId };
      // Use the real management catalog projection to retain immutable source/version evidence.
      const catalog = await apps.management.browse(actor, { category: 'builtin-app' });
      const row = catalog.find((row) => row.item.name === '文件')!;
      await expect.poll(async () => !!(await apps.filesHost!.admitted())).toBe(true);
      const ready = (await apps.filesHost!.admitted())!;
      const installed = { installation: ready.installation };
      const policyKey = `application:${row.item.id}`;
      const definition = host.runtime.harness.capabilityCatalog
        .list()
        .find((item) => item.id === capability)!;
      expect(definition.registered).toBe(true);
      const declarations = await SqliteApplicationPermissionDeclarations.open(
        db,
        store,
        async (_run, capability) => {
          const current = await apps.filesHost!.admitted(capability);
          return current
            ? {
                ownerId: owner.ownerId,
                installationId: current.installation.id,
                revisionId: current.revision.id,
                versionId: current.plan.versionId,
                controlRevision: current.installation.controlRevision,
                destination: '本机个人文件与会话附件'
              }
            : null;
        },
        { ownerId: owner.ownerId, itemId: row.item.id, domain: 'files' }
      );
      const args = { query: '', type: 'all' as const, offset: 0 };
      const permissions = new CapabilityPermissions(
        await SqliteCapabilityPermissionStorage.open(db, store),
        () => host.runtime.harness.capabilityCatalog.list()
      );
      permissions.attachApplications(declarations);
      const offer = (await permissions.offer(run, capability, args))!;
      expect(offer).toBeTruthy();
      expect(await permissions.allowsTaskDelegation(run, offer, args)).toBe(false);
      await expect(
        declarations.declare({ ...reference, writerFence: 'wrong' }, run, definition, args, offer)
      ).rejects.toThrow();
      expect(await declarations.list(owner.ownerId, 'builtin:assistant')).toEqual([]);
      const bridgeReference = { ...reference, callId: 'tool:agenda-bridge' };
      const approve = createRunToolApprovalPolicyCore(
        store,
        { waiver: async () => null },
        permissions
      );
      expect(
        await approve({
          preparation: bridgeReference,
          runId,
          tenantId: owner.tenantId,
          callId: 'agenda-bridge',
          capabilityId: capability,
          toolName: capability,
          toolSchema: definition.schema,
          arguments: args,
          sideEffect: definition.sideEffect,
          signal: new AbortController().signal
        })
      ).toMatchObject({ kind: 'allow' });
      const basis = () =>
        db.query(
          'SELECT run_id,call_id,executor_key,basis FROM capability_authorization_records WHERE run_id=?',
          [runId]
        );
      expect((await basis()).rows).toEqual([
        {
          run_id: runId,
          call_id: 'agenda-bridge',
          executor_key: 'builtin:assistant',
          basis: 'task-full-access'
        }
      ]);
      await permissions.recordDelegation(run, offer, 'agenda-bridge', args);
      await permissions.recordDelegation(run, offer, 'undeclared', args);
      await permissions.recordDelegation(run, offer, 'agenda-bridge', {
        ...args,
        cursor: newEntityId()
      });
      expect((await basis()).rows).toHaveLength(1);
      const display = applicationDeclarationOf(bridgeReference);
      expect(display).toMatchObject({ capability, destination: '本机个人文件与会话附件' });
      const saved = await declarations.declare(reference, run, definition, args, offer);
      expect(
        (await declarations.list(owner.ownerId, 'builtin:assistant')).some(
          (row) => row.id === display?.id
        )
      ).toBe(true);
      expect((await declarations.declare(reference, run, definition, args, offer)).id).toBe(
        saved.id
      );
      expect(await declarations.matches(run, capability, args, offer, reference.callId)).toBe(true);
      expect(
        await declarations.matches(
          run,
          capability,
          { ...args, cursor: newEntityId() },
          offer,
          reference.callId
        )
      ).toBe(false);
      await expect(
        declarations.declare(reference, run, definition, { ...args, cursor: newEntityId() }, offer)
      ).rejects.toThrow();
      expect(await permissions.allowsTaskDelegation(run, offer, args)).toBe(true);
      const native = { ...reference, kind: 'native-tool' as const, attemptId: newEntityId() };
      expect(
        await ledger.beginDispatch({
          ownership,
          callId: native.callId,
          attemptId: native.attemptId,
          providerOrTool: capability,
          kind: 'tool',
          intent: {
            executionPin: { capability },
            arguments: args,
            sideEffect: definition.sideEffect,
            schemaDigest:
              'sha256:' +
              createHash('sha256').update(JSON.stringify(definition.schema)).digest('hex')
          }
        })
      ).toMatchObject({ state: 'new' });
      const invocation = new SqliteApplicationInvocation(
        db,
        store,
        permissions,
        createRunPrincipalReader({
          store,
          hostAuthority: 'device',
          proofActive: async (principal) => {
            const actual = await host.owners.current();
            return (
              principal.localOwnerAuthentication?.ownerId === actual?.ownerId &&
              principal.localOwnerAuthentication?.deviceId === actual?.deviceId
            );
          }
        })
      );
      await expect(
        invocation.invocation(run, capability, args, { ...native, writerFence: 'wrong' })
      ).rejects.toThrow();
      await expect(
        invocation.invocation(run, capability, { ...args, cursor: newEntityId() }, native)
      ).rejects.toThrow();
      const tools = fileBuiltinTools(
        () => host.runtime.context.personalFiles,
        async (live, capability, args, native) => ({
          ...(await invocation.invocation(live, capability, args, native)),
          tenantId: owner.tenantId,
          userId: owner.userId
        })
      );
      const list = tools.find((t) => t.id === 'files.list')!;
      expect(
        await list.run(args, run, undefined, { callId: reference.callId.slice(5), native })
      ).toMatchObject({ data: [] });
      await expect(list.run(args, run, undefined, { callId: 'wrong', native })).rejects.toThrow();
      await expect(
        list.run(args, run, undefined, { callId: reference.callId.slice(5) })
      ).rejects.toThrow();
      if (sessionBound) {
        let stage = 'publish';
        try {
          const attachmentOwner = new DocumentHostAttachments(
            new ArtifactService(
              new SqliteArtifactMetaStore(db),
              new FsBlobStore(resolvePersonalDataRoot(join(root, 'data')).objectsDir)
            ),
            new SqliteArtifactMetaStore(db)
          );
          const bytes = Buffer.from(
            zipFromParts({
              '[Content_Types].xml': new TextEncoder().encode(
                '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
              ),
              '_rels/.rels': new TextEncoder().encode(
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
              ),
              'word/document.xml': new TextEncoder().encode(
                '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Original private Session attachment</w:t></w:r></w:p><w:sectPr/></w:body></w:document>'
              )
            })
          );
          const published = await attachmentOwner.publish(owner, {
            id: newEntityId(),
            name: 'original.docx',
            mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            content: bytes
          });
          const input = {
            attachmentId: published.artifactId ?? published.id,
            digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
            mode: 'structure' as const
          };
          const alias = 'session.attachment.read',
            definition = host.runtime.harness.capabilityCatalog
              .list()
              .find((row) => row.id === alias)!;
          const missingPreparation = { ...reference, callId: 'tool:attachment-missing' };
          const missingNative = {
            ...missingPreparation,
            kind: 'native-tool' as const,
            attemptId: newEntityId()
          };
          const dispatchAlias = async (native: typeof missingNative) =>
            ledger.beginDispatch({
              ownership,
              callId: native.callId,
              attemptId: native.attemptId,
              providerOrTool: alias,
              kind: 'tool',
              intent: {
                executionPin: { capability: alias },
                arguments: input,
                sideEffect: definition.sideEffect,
                schemaDigest:
                  'sha256:' +
                  createHash('sha256').update(JSON.stringify(definition.schema)).digest('hex')
              }
            });
          await dispatchAlias(missingNative);
          const authority = localFilesAuthority({
            appStore: apps,
            authorization: host.runtime.context.authorization,
            owner: () => host.owners.current(),
            hostProfile: 'desktop',
            fence: async () => {
              await db.query('SELECT 1');
            },
            policy: (_ownerId, capability, action) =>
              permissions.withApplicationPolicy(owner.userId, capability, action)
          });
          const read = createLocalFileSessionAttachmentReader({
            invocation: () => invocation,
            admission: () => authority.admission,
            attachments: attachmentOwner,
            // This fixture tests the files/native contract; document policy is tested on the real local host separately.
            documentAccess: async (actor, operation, validate, action) => {
              expect(actor).toEqual({ tenantId: owner.tenantId, userId: owner.userId });
              expect(operation).toBe('read');
              await validate();
              return action();
            },
            office: host.runtime.context.office
          });
          const tool = sessionRuntimeTools({
            resolve: () => ({ attachments: read }) as SessionRuntimeHost,
            interactions: []
          }).find((tool) => tool.id === alias)!;
          await expect(
            tool.run(input, run, undefined, { callId: 'attachment-missing', native: missingNative })
          ).rejects.toThrow();
          const preparation = { ...reference, callId: 'tool:attachment-read' };
          const native = { ...preparation, kind: 'native-tool' as const, attemptId: newEntityId() };
          stage = 'old-version';
          const current = (await apps.filesHost!.admitted())!;
          const oldVersion = await apps.catalog.getVersion(
            actor,
            current.plan.itemId,
            current.plan.versionId
          );
          expect(oldVersion?.label).toBe('2026.11.01.1');
          expect(await apps.filesHost!.admitted(alias)).toBeNull();
          await expect(
            declarations.declare(
              preparation,
              run,
              definition,
              input,
              (await permissions.offer(run, alias, input))!
            )
          ).rejects.toThrow();
          const update = await apps.filesHost!.planUpdate(
            actor,
            row.item.id,
            row.version.id,
            current.installation.controlRevision
          );
          await apps.filesHost!.commitUpdate(
            actor,
            row.item.id,
            update.id,
            'native-alias-explicit-update'
          );
          await expect.poll(async () => !!(await apps.filesHost!.admitted(alias))).toBe(true);
          stage = 'declare';
          await declarations.declare(
            preparation,
            run,
            definition,
            input,
            (await permissions.offer(run, alias, input))!
          );
          await dispatchAlias(native);
          stage = 'read';
          expect(
            await tool.run(input, run, undefined, { callId: 'attachment-read', native })
          ).toMatchObject({ contentDigest: input.digest });
          await expect(
            tool.run(input, run, undefined, { callId: 'attachment-read' })
          ).rejects.toThrow();
          stage = 'set-deny';
          const readSetting = (
            await permissions.snapshot(owner.userId, policyKey)
          ).capabilities.find((row) => row.id === 'files.read')!;
          await permissions.setMode(
            owner.userId,
            {
              capability: 'files.read',
              revision: readSetting.settingsRevision,
              definitionDigest: readSetting.definitionDigest
            },
            'deny',
            policyKey
          );
          expect((await permissions.contexts(owner.userId, alias)).mode).toBe('deny');
          await expect(
            tool.run(input, run, undefined, { callId: 'attachment-read', native })
          ).rejects.toThrow();
          stage = 'set-unset';
          const deniedSetting = (
            await permissions.snapshot(owner.userId, policyKey)
          ).capabilities.find((row) => row.id === 'files.read')!;
          await permissions.setMode(
            owner.userId,
            {
              capability: 'files.read',
              revision: deniedSetting.settingsRevision,
              definitionDigest: deniedSetting.definitionDigest
            },
            'unset',
            policyKey
          );
        } catch (error) {
          throw new Error(`alias stage ${stage}`, { cause: error });
        }
      }
      const prepare = async (call: string, operation: Record<string, unknown>, declared = true) => {
        const capability = 'files.manage',
          input = { operation };
        const definition = host.runtime.harness.capabilityCatalog
          .list()
          .find((t) => t.id === capability)!;
        const preparation = { ...reference, callId: `tool:${call}` };
        if (declared)
          await declarations.declare(
            preparation,
            run,
            definition,
            input,
            (await permissions.offer(run, capability, input))!
          );
        const native = { ...preparation, kind: 'native-tool' as const, attemptId: newEntityId() };
        await ledger.beginDispatch({
          ownership,
          callId: native.callId,
          attemptId: native.attemptId,
          providerOrTool: capability,
          kind: 'tool',
          intent: {
            executionPin: { capability },
            arguments: input,
            sideEffect: definition.sideEffect,
            schemaDigest:
              'sha256:' +
              createHash('sha256').update(JSON.stringify(definition.schema)).digest('hex')
          }
        });
        return native;
      };
      const operation = { action: 'create-file', name: 'native.md', parentId: null };
      const manage = tools.find((t) => t.id === 'files.manage')!;
      const missing = await prepare('missing', operation, false);
      await expect(
        manage.run({ operation }, run, undefined, { callId: 'missing', native: missing })
      ).rejects.toThrow();
      const createCall = sessionBound ? 'create-' + 'x'.repeat(180) : 'create';
      const create = await prepare(createCall, operation);
      const first = await manage.run({ operation }, run, undefined, {
        callId: createCall,
        native: create
      });
      expect(Object.keys(first).sort()).toEqual(['id', 'kind', 'name']);
      const receiptKey = String(
        (await db.query('SELECT command_id FROM file_command_receipts')).rows[0]!.command_id
      );
      expect(receiptKey.length).toBeLessThanOrEqual(200);
      if (!sessionBound) expect(receiptKey).toBe(`native:${run.id}:${create.callId}`);
      expect(
        await manage.run({ operation }, run, undefined, { callId: createCall, native: create })
      ).toEqual(first);
      expect((await db.query('SELECT document_id FROM local_document_states')).rows).toHaveLength(
        1
      );
      // Exercise the original native read tool with its own sealed declaration and dispatch.
      const readTool = tools.find((tool) => tool.id === 'files.read')!;
      const readInput = { kind: 'document', id: first.id };
      const readDefinition = host.runtime.harness.capabilityCatalog
        .list()
        .find((row) => row.id === 'files.read')!;
      const readPreparation = { ...reference, callId: 'tool:file-read' };
      await declarations.declare(
        readPreparation,
        run,
        readDefinition,
        readInput,
        (await permissions.offer(run, 'files.read', readInput))!
      );
      const readNative = {
        ...readPreparation,
        kind: 'native-tool' as const,
        attemptId: newEntityId()
      };
      await ledger.beginDispatch({
        ownership,
        callId: readNative.callId,
        attemptId: readNative.attemptId,
        providerOrTool: 'files.read',
        kind: 'tool',
        intent: {
          executionPin: { capability: 'files.read' },
          arguments: readInput,
          sideEffect: readDefinition.sideEffect,
          schemaDigest:
            'sha256:' +
            createHash('sha256').update(JSON.stringify(readDefinition.schema)).digest('hex')
        }
      });
      expect(
        await readTool.run(readInput, run, undefined, { callId: 'file-read', native: readNative })
      ).toMatchObject({ id: first.id, kind: 'document', name: 'native.md' });
      await expect(
        readTool.run(readInput, run, undefined, { callId: 'file-read' })
      ).rejects.toThrow();
      await expect(
        readTool.run({ ...readInput, id: newEntityId() }, run, undefined, {
          callId: 'file-read',
          native: readNative
        })
      ).rejects.toThrow();
      const setReadMode = async (mode: 'deny' | 'unset') => {
        const setting = (await permissions.snapshot(owner.userId, policyKey)).capabilities.find(
          (row) => row.id === 'files.read'
        )!;
        await permissions.setMode(
          owner.userId,
          {
            capability: 'files.read',
            revision: setting.settingsRevision,
            definitionDigest: setting.definitionDigest
          },
          mode,
          policyKey
        );
      };
      await setReadMode('deny');
      await expect(
        readTool.run(readInput, run, undefined, { callId: 'file-read', native: readNative })
      ).rejects.toThrow();
      await setReadMode('unset');
      const access = await invocation.invocation(run, 'files.manage', { operation }, create);
      await expect(
        host.runtime.context.personalFiles
          .forInvocation(access.invocation)
          .nativeOperate(
            { tenantId: owner.tenantId, userId: newEntityId() },
            operation as never,
            'foreign'
          )
      ).rejects.toThrow();
      await expect(
        manage.run({ operation: { ...operation, name: 'changed.md' } }, run, undefined, {
          callId: createCall,
          native: create
        })
      ).rejects.toThrow();
      const lateOperation = { action: 'create-file', name: 'late.md', parentId: null };
      const late = await prepare('late', lateOperation);
      let resume!: () => void;
      let entered!: () => void;
      const atCommit = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const wait = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const transaction = db.transaction.bind(db);
      const intercept = vi.spyOn(db, 'transaction').mockImplementation(async (statements) => {
        if (statements.some((s) => s.sql.startsWith('INSERT INTO file_command_receipts'))) {
          entered();
          await wait;
        }
        return transaction(statements);
      });
      try {
        const pending = manage
          .run({ operation: lateOperation }, run, undefined, { callId: 'late', native: late })
          .then(
            (value) => ({ value }),
            (error: unknown) => {
              return { error };
            }
          );
        await Promise.race([
          atCommit,
          pending.then((outcome) => {
            throw new Error(
              `operation settled before its commit boundary: ${JSON.stringify(outcome)}`
            );
          })
        ]);
        if (session)
          await host.runtime.context.personalLocalSessions.store.bumpStopEpoch(
            { tenantId: owner.tenantId },
            session.sessionId,
            0,
            new Date(),
            true
          );
        else {
          const current = (await permissions.snapshot(owner.userId, policyKey)).capabilities.find(
            (t) => t.id === 'files.manage'
          )!;
          await permissions.setMode(
            owner.userId,
            {
              capability: 'files.manage',
              revision: current.settingsRevision,
              definitionDigest: current.definitionDigest
            },
            'deny',
            policyKey
          );
        }
        resume();
        expect(await pending).toHaveProperty('error');
        expect((await db.query('SELECT document_id FROM local_document_states')).rows).toHaveLength(
          1
        );
        expect((await db.query('SELECT command_id FROM file_command_receipts')).rows).toHaveLength(
          1
        );
      } finally {
        resume();
        intercept.mockRestore();
      }
      await apps.installations.control(actor, installed.installation.id, {
        action: 'disable',
        expectedRevision: (await apps.installations.get(actor, installed.installation.id))!
          .controlRevision,
        idempotencyKey: 'files-stop'
      });
      expect(await declarations.matches(run, capability, args, offer, reference.callId)).toBe(
        false
      );
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  30000
);
