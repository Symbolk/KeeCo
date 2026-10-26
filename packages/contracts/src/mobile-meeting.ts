import { z } from 'zod';

// The bridge validates transport shape. The shared meeting service validates
// the command, current owner, recording generation and revision on every call.
export const mobileMeetingPayloads = {
  'meeting.get': z.strictObject({ sessionId: z.string().uuid(), history: z.boolean().optional() }),
  'meeting.command': z.strictObject({
    sessionId: z.string().uuid(),
    command: z.record(z.string(), z.unknown())
  })
};
export type MobileMeetingOperation = keyof typeof mobileMeetingPayloads;
