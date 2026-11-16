// Observe every inference at the provider boundary, including ad hoc compaction.
// Forward the original response bytes. Retain usage and sizes only.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';

export async function observeLocalInference(upstream) {
  const key = randomBytes(32).toString('hex');
  const calls = [];
  const server = createServer(async (req, res) => {
    if (
      req.headers.authorization !== 'Bearer ' + key ||
      !['/v1/models', '/v1/chat/completions'].includes(req.url)
    ) {
      res.writeHead(403).end();
      return;
    }
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    const record = { usage: null, status: 'pending', reasoningCharacters: 0, answerCharacters: 0 };
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = Buffer.concat(chunks);
      if (req.url.endsWith('/chat/completions')) {
        const body = JSON.parse(payload);
        const system =
          body.messages?.filter(
            (m) => ['system', 'developer'].includes(m.role) && typeof m.content === 'string'
          ) ?? [];
        record.purpose = system.some((m) => m.content.includes('你是会话历史压缩器'))
          ? 'session-summary'
          : system.some((m) => m.content.includes('你是运行记录压缩器'))
            ? 'run-summary'
            : 'model';
        record.schemaBytes = Buffer.byteLength(JSON.stringify(body.tools ?? []));
        record.toolMessages = (body.messages ?? [])
          .filter((m) => m.role === 'tool')
          .map((m) => ({
            callId: m.tool_call_id,
            characters:
              typeof m.content === 'string'
                ? m.content.length
                : JSON.stringify(m.content ?? []).length
          }));
        calls.push(record);
      }
      const path = req.url.slice('/v1/'.length);
      const response = await fetch(upstream.baseUrl.replace(/\/$/, '') + '/' + path, {
        method: req.method,
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + upstream.apiKey },
        ...(payload.length ? { body: payload } : {}),
        signal: abort.signal
      });
      record.status = response.status;
      const type = response.headers.get('content-type') ?? 'application/json';
      res.writeHead(response.status, { 'content-type': type });
      const stream = type.includes('event-stream');
      const decoder = new TextDecoder();
      let pending = '';
      const accept = (text) => {
        try {
          const item = JSON.parse(text);
          for (const choice of item.choices ?? []) {
            const message = choice.delta ?? choice.message;
            if (typeof message?.reasoning_content === 'string')
              record.reasoningCharacters += message.reasoning_content.length;
            if (typeof message?.content === 'string')
              record.answerCharacters += message.content.length;
          }
          const u = item.usage;
          if (u && Number.isSafeInteger(u.total_tokens))
            record.usage = {
              input: u.prompt_tokens,
              output: u.completion_tokens,
              total: u.total_tokens,
              cached: u.prompt_tokens_details?.cached_tokens ?? null,
              reasoning: u.completion_tokens_details?.reasoning_tokens ?? null
            };
        } catch {
          // SSE control frames and [DONE] do not contain a usage record.
        }
      };
      for await (const bytes of response.body) {
        pending += decoder.decode(bytes, { stream: true });
        if (stream) {
          const lines = pending.split('\n');
          pending = lines.pop();
          for (const line of lines) if (line.startsWith('data:')) accept(line.slice(5));
        }
        res.write(bytes);
      }
      pending += decoder.decode();
      if (pending) accept(stream ? pending.replace(/^data:\s*/, '') : pending);
      res.end();
    } catch {
      record.status = abort.signal.aborted ? 'canceled' : 'transport_error';
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
    apiKey: key,
    calls,
    async close() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  };
}
