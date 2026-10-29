import { z } from 'zod';
import { meetingCatalogQuerySchema, meetingReadCursorSchema } from './meeting.js';

// The bridge validates transport shape. The shared meeting service validates
// the command, current owner, recording generation and revision on every call.
export const mobileMeetingPayloads = {
  'meeting.list': meetingCatalogQuerySchema,
  'meeting.get': z.strictObject({
    sessionId: z.string().uuid(),
    history: z.boolean().optional(),
    ...meetingReadCursorSchema.shape
  }),
  'meeting.command': z.strictObject({
    sessionId: z.string().uuid(),
    ...meetingReadCursorSchema.shape,
    command: z.record(z.string(), z.unknown())
  })
};
export type MobileMeetingOperation = keyof typeof mobileMeetingPayloads;
