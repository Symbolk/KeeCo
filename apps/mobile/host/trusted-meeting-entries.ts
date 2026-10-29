import type { Composition } from '@keeco/plugins/composition/portable';
import { meetingProjection } from '@keeco/plugins/builtin/meeting/portable';
import { mobileMeetingPayloads } from '@keeco/contracts/mobile-native-bridge';
import { meetingSnapshot } from '@keeco/contracts';
import {
  createMeetingService,
  createSqliteMeetingStore,
  type MeetingActor
} from '@keeco/plugins/builtin/meeting/portable';
import { createMeetingTaskPort } from '@keeco/execution-plane/portable';
import { SqliteRunLedgerPort } from '@keeco/plugin-platform/portable';
import type { MobileSqliteDriver } from './sqlite-driver.js';
import type { TrustedAccountView } from './trusted-entries.js';
import type { TrustedChatServices } from './trusted-chat-entries.js';
import type { TrustedSessionStores } from './trusted-session-entries.js';
import { TrustedEntryFailure, type TrustedEntryHandler } from './trusted-engine-core.js';

export async function openTrustedMeetings(
  composition: Pick<Composition, 'mount'>,
  ...args: Parameters<typeof openMeetingEntries>
): Promise<Awaited<ReturnType<typeof openMeetingEntries>>> {
  let result!: Awaited<ReturnType<typeof openMeetingEntries>>;
  await composition.mount({
    name: '@keeco/plugins/builtin/meeting',
    projection: meetingProjection,
    plugin: {
      name: 'keeco-mobile-meeting',
      provide: ['meeting'],
      async apply(ctx) {
        const owner = await openMeetingEntries(...args);
        ctx.effect(() => () => owner.service.dispose());
        ctx.provide('meeting', owner.service);
        result = owner;
      }
    }
  });
  return result;
}

async function openMeetingEntries(
  driver: MobileSqliteDriver,
  stores: TrustedSessionStores,
  chat: TrustedChatServices,
  resolve: () => Promise<TrustedAccountView | null>,
  attachments?: Pick<
    import('@keeco/execution-plane/portable').PortableDocumentHostAttachments,
    'metadata'
  >
) {
  const actor = async (): Promise<MeetingActor> => {
    const account = await resolve();
    if (!account?.ownerUser)
      throw Object.assign(new Error('请重新打开 KeeCo。'), { statusCode: 401 });
    return {
      accountId: account.accountId,
      tenantId: account.ownerUser.tenantId,
      userId: account.ownerUser.userId
    };
  };
  const service = await createMeetingService({
    store: await createSqliteMeetingStore(driver),
    sessions: stores.sessions,
    sessionProjects: (actor, ids) => stores.projects.sessionProjects(actor, ids),
    validateActor: async (expected) => {
      const current = await actor();
      if (
        current.accountId !== expected.accountId ||
        current.tenantId !== expected.tenantId ||
        current.userId !== expected.userId
      )
        throw Object.assign(new Error('无权访问该会议。'), { statusCode: 403 });
    },
    verifyAudio: async (actor, id) => {
      if (attachments) return attachments.metadata(actor, id);
      throw Object.assign(new Error('录音附件存储暂不可用，请保留本机录音后重试。'), {
        statusCode: 503
      });
    },
    tasks: createMeetingTaskPort({
      service: () => chat.service,
      admission: stores.admission,
      runs: () => stores.runs,
      workspaceId: 'personal',
      ledger: () => new SqliteRunLedgerPort(driver),
      ceiling: async (expected) => {
        const current = await actor();
        if (current.accountId !== expected.accountId)
          throw Object.assign(new Error('无权访问该会议。'), { statusCode: 403 });
        return { tenantId: current.tenantId, workspaceId: 'personal' };
      }
    })
  });
  const entries = new Map<string, TrustedEntryHandler>();
  for (const operation of Object.keys(
    mobileMeetingPayloads
  ) as (keyof typeof mobileMeetingPayloads)[]) {
    entries.set(operation, async (raw) => {
      const parsed = mobileMeetingPayloads[operation].safeParse(raw);
      if (!parsed.success)
        throw new TrustedEntryFailure('trusted_payload_invalid', 'invalid meeting request');
      try {
        const current = await actor();
        if (operation === 'meeting.list')
          return service.catalog(current, mobileMeetingPayloads['meeting.list'].parse(raw));
        if (operation === 'meeting.get') {
          const input = mobileMeetingPayloads['meeting.get'].parse(raw);
          return meetingSnapshot(
            await service.get(current, input.sessionId, input.history),
            input,
            input.history
          );
        }
        const input = mobileMeetingPayloads['meeting.command'].parse(raw);
        return meetingSnapshot(
          await service.command(current, input.sessionId, input.command),
          input
        );
      } catch (error) {
        if (error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number')
          return {
            ok: false,
            status: error.statusCode,
            code: 'meeting_request_failed',
            message: error.message
          };
        throw error;
      }
    });
  }
  return { service, entries };
}
