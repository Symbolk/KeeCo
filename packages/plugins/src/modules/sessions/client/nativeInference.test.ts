import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@keeco/shared/api/errors';
import type { ChatCompletionRequest, ModelProtocol } from '@keeco/shared/api/types';
import {
  buildNativeInferenceRequest,
  invokeNativeInference,
  parseNativeInferenceResponse
} from './nativeInference';

const request: ChatCompletionRequest = {
  model: 'native-model',
  messages: [
    { role: 'system', content: 'Follow policy.' },
    { role: 'user', content: 'Hello' },
    { role: 'assistant', content: 'Hi' },
    { role: 'user', content: 'Use a tool' }
  ],
  stream: true,
  temperature: 0.4,
  top_p: 0.8,
  max_tokens: 321,
  reasoning_effort: 'high',
  thinking: { type: 'enabled', budget_tokens: 128 },
  tools: [
    {
      type: 'function',
      function: {
        name: 'lookup',
        description: 'Look up a record',
        parameters: { type: 'object', properties: { id: { type: 'string' } } }
      }
    }
  ]
};

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
        controller.close();
      }
    }),
    {
      headers: {
        'content-type': 'text/event-stream',
        'x-request-id': 'request-123'
      }
    }
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('buildNativeInferenceRequest', () => {
  it.each([
    ['openai.chat', '/api/self/v1/gateway/chat/completions'],
    ['openai.responses', '/api/self/v1/gateway/responses'],
    ['anthropic.messages', '/api/self/v1/gateway/anthropic/messages'],
    ['gemini.generate_content', '/api/self/v1/gateway/models/native-model:streamGenerateContent']
  ] satisfies Array<[ModelProtocol, string]>)('uses the one endpoint for %s', (protocol, path) => {
    expect(buildNativeInferenceRequest(protocol, request).path).toBe(path);
  });

  it('maps the canonical Agent request to OpenAI Responses without changing protocol', () => {
    expect(buildNativeInferenceRequest('openai.responses', request)).toEqual({
      path: '/api/self/v1/gateway/responses',
      body: {
        model: 'native-model',
        instructions: 'Follow policy.',
        input: [
          { type: 'message', role: 'user', content: 'Hello' },
          { type: 'message', role: 'assistant', content: 'Hi' },
          { type: 'message', role: 'user', content: 'Use a tool' }
        ],
        stream: true,
        temperature: 0.4,
        top_p: 0.8,
        max_output_tokens: 321,
        reasoning: { effort: 'high' },
        tools: [
          {
            type: 'function',
            name: 'lookup',
            description: 'Look up a record',
            parameters: { type: 'object', properties: { id: { type: 'string' } } }
          }
        ]
      }
    });
  });

  it('maps the canonical Agent request to Anthropic Messages', () => {
    expect(buildNativeInferenceRequest('anthropic.messages', request)).toEqual({
      path: '/api/self/v1/gateway/anthropic/messages',
      body: {
        model: 'native-model',
        system: 'Follow policy.',
        messages: [
          { role: 'user', content: 'Hello' },
          { role: 'assistant', content: 'Hi' },
          { role: 'user', content: 'Use a tool' }
        ],
        stream: true,
        temperature: 0.4,
        top_p: 0.8,
        max_tokens: 321,
        thinking: { type: 'enabled', budget_tokens: 128 },
        tools: [
          {
            name: 'lookup',
            description: 'Look up a record',
            input_schema: { type: 'object', properties: { id: { type: 'string' } } }
          }
        ]
      }
    });
  });

  it('does not send the Agent-only thinking level as an Anthropic thinking field', () => {
    const native = buildNativeInferenceRequest('anthropic.messages', {
      ...request,
      thinking: { type: 'enabled', level: 'high' },
      reasoning_effort: 'high'
    });

    expect(native.body).toMatchObject({
      output_config: { effort: 'high' }
    });
    expect(native.body).not.toHaveProperty('thinking');
  });

  it('maps the canonical Agent request to Gemini GenerateContent', () => {
    expect(buildNativeInferenceRequest('gemini.generate_content', request)).toEqual({
      path: '/api/self/v1/gateway/models/native-model:streamGenerateContent',
      body: {
        systemInstruction: { parts: [{ text: 'Follow policy.' }] },
        contents: [
          { role: 'user', parts: [{ text: 'Hello' }] },
          { role: 'model', parts: [{ text: 'Hi' }] },
          { role: 'user', parts: [{ text: 'Use a tool' }] }
        ],
        generationConfig: {
          temperature: 0.4,
          topP: 0.8,
          maxOutputTokens: 321,
          thinkingConfig: { thinkingBudget: 128 }
        },
        tools: [
          {
            functionDeclarations: [
              {
                name: 'lookup',
                description: 'Look up a record',
                parameters: { type: 'object', properties: { id: { type: 'string' } } }
              }
            ]
          }
        ]
      }
    });
  });

  it.each([
    [
      'openai.chat',
      { type: 'function', function: { name: 'lookup' } },
      { type: 'function', function: { name: 'lookup' } }
    ],
    [
      'openai.responses',
      { type: 'function', function: { name: 'lookup' } },
      { type: 'function', name: 'lookup' }
    ],
    [
      'anthropic.messages',
      { type: 'function', function: { name: 'lookup' } },
      { type: 'tool', name: 'lookup' }
    ]
  ] satisfies Array<[ModelProtocol, unknown, unknown]>)(
    'maps a named canonical tool choice to the native %s shape',
    (protocol, toolChoice, expected) => {
      const native = buildNativeInferenceRequest(protocol, {
        ...request,
        stream: false,
        tool_choice: toolChoice
      });

      expect(native.body).toMatchObject({ tool_choice: expected });
    }
  );

  it.each([
    ['auto', { type: 'auto' }],
    ['required', { type: 'any' }],
    ['none', { type: 'none' }]
  ])('maps canonical tool choice %s to Anthropic Messages', (toolChoice, expected) => {
    const native = buildNativeInferenceRequest('anthropic.messages', {
      ...request,
      stream: false,
      tool_choice: toolChoice
    });

    expect(native.body).toMatchObject({ tool_choice: expected });
  });

  it.each([
    ['auto', { mode: 'AUTO' }],
    ['required', { mode: 'ANY' }],
    ['none', { mode: 'NONE' }],
    [
      { type: 'function', function: { name: 'lookup' } },
      { mode: 'ANY', allowedFunctionNames: ['lookup'] }
    ]
  ])('maps canonical tool choice %j to Gemini toolConfig', (toolChoice, expected) => {
    const native = buildNativeInferenceRequest('gemini.generate_content', {
      ...request,
      stream: false,
      tool_choice: toolChoice
    });

    expect(native.body).toMatchObject({
      toolConfig: { functionCallingConfig: expected }
    });
  });

  it('keeps a complete tool turn in every non-Chat native request', () => {
    const toolTurn: ChatCompletionRequest = {
      ...request,
      stream: false,
      messages: [
        { role: 'system', content: 'Follow policy.' },
        { role: 'user', content: 'Look up record 42.' },
        {
          role: 'assistant',
          content: 'Checking.',
          tool_calls: [
            {
              id: 'call-42',
              type: 'function',
              function: { name: 'lookup', arguments: '{"id":"42"}' }
            }
          ]
        },
        { role: 'tool', tool_call_id: 'call-42', content: '{"name":"record 42"}' },
        { role: 'assistant', content: 'Found it.' }
      ]
    };

    const responses = buildNativeInferenceRequest('openai.responses', toolTurn);
    expect(responses.body).toMatchObject({
      input: expect.arrayContaining([
        {
          type: 'function_call',
          call_id: 'call-42',
          name: 'lookup',
          arguments: '{"id":"42"}'
        },
        {
          type: 'function_call_output',
          call_id: 'call-42',
          output: '{"name":"record 42"}'
        }
      ])
    });

    const anthropic = buildNativeInferenceRequest('anthropic.messages', toolTurn);
    expect(anthropic.body).toMatchObject({
      messages: expect.arrayContaining([
        {
          role: 'assistant',
          content: expect.arrayContaining([
            {
              type: 'tool_use',
              id: 'call-42',
              name: 'lookup',
              input: { id: '42' }
            }
          ])
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'call-42',
              content: '{"name":"record 42"}'
            }
          ]
        }
      ])
    });

    const gemini = buildNativeInferenceRequest('gemini.generate_content', toolTurn);
    expect(gemini.body).toMatchObject({
      contents: expect.arrayContaining([
        {
          role: 'model',
          parts: expect.arrayContaining([{ functionCall: { name: 'lookup', args: { id: '42' } } }])
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: 'lookup',
                response: { name: 'record 42' }
              }
            }
          ]
        }
      ])
    });
  });
});

describe('parseNativeInferenceResponse', () => {
  it.each([
    [
      'openai.responses',
      [
        'event: response.created\ndata: {"type":"response.created","response":{"id":"resp-1","model":"native-model"}}\n\n',
        'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"partial"}\n\n'
      ]
    ],
    [
      'anthropic.messages',
      [
        'event: message_start\ndata: {"type":"message_start","message":{"id":"msg-1","model":"native-model"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"partial"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n'
      ]
    ],
    [
      'gemini.generate_content',
      [
        'data: {"responseId":"gem-1","candidates":[{"content":{"parts":[{"text":"partial"}]},"index":0}]}\n\n'
      ]
    ]
  ] satisfies Array<[ModelProtocol, string[]]>)(
    'rejects an incomplete %s stream',
    async (protocol, chunks) => {
      await expect(
        parseNativeInferenceResponse(protocol, sseResponse(chunks), request)
      ).rejects.toMatchObject({
        status: 502,
        gatewayCode: 'E200006',
        requestId: 'request-123',
        body: {
          code: 'incomplete_gateway_stream',
          protocol,
          request_id: 'request-123'
        }
      });
    }
  );

  it.each([
    [
      'openai.responses',
      'event: error\ndata: {"type":"error","error":{"code":"upstream_busy","message":"capacity unavailable"}}\n\n',
      { type: 'error', error: { code: 'upstream_busy', message: 'capacity unavailable' } }
    ],
    [
      'anthropic.messages',
      'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"capacity unavailable"}}\n\n',
      {
        type: 'error',
        error: { type: 'overloaded_error', message: 'capacity unavailable' }
      }
    ],
    [
      'gemini.generate_content',
      'data: {"error":{"code":503,"status":"UNAVAILABLE","message":"capacity unavailable"}}\n\n',
      { error: { code: 503, status: 'UNAVAILABLE', message: 'capacity unavailable' } }
    ]
  ] satisfies Array<[ModelProtocol, string, Record<string, unknown>]>)(
    'preserves an in-band %s upstream error',
    async (protocol, event, body) => {
      await expect(
        parseNativeInferenceResponse(protocol, sseResponse([event]), request)
      ).rejects.toMatchObject({
        status: 502,
        originalMessage: 'capacity unavailable',
        body,
        gatewayCode: 'E200006',
        requestId: 'request-123'
      });
    }
  );

  it('parses an OpenAI Responses stream into the Agent response', async () => {
    const onContent = vi.fn();
    const onReasoning = vi.fn();
    const onToolCall = vi.fn();
    const response = sseResponse([
      'event: response.created\ndata: {"type":"response.created","response":{"id":"resp-1","model":"native-model"}}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hel',
      'lo"}\n\nevent: response.reasoning_summary_text.delta\ndata: {"type":"response.reasoning_summary_text.delta","delta":"Think"}\n\n',
      'event: response.output_item.added\ndata: {"type":"response.output_item.added","output_index":1,"item":{"type":"function_call","id":"item-1","call_id":"call-1","name":"lookup","arguments":""}}\n\n',
      'event: response.function_call_arguments.delta\ndata: {"type":"response.function_call_arguments.delta","output_index":1,"item_id":"item-1","delta":"{\\"id\\":\\"42\\"}"}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp-1","model":"native-model","status":"completed","usage":{"input_tokens":7,"output_tokens":4,"total_tokens":11}}}\n\n'
    ]);

    const result = await parseNativeInferenceResponse('openai.responses', response, request, {
      onContent,
      onReasoning,
      onToolCall
    });

    expect(result).toMatchObject({
      id: 'resp-1',
      request_id: 'request-123',
      model: 'native-model',
      choices: [
        {
          message: {
            content: 'Hello',
            reasoning_content: 'Think',
            tool_calls: [
              {
                id: 'call-1',
                function: { name: 'lookup', arguments: '{"id":"42"}' }
              }
            ]
          },
          finish_reason: 'stop'
        }
      ],
      usage: { prompt_tokens: 7, completion_tokens: 4, total_tokens: 11 }
    });
    expect(onContent).toHaveBeenCalledWith('Hello');
    expect(onReasoning).toHaveBeenCalledWith('Think');
    expect(onToolCall).toHaveBeenLastCalledWith({
      id: 'call-1',
      index: 1,
      type: 'function',
      name: 'lookup',
      arguments: '{"id":"42"}'
    });
  });

  it('parses an Anthropic Messages stream into the Agent response', async () => {
    const response = sseResponse([
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg-1","model":"native-model","usage":{"input_tokens":9}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Check"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Done"}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"tool-1","name":"lookup","input":{}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"id\\":\\"42\\"}"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":6}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n'
    ]);

    await expect(
      parseNativeInferenceResponse('anthropic.messages', response, request)
    ).resolves.toMatchObject({
      id: 'msg-1',
      request_id: 'request-123',
      choices: [
        {
          message: {
            content: 'Done',
            reasoning_content: 'Check',
            tool_calls: [
              {
                id: 'tool-1',
                function: { name: 'lookup', arguments: '{"id":"42"}' }
              }
            ]
          },
          finish_reason: 'tool_use'
        }
      ],
      usage: { prompt_tokens: 9, completion_tokens: 6, total_tokens: 15 }
    });
  });

  it('parses a Gemini stream into the Agent response', async () => {
    const response = sseResponse([
      'data: {"responseId":"gem-1","modelVersion":"gemini-native","candidates":[{"content":{"parts":[{"text":"Plan","thought":true}]},"index":0}]}\n\n',
      'data: {"responseId":"gem-1","modelVersion":"gemini-native","candidates":[{"content":{"parts":[{"text":"Ready"},{"functionCall":{"name":"lookup","args":{"id":"42"}}}]},"finishReason":"STOP","index":0}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":3,"totalTokenCount":8}}\n\n'
    ]);

    await expect(
      parseNativeInferenceResponse('gemini.generate_content', response, request)
    ).resolves.toMatchObject({
      id: 'gem-1',
      request_id: 'request-123',
      model: 'gemini-native',
      choices: [
        {
          message: {
            content: 'Ready',
            reasoning_content: 'Plan',
            tool_calls: [
              {
                function: { name: 'lookup', arguments: '{"id":"42"}' }
              }
            ]
          },
          finish_reason: 'STOP'
        }
      ],
      usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
    });
  });
});

describe('invokeNativeInference', () => {
  it('rejects a missing native protocol before issuing a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(invokeNativeInference(undefined, request)).rejects.toMatchObject({
      status: 409,
      body: { code: 'model_native_protocol_missing', model: 'native-model' }
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not retry, downgrade, or switch protocol after a native upstream error', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'native upstream failed' } }), {
        status: 502,
        headers: {
          'content-type': 'application/json',
          'x-request-id': 'failed-request',
          'x-tl-error-code': 'E200006'
        }
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const error = await invokeNativeInference('anthropic.messages', {
      ...request,
      stream: false
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 502,
      originalMessage: 'native upstream failed',
      body: { error: { message: 'native upstream failed' } },
      gatewayCode: 'E200006',
      requestId: 'failed-request'
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestURL = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://localhost');
    expect(requestURL.pathname).toBe('/api/self/v1/gateway/anthropic/messages');
  });
});
