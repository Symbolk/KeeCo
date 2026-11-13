import { seedSessionPreferences } from './sessionDraft';
/** Desktop uses the same one-shot admission as the Session composer. */
import { uploadAgentAttachment, getAgentAttachment } from '@keeco/shared/api';
import {
  AcceptedSessionSubmissionError,
  presentSessionSubmissionError,
  sendSessionInput
} from './submission';
import type { SessionSubmitInputRequest } from './sessionApi';
import type { AppSessionSelection } from './types';

export interface SessionHandoffResult {
  ok: boolean;
  sessionId?: string;
  recoverySessionId?: string;
  error?: string;
}
const uploads = new WeakMap<File, { userId: string; id: string }>();

export async function submitSessionOneShot(
  text: string,
  options: {
    executionOptions?: SessionSubmitInputRequest['executionOptions'];
    userId?: string;
    modelId?: string;
    files?: File[];
    /** Existing backend-owned attachments restored from the local draft. */
    attachmentVersionIds?: readonly string[];
    applications?: AppSessionSelection[];
    agentId?: string;
    externalAgent?: SessionSubmitInputRequest['externalAgent'];
    externalProjectGrantId?: string;
    /** G1: multi-agent selection — one delegation child per agent. */
    agents?: SessionSubmitInputRequest['agents'];
    knowledgeBaseIds?: string[];
    runtimeMode?: { id: string; revision: string };
  } = {}
): Promise<SessionHandoffResult> {
  if (!text.trim()) return { ok: false, error: '请输入内容后再发送。' };
  try {
    const attachmentVersionIds: string[] = [...new Set(options.attachmentVersionIds ?? [])];
    for (const file of options.files ?? []) {
      const stored = uploads.get(file);
      let id = stored && stored.userId === options.userId ? stored.id : undefined;
      if (!id) {
        let attachment = await uploadAgentAttachment(file);
        for (let attempt = 0; attachment.status === 'pending' && attempt < 12; attempt++) {
          await new Promise((resolve) => window.setTimeout(resolve, 1500));
          attachment = await getAgentAttachment(attachment.id);
        }
        if (attachment.status !== 'ready')
          throw new Error(`${file.name} 尚未解析完成，请稍后再发送。`);
        id = attachment.id;
        uploads.set(file, { userId: options.userId ?? 'guest', id });
      }
      attachmentVersionIds.push(id);
    }
    const result = await sendSessionInput(`${options.userId ?? 'guest'}:new`, {
      text: text.trim(),
      kind: 'advance',
      attachmentVersionIds,
      applications: options.applications ?? [],
      ...(options.modelId ? { modelId: options.modelId } : {}),
      ...(options.agentId ? { agentId: options.agentId } : {}),
      ...(options.externalAgent ? { externalAgent: options.externalAgent } : {}),
      ...(options.externalProjectGrantId
        ? { externalProjectGrantId: options.externalProjectGrantId }
        : {}),
      ...(options.agents?.length ? { agents: options.agents } : {}),
      ...(options.knowledgeBaseIds?.length ? { knowledgeBaseIds: options.knowledgeBaseIds } : {}),
      ...(options.runtimeMode ? { runtimeMode: options.runtimeMode } : {}),
      ...(options.executionOptions ? { executionOptions: options.executionOptions } : {})
    });
    seedSessionPreferences(
      options.userId,
      result.sessionId,
      {
        modelId: options.modelId ?? 'auto',
        applications: options.applications ?? [],
        knowledgeBaseIds: options.knowledgeBaseIds ?? [],
        executionOptions: options.executionOptions ?? {},
        runtimeMode: options.runtimeMode ?? null
      },
      []
    );
    return { ok: true, sessionId: result.sessionId };
  } catch (error) {
    return {
      ok: false,
      ...(error instanceof AcceptedSessionSubmissionError
        ? { recoverySessionId: error.sessionId }
        : {}),
      error: presentSessionSubmissionError(error)
    };
  }
}
