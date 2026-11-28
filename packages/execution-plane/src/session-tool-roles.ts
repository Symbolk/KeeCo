import { sessionAttachmentReader, sessionHumanInputTool } from '@keeco/plugins/sessions';
import type { SessionToolRole } from '@keeco/contracts';

/** Legacy receipts lack a role pin. Resolve built-in evidence by the owner's declaration. */
const roles = new Map<string, SessionToolRole>(
  [sessionHumanInputTool, sessionAttachmentReader].map((tool) => [tool.id, tool.sessionRole])
);
export const shippedSessionToolRole = (tool: string) => roles.get(tool);
