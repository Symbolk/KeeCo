// Protocol translation only: every answer and tool invocation comes from the
// authorized real gateway. No scripted model responses or synthetic tool results.
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { newEntityId } from '@keeco/ids';

export async function openResponsesTranslation(provider) {
  const key = randomBytes(32).toString('base64url');
  const active = new Set();
  const pending = new Set();
  const text = (content) =>
    typeof content === 'string' ? content : (content ?? []).map((p) => p.text ?? '').join('\n');
  const server = createServer((req, res) => {
    const controller = new AbortController();
    active.add(controller);
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    const work = (async () => {
      try {
        const token = Buffer.from(String(req.headers.authorization ?? ''));
        const expected = Buffer.from(`Bearer ${key}`);
        if (
          req.headers.origin ||
          token.length !== expected.length ||
          !timingSafeEqual(token, expected)
        ) {
          res.writeHead(401).end();
          return;
        }
        if (req.method !== 'POST' || req.url?.split('?')[0] !== '/v1/responses') {
          res.writeHead(404).end();
          return;
        }
        let size = 0;
        const chunks = [];
        for await (const part of req) {
          size += part.length;
          if (size > 4 * 1024 * 1024) throw new Error('translation_request_limit');
          chunks.push(part);
        }
        const input = JSON.parse(Buffer.concat(chunks).toString());
        const tools = [];
        const names = new Map();
        const add = (tool, namespace) => {
          if (tool.type === 'namespace') {
            for (const child of tool.tools ?? []) add(child, tool.name);
            return;
          }
          if (!['function', 'custom'].includes(tool.type))
            throw new Error(`unsupported_tool_type_${tool.type}`);
          const name = namespace ? `${namespace}__${tool.name}` : tool.name;
          names.set(name, { ...tool, namespace });
          tools.push({
            type: 'function',
            function: {
              name,
              description: tool.description,
              parameters:
                tool.type === 'custom'
                  ? {
                      type: 'object',
                      properties: { input: { type: 'string' } },
                      required: ['input'],
                      additionalProperties: false
                    }
                  : tool.parameters
            }
          });
        };
        for (const tool of input.tools ?? []) add(tool);
        const messages = input.instructions
          ? [{ role: 'system', content: input.instructions }]
          : [];
        for (const item of typeof input.input === 'string'
          ? [{ role: 'user', content: input.input }]
          : (input.input ?? [])) {
          if (item.type === 'reasoning') continue;
          if (item.type === 'function_call' || item.type === 'custom_tool_call') {
            const name = item.namespace ? `${item.namespace}__${item.name}` : item.name;
            messages.push({
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: item.call_id,
                  type: 'function',
                  function: {
                    name,
                    arguments:
                      item.type === 'custom_tool_call'
                        ? JSON.stringify({ input: item.input })
                        : item.arguments
                  }
                }
              ]
            });
          } else if (
            item.type === 'function_call_output' ||
            item.type === 'custom_tool_call_output'
          ) {
            messages.push({ role: 'tool', tool_call_id: item.call_id, content: text(item.output) });
          } else if (item.role) messages.push({ role: item.role, content: text(item.content) });
          else throw new Error(`unsupported_input_type_${item.type}`);
        }
        const response = await fetch(provider.baseUrl + '/chat/completions', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${provider.apiKey}`,
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            model: provider.model.modelId,
            messages,
            tools,
            stream: false,
            max_tokens: 4096
          }),
          signal: controller.signal
        });
        if (!response.ok) throw new Error(`real_gateway_http_${response.status}`);
        const result = await response.json();
        const message = result.choices?.[0]?.message;
        if (!message) throw new Error('real_gateway_empty_response');
        const output = [];
        if (message.content)
          output.push({
            id: newEntityId(),
            type: 'message',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: message.content, annotations: [] }]
          });
        for (const call of message.tool_calls ?? []) {
          const tool = names.get(call.function.name);
          if (!tool) throw new Error('real_model_unknown_tool');
          output.push({
            id: newEntityId(),
            type: tool.type === 'custom' ? 'custom_tool_call' : 'function_call',
            call_id: call.id,
            name: tool.name,
            ...(tool.namespace ? { namespace: tool.namespace } : {}),
            status: 'completed',
            ...(tool.type === 'custom'
              ? { input: JSON.parse(call.function.arguments).input }
              : { arguments: call.function.arguments })
          });
        }
        const value = {
          id: newEntityId(),
          object: 'response',
          model: input.model,
          status: 'completed',
          output,
          usage: {
            input_tokens: result.usage?.prompt_tokens ?? 0,
            output_tokens: result.usage?.completion_tokens ?? 0,
            total_tokens: result.usage?.total_tokens ?? 0
          }
        };
        if (!input.stream) {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(value));
          return;
        }
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        let sequence = 0;
        const event = (type, data) =>
          res.write(
            `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence++, ...data })}\n\n`
          );
        event('response.created', { response: { ...value, status: 'in_progress', output: [] } });
        for (const [index, item] of output.entries()) {
          event('response.output_item.added', {
            output_index: index,
            item: {
              ...item,
              status: 'in_progress',
              ...(item.type === 'message'
                ? { content: [] }
                : item.type === 'custom_tool_call'
                  ? { input: '' }
                  : { arguments: '' })
            }
          });
          if (item.type === 'message') {
            event('response.content_part.added', {
              output_index: index,
              item_id: item.id,
              content_index: 0,
              part: { type: 'output_text', text: '', annotations: [] }
            });
            event('response.output_text.delta', {
              output_index: index,
              item_id: item.id,
              content_index: 0,
              delta: message.content
            });
            event('response.output_text.done', {
              output_index: index,
              item_id: item.id,
              content_index: 0,
              text: message.content
            });
            event('response.content_part.done', {
              output_index: index,
              item_id: item.id,
              content_index: 0,
              part: item.content[0]
            });
          } else {
            const name =
              item.type === 'custom_tool_call'
                ? 'custom_tool_call_input'
                : 'function_call_arguments';
            event(`response.${name}.delta`, {
              output_index: index,
              item_id: item.id,
              delta: item.input ?? item.arguments
            });
            event(`response.${name}.done`, {
              output_index: index,
              item_id: item.id,
              input: item.input,
              arguments: item.arguments
            });
          }
          event('response.output_item.done', { output_index: index, item });
        }
        event('response.completed', { response: value });
        res.end();
      } catch (error) {
        if (!res.headersSent)
          res
            .writeHead(502, { 'content-type': 'application/json' })
            .end(JSON.stringify({ error: { message: String(error) } }));
        else res.destroy();
      } finally {
        active.delete(controller);
      }
    })();
    pending.add(work);
    void work.finally(() => pending.delete(work));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    apiKey: key,
    async close() {
      for (const c of active) c.abort();
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
      await Promise.allSettled(pending);
    }
  };
}
