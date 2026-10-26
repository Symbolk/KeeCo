import { mobileMeetingPayloads } from '@keeco/contracts/mobile-native-bridge';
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
        const result =
          operation === 'meeting.get'
            ? await service.get(current, parsed.data.sessionId)
            : await service.command(
                current,
                parsed.data.sessionId,
                mobileMeetingPayloads['meeting.command'].parse(raw).command
              );
        if (
          !result.meeting ||
          (operation === 'meeting.get' && mobileMeetingPayloads['meeting.get'].parse(raw).history)
        )
          return result;
        const { revisions: _revisions, ...meeting } = result.meeting;
        return { meeting };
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
