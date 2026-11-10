import { z } from 'zod';

// The enterprise conversation transport accepts plain text. Attachment context
// arrives as standard OpenAI text blocks; reject non-text parts rather than lose them.
export const connectedCodingContent = z
  .union([
    z.string(),
    z
      .array(z.object({ type: z.literal('text'), text: z.string() }))
      .transform((parts) => parts.map((part) => part.text).join('\n'))
  ])
  .nullable()
  .optional();
