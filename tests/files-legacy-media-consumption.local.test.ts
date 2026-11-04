import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { defaultAgentDriver, type ModelGenerateRequest } from '@keeco/agent-runtime';
import {
  documentModelMediaReader,
  documentModelOutputWriter
} from '../packages/execution-plane/src/model-media.js';
import { createLocalDataModelSourceValidator } from '../apps/api/src/local-data-model-sources.js';
import { createLocalFileModelInputValidator } from '../apps/api/src/local-file-model-input.js';
import { filesNativeModelFixture } from './helpers/files-native-model.js';

// Durable protocol receipts exercise authorization and actual attachment bytes.
// No model adapter or model invocation is used by these tests.
it.each(['assistant', 'tool', 'without-digest'] as const)(
  'consumes retained legacy %s bytes under current application permissions',
  async (role) => {
    const f = await filesNativeModelFixture('none');
    try {
      const bytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZkAAAAASUVORK5CYII=',
        'base64'
      );
      const output = await documentModelOutputWriter(f.attachmentsOwner)(f.owner, {
        content: '',
        toolCalls: [],
        contentParts: [
          {
            type: 'image',
            source: { kind: 'inline', mediaType: 'image/png', data: bytes.toString('base64') }
          }
        ]
      });
      const part = output.contentParts![0]!;
      if (part.type !== 'image' || part.source.kind !== 'attachment')
        throw Error('attachment required');
      const source = { ...part.source };
      if (role === 'without-digest') delete source.digest;
      const retained = { ...part, source };
      const runId = newEntityId(),
        callId = newEntityId(),
        attemptId = newEntityId();
      const providerId = 'original-tool-call';
      const result = { text: JSON.stringify({ modelContentParts: [retained] }) };
      const state = defaultAgentDriver.modelSettled(
        defaultAgentDriver.initialize('Inspect the attachment'),
        {
          content: '',
          toolCalls:
            role === 'tool'
              ? [{ id: providerId, name: 'session.attachment.read', arguments: '{}' }]
              : [],
          contentParts: role === 'tool' ? [] : [retained]
        }
      );
      const transcript =
        role === 'tool'
          ? defaultAgentDriver.toolsSettled(state, [
              { toolCallId: providerId, succeeded: true, output: result.text }
            ]).transcript
          : [...state.transcript, { role: 'assistant', content: '', contentParts: [retained] }];
      await f.db.query(
        `INSERT INTO agent_runs(id,tenant_id,workspace_id,authority,idempotency_key,idempotency_digest,status,input,budget,usage,lease_generation,barrier,driver_state,binding,created_at,updated_at,execution_kind)
         VALUES(?,?,?,'test',?,?,'running',?,'{}','{}',1,?, 'null',?,0,0,'legacy')`,
        [
          runId,
          f.owner.tenantId,
          'personal',
          runId,
          runId,
          JSON.stringify({ principal: { subject: { id: f.owner.userId } } }),
          JSON.stringify({ active: false }),
          JSON.stringify({ closureDigest: 'original-binding' })
        ]
      );
      if (role === 'tool')
        await f.db.query(
          `INSERT INTO agent_calls(id,run_id,task_id,kind,status,capability_id,capability_version,input,idempotency_key,generation,attempt_count,side_effect,result,created_at,updated_at)
         VALUES(?,?,?,'tool','succeeded','session.attachment.read','1',?,?,1,1,'none',?,0,0)`,
          [
            newEntityId(),
            runId,
            newEntityId(),
            JSON.stringify({ toolCallId: providerId, rawArguments: '{}' }),
            newEntityId(),
            JSON.stringify(result)
          ]
        );
      await f.db.query(
        `INSERT INTO agent_calls(id,run_id,task_id,kind,status,capability_id,capability_version,input,idempotency_key,generation,attempt_count,side_effect,created_at,updated_at)
         VALUES(?,?,?,'model','dispatched','model.generate','1',?,?,1,1,'none',0,0)`,
        [callId, runId, newEntityId(), JSON.stringify({ transcript }), callId]
      );
      await f.db.query(
        "INSERT INTO agent_attempts(id,call_id,run_id,generation,target_id,status,lease_expires_at,dispatched_at) VALUES(?,?,?,1,?,'in-flight',?,?)",
        [
          attemptId,
          callId,
          runId,
          newEntityId(),
          new Date(Date.now() + 120_000).toISOString(),
          new Date().toISOString()
        ]
      );
      const invocation = {
        runId,
        callId,
        attemptId,
        generation: 1,
        bindingDigest: 'original-binding',
        principal: { tenantId: f.owner.tenantId, subjectId: f.owner.userId }
      } as ModelGenerateRequest['invocation'];
      const sources = createLocalDataModelSourceValidator({
        format: 'legacy',
        listCalls: f.store.listCalls.bind(f.store),
        readToolEvidence: f.store.readToolEvidence.bind(f.store),
        consume: async () => {
          throw Error('This receipt is a file, not data output');
        }
      });
      const validate = createLocalFileModelInputValidator({
        store: () => f.store,
        owner: async (actor) => {
          const current = await f.host.owners.current();
          if (current?.userId !== actor.userId || current.tenantId !== actor.tenantId)
            throw Error('owner changed');
        },
        getInput: async () => {
          throw Error('No user input attachment in this model call');
        },
        input: f.fileInput,
        document: f.documentInput,
        metadata: f.attachmentsOwner.metadata.bind(f.attachmentsOwner),
        legacyToolSources: sources
      });
      const reader = documentModelMediaReader(f.attachmentsOwner);
      const read = async (during?: () => Promise<unknown>) => {
        await validate.media(f.owner, invocation, source);
        const media = await reader(f.owner, source);
        await during?.();
        await validate.media(f.owner, invocation, source);
        return media;
      };
      expect(await read()).toEqual({
        kind: 'inline',
        mediaType: 'image/png',
        data: bytes.toString('base64')
      });
      expect((await f.attachmentsOwner.metadata(f.owner, source.attachmentId)).digest).toBe(
        `sha256:${createHash('sha256').update(bytes).digest('hex')}`
      );
      await expect(
        validate.media(f.owner, invocation, { ...source, digest: `sha256:${'0'.repeat(64)}` })
      ).rejects.toThrow('file_model_attachment_provenance_invalid');
      await expect(read(f.deny)).rejects.toThrow();
      await expect(read()).rejects.toThrow();
      await f.restoreFiles();
      expect((await read()).data).toBe(bytes.toString('base64'));
      const metadata = await f.attachmentsOwner.metadata(f.owner, source.attachmentId);
      const stored = await f.db.query('SELECT blob_key FROM artifacts WHERE id=?', [
        metadata.artifactId
      ]);
      const path = join(f.blobDirectory, String(stored.rows[0]!.blob_key));
      const damaged = Buffer.from(bytes);
      damaged[damaged.length - 1] = damaged[damaged.length - 1]! ^ 1;
      try {
        await writeFile(path, damaged);
        await expect(read()).rejects.toThrow();
      } finally {
        await writeFile(path, bytes);
      }
      expect((await read()).data).toBe(bytes.toString('base64'));
      await expect(
        read(async () => {
          await f.db.query("UPDATE agent_runs SET status='canceled' WHERE id=?", [runId]);
        })
      ).rejects.toThrow('file_model_dispatch_invalid');
    } finally {
      await f.cleanup();
    }
  },
  30000
);
