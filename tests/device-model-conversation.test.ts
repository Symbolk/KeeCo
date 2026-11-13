import { expect, it } from 'vitest';
import {
  deviceModelConversationSchema,
  packetizeDeviceModelConversation,
  DEVICE_MODEL_MESSAGE_CHARACTERS
} from '@keeco/contracts';

const request = (content: string) => ({
  tenantId: 'tenant',
  resourceId: 'model',
  transcript: [{ role: 'user', content }],
  tools: [],
  instructions: []
});

it('carries a recovered Office context larger than one peer message without dropping or upgrading text', () => {
  const text = 'x'.repeat(DEVICE_MODEL_MESSAGE_CHARACTERS - 1) + '😀' + '原始材料'.repeat(8000);
  const input = request(text);
  expect(deviceModelConversationSchema.safeParse(input).success).toBe(false);
  const result = packetizeDeviceModelConversation(input);
  expect(result.transcript).toHaveLength(2);
  expect(result.transcript.map((m) => m.content).join('')).toBe(text);
  expect(result.transcript.every((m) => m.role === 'user' && !m.toolCalls)).toBe(true);
  expect(result.transcript[1]!.content.startsWith('😀')).toBe(true);
  expect(input.transcript).toHaveLength(1);
});

it('packetizes instructions while preserving tool call/result pairing', () => {
  const input = {
    ...request('continue'),
    instructions: ['a'.repeat(130000)],
    transcript: [
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'call', name: 'office.inspect', arguments: '{}' }]
      },
      { role: 'tool', content: 'saved receipt', toolCallId: 'call' }
    ]
  };
  const result = packetizeDeviceModelConversation(input);
  expect(result.instructions.join('')).toBe(input.instructions[0]);
  expect(result.transcript).toEqual(input.transcript);
});

it('retains aggregate limits and refuses to split an oversized tool response or accept extra authority', () => {
  expect(() => packetizeDeviceModelConversation(request('a'.repeat(1_048_576)))).toThrow(
    'too_large'
  );
  expect(() =>
    packetizeDeviceModelConversation({
      ...request(''),
      transcript: [{ role: 'tool', content: 'x'.repeat(256001), toolCallId: 'call' }]
    })
  ).toThrow();
  expect(() =>
    packetizeDeviceModelConversation({ ...request('hi'), ownerId: 'injected' })
  ).toThrow();
});
