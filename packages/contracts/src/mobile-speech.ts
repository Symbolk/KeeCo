import { z } from 'zod';
const stream = z.strictObject({ streamId: z.string().uuid() });
export const mobileSpeechPayloads = {
  'speech.models': z.strictObject({}),
  'speech.open': z.strictObject({ modelId: z.string().trim().min(1).max(512).optional() }),
  'speech.send': z.strictObject({
    streamId: z.string().uuid(),
    pcmBase64: z
      .string()
      .max(87384)
      .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/)
  }),
  'speech.poll': stream,
  'speech.finish': stream,
  'speech.close': stream,
  'speech.preference.get': z.strictObject({}),
  'speech.preference.save': z.strictObject({
    mode: z.enum(['browser', 'stream']),
    provider: z.string().max(100).optional(),
    providerConfig: z.record(z.string().max(100), z.string().max(8192)).optional()
  })
};
export type MobileSpeechOperation = keyof typeof mobileSpeechPayloads;
