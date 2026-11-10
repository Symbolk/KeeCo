import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { compileGenerationParameters, createProviderModelClient } from '@keeco/agent-runtime';
import type { ModelParameters } from '@keeco/contracts/graph-definition';

const params = { temperatureMilli: 250, topPMilli: 800, maxOutputTokens: 123 };
const cases: { protocol: string; parameters: ModelParameters; expected: object; reply: object }[] =
  [
    {
      protocol: 'openai.chat',
      parameters: {
        ...params,
        frequencyPenaltyMilli: 0,
        presencePenaltyMilli: -250,
        responseFormat: 'json_object'
      },
      expected: {
        max_tokens: 256_000,
        temperature: 0.25,
        top_p: 0.8,
        frequency_penalty: 0,
        presence_penalty: -0.25,
        response_format: { type: 'json_object' }
      },
      reply: { choices: [{ message: { role: 'assistant', content: '{}' }, finish_reason: 'stop' }] }
    },
    {
      protocol: 'openai.responses',
      parameters: { ...params, responseFormat: 'json_object' },
      expected: {
        max_output_tokens: 256_000,
        temperature: 0.25,
        top_p: 0.8,
        text: { format: { type: 'json_object' } }
      },
      reply: {
        status: 'completed',
        output: [
          { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{}' }] }
        ]
      }
    },
    {
      protocol: 'anthropic.messages',
      parameters: { ...params, topK: 20, responseFormat: 'text' },
      expected: { temperature: 0.25, top_p: 0.8, max_tokens: 200_000, top_k: 20 },
      reply: { content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn' }
    },
    {
      protocol: 'gemini.generate_content',
      parameters: {
        ...params,
        topK: 20,
        frequencyPenaltyMilli: 0,
        presencePenaltyMilli: -250,
        responseFormat: 'json_object'
      },
      expected: {
        generationConfig: {
          maxOutputTokens: 256_000,
          temperature: 0.25,
          topP: 0.8,
          topK: 20,
          frequencyPenalty: 0,
          presencePenalty: -0.25,
          responseMimeType: 'application/json'
        }
      },
      reply: { candidates: [{ content: { parts: [{ text: '{}' }] }, finishReason: 'STOP' }] }
    }
  ];

describe('sealed graph generation parameters', () => {
  it.each(cases)(
    'sends $protocol fields through the production HTTP adapter',
    async ({ protocol, parameters, expected, reply }) => {
      const requests: unknown[] = [];
      const server = createServer(async (request, response) => {
        if (request.method === 'GET') {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ max_tokens: 200_000 }));
          return;
        }
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(reply));
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      try {
        const adapter = createProviderModelClient({
          protocol,
          generationParameters: parameters,
          baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          model: 'fixture',
          apiKey: 'fixture'
        });
        await adapter.generate({
          transcript: [{ role: 'user', content: 'Return JSON' }],
          tools: [],
          instructions: []
        });
        expect(requests).toHaveLength(1);
        expect(requests[0]).toMatchObject(expected);
        if (protocol !== 'anthropic.messages' && protocol !== 'openai.chat')
          expect(requests[0]).not.toHaveProperty('max_tokens');
        if (protocol !== 'openai.responses')
          expect(requests[0]).not.toHaveProperty('max_output_tokens');
        expect(requests[0]).not.toHaveProperty('max_completion_tokens');
        if (protocol !== 'gemini.generate_content')
          expect(requests[0]).not.toHaveProperty('generationConfig.maxOutputTokens');
      } finally {
        server.closeAllConnections();
        await new Promise<void>((done) => server.close(() => done()));
      }
    }
  );

  it.each([
    ['openai.chat', { topK: 20 }],
    ['openai.responses', { frequencyPenaltyMilli: 0 }],
    ['anthropic.messages', { responseFormat: 'json_object' }],
    ['anthropic.messages', { temperatureMilli: 1001 }],
    ['openai.chat', { temperatureMilli: 2001 }],
    ['openai.chat', { temperatureMilli: 1.5 }],
    ['openai.chat', { maxOutputTokens: 0 }],
    ['openai.chat', { arbitraryProviderField: true }]
  ])('rejects unsupported or invalid parameters for %s: %j', (protocol, parameters) => {
    expect(() => compileGenerationParameters(String(protocol), parameters, {})).toThrow();
  });

  it('preserves existing body data without mutating it and keeps zero sampling values', () => {
    const original = {
      generationConfig: { maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: 'high' } },
      contents: []
    };
    const copy = structuredClone(original);
    expect(
      compileGenerationParameters(
        'gemini.generate_content',
        { temperatureMilli: 0, topPMilli: 0, topK: 0 },
        original
      )
    ).toEqual({
      ...original,
      generationConfig: { ...original.generationConfig, temperature: 0, topP: 0 }
    });
    expect(original).toEqual(copy);
    expect(compileGenerationParameters('ark.chat', { temperatureMilli: 500 }, {})).toEqual({
      temperature: 0.5
    });
  });
});
