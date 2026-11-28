import { releasePluginDeclaration } from '@keeco/contracts';
import type { RunStore } from '@keeco/agent-runtime';
import { NativeAgentTools } from '@keeco/execution-plane';
import { builtinModules } from '@keeco/plugins/catalog';
import { meetingToolContributions } from '@keeco/plugins/meeting';
import { modelToolContributions } from '@keeco/plugins/model-routing';
import { sessionToolNamespaces } from '@keeco/plugins/sessions';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { hostBundles } from '../packages/plugins/src/composition/host-bundles.generated.js';
import { defineNativeToolDefinitions } from '../packages/execution-plane/src/harness/native-tool-bridge.js';
import { PortableSessionTools } from '../packages/execution-plane/src/portable-session-tools.js';

const retired = [
  'session.office',
  'session.meeting.read',
  'session.meeting.next',
  'session.meeting.update',
  'session.model.media',
  'session.model.embed',
  'session.continuation'
];
const reserved = (id: string) => /^session[._]/.test(id);
const core = new Map<string, string>();
for (const [owner, ids] of Object.entries(sessionToolNamespaces))
  for (const id of ids) core.set(id, owner);

it('ships Session primitives only under Session owners and ships product tools under their own IDs', () => {
  const declared = new Map<string, string>();
  for (const [owner, { supply }] of Object.entries(hostBundles)) {
    const manifest = releasePluginDeclaration(supply);
    if (manifest?.specVersion !== '1.1') continue;
    for (const { id, kind } of manifest.capabilities) {
      if (kind !== 'session') continue;
      if (reserved(id)) expect(core.get(id), id).toBe(owner);
      expect(retired, id).not.toContain(id);
      declared.set(id, owner);
    }
  }
  for (const entry of builtinModules) {
    for (const id of entry.capabilities ?? []) {
      if (reserved(id)) expect(core.get(id), id).toBe(entry.module);
      expect(retired, id).not.toContain(id);
    }
  }
  expect(declared.get('office.use')).toBe('documents');
  expect(declared.get('meeting.transcript.read')).toBe('meeting');
  expect(declared.get('model.media')).toBe('model-routing');
  expect(declared.get('model.embed')).toBe('model-routing');
  expect(declared.get('intent.suggest')).toBe('sessions');
  expect(declared.get('session.attachment.read')).toBe('sessions');
});

it('refuses retired IDs and new product aliases at native and portable registration', async () => {
  const store = {} as RunStore;
  const contributions = [
    ...meetingToolContributions(() => null),
    ...modelToolContributions(() => null)
  ];
  const native = new NativeAgentTools({ store, contributions });
  const worker = new NativeAgentTools({ store });
  const portable = new PortableSessionTools(store, contributions, async () => {});
  try {
    for (const id of ['meeting.transcript.read', 'model.media', 'model.embed']) {
      expect(native.canExecute(id), id).toBe(true);
      expect(portable.canExecute(id), id).toBe(true);
    }
    expect(native.canExecute('session.question')).toBe(true);
    expect(native.canExecute('intent.suggest')).toBe(true);
    const forbidden = [...retired, 'session.example.run'];
    for (const id of [...forbidden, ...forbidden.map((name) => name.replaceAll('.', '_'))]) {
      expect(native.canExecute(id), id).toBe(false);
      expect(portable.describeCapability(id), id).toBeNull();
      const tool = {
        id,
        description: 'Host registration fixture',
        schema: z.object({}),
        async run() {
          return {};
        }
      };
      const error = `reserved_session_tool_namespace:${id}`;
      expect(() => new NativeAgentTools({ store, contributions: [tool] })).toThrow(error);
      expect(() => worker.bindContributions([tool])).toThrow(error);
      expect(worker.capabilities).not.toContain(id);
      expect(() => new PortableSessionTools(store, [tool], async () => {})).toThrow(error);
      expect(() =>
        defineNativeToolDefinitions({
          specs: [{ id, description: tool.description, schema: {}, sideEffect: 'none' }],
          invoke: async () => ({}),
          runFor: async () => {
            throw new Error('unused');
          }
        })
      ).toThrow(error);
    }
    worker.bindContributions(contributions);
    expect(worker.canExecute('model.media')).toBe(true);
    expect(() =>
      defineNativeToolDefinitions({
        namePrefix: 'session',
        specs: [
          { id: 'example.run', description: 'Prefixed operation', schema: {}, sideEffect: 'none' }
        ],
        invoke: async () => ({}),
        runFor: async () => {
          throw new Error('unused');
        }
      })
    ).toThrow('reserved_session_tool_namespace:session.example.run');
  } finally {
    await Promise.all([native.close(), worker.close()]);
  }
});
