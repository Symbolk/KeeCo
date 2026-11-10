import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { documentModelOutputWriter } from '../packages/execution-plane/src/model-media.js';

it('permits text on workers without byte storage while refusing unpersistable inline media', async () => {
  const write = documentModelOutputWriter();
  const principal = { tenantId: newEntityId(), userId: newEntityId() };
  const text = { content: 'a complete answer', toolCalls: [] };
  expect(await write(principal, text)).toBe(text);
  expect(
    await write(principal, { ...text, contentParts: [{ type: 'text', text: 'a complete answer' }] })
  ).toMatchObject(text);
  await expect(
    write(principal, {
      content: null,
      toolCalls: [],
      contentParts: [
        {
          type: 'image',
          source: { kind: 'inline', data: 'aGVsbG8=', mediaType: 'image/png' }
        }
      ]
    })
  ).rejects.toThrow('model_attachment_writer_unavailable');
});
