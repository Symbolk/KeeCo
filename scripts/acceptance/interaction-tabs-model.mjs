import { createServer } from 'node:http';
/** Deterministic planning only; all tools execute against real providers. */
export function tabsModel(siteUrl, key) {
  return createServer((req, res) => {
    void (async () => {
      if (req.headers.authorization !== 'Bearer ' + key) {
        res.writeHead(401);
        res.end();
        return;
      }
      if (req.method === 'GET') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ data: [{ id: 'tabs-fixture', object: 'model' }] }));
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks));
      const names = new Map(
        body.messages.flatMap((m) => (m.tool_calls ?? []).map((c) => [c.id, c.function.name]))
      );
      const results = body.messages.filter(
        (m) =>
          m.role === 'tool' &&
          !['agent_capabilities', 'agent_finish'].includes(names.get(m.tool_call_id))
      );
      const native = JSON.stringify(body.messages).includes('desktop-tabs');
      const kind = native ? 'computer' : 'browser';
      const operation =
        results.length === 0
          ? kind + '.open'
          : results.length === 1
            ? kind + '.observe'
            : 'agent.finish';
      const name = operation.replaceAll('.', '_');
      const present = body.tools?.some((t) => t.function.name === name);
      const args = !present
        ? { names: [kind + '.open', kind + '.observe', 'agent.finish'] }
        : operation.endsWith('.open')
          ? native
            ? { appRef: 'com.apple.calculator' }
            : { url: siteUrl + '/agent' }
          : operation.endsWith('.observe')
            ? { modes: native ? ['ax', 'image'] : ['dom', 'image'] }
            : { status: 'completed', summary: '已通过真实工具打开标签资源。' };
      const message = {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'call-' + results.length + '-' + (present ? 'tool' : 'caps'),
            type: 'function',
            function: {
              name: present ? name : 'agent_capabilities',
              arguments: JSON.stringify(args)
            }
          }
        ]
      };
      const usage = { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 };
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const [delta, finish_reason] of [
          [message, null],
          [{}, 'tool_calls']
        ])
          res.write(
            'data: ' +
              JSON.stringify({
                id: 'tabs',
                object: 'chat.completion.chunk',
                model: 'tabs-fixture',
                choices: [{ index: 0, delta, finish_reason }],
                usage
              }) +
              '\n\n'
          );
        res.end('data: [DONE]\n\n');
      } else {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            id: 'tabs',
            model: 'tabs-fixture',
            choices: [{ index: 0, message, finish_reason: 'tool_calls' }],
            usage
          })
        );
      }
    })().catch((e) => {
      res.writeHead(502);
      res.end(JSON.stringify({ error: { message: e.message } }));
    });
  });
}
