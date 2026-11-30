// Observe every inference at the provider boundary, including ad hoc compaction.
// Forward the original response bytes. Retain usage and sizes only.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';

export function summarizeInference(calls) {
  const main = calls.filter((call) =>
    call.schemas?.some((tool) => ['tools.load', 'tools_load'].includes(tool.name))
  );
  const seen = new Set(main[0]?.schemas.map((tool) => tool.name) ?? []);
  let newSchemaBytes = 0;
  let toolTableChanges = 0;
  for (let index = 1; index < main.length; index++) {
    if (JSON.stringify(main[index].schemas) !== JSON.stringify(main[index - 1].schemas))
      toolTableChanges++;
    for (const tool of main[index].schemas) {
      if (seen.has(tool.name)) continue;
      seen.add(tool.name);
      newSchemaBytes += tool.bytes;
    }
  }
  const usage = calls.map((call) => call.usage).filter(Boolean);
  const inputTokens = usage.reduce(
    (sum, row) => sum + row.input + (row.cacheRead ?? 0) + (row.cacheWrite ?? 0),
    0
  );
  const cacheReadTokens = usage.reduce((sum, row) => sum + (row.cacheRead ?? row.cached ?? 0), 0);
  const cacheReported =
    usage.length > 0 &&
    usage.length === calls.length &&
    usage.every((row) => row.cacheRead != null || row.cached != null);
  // Parallel requests overlap. Summed request durations are not wall time.
  const timed = calls.filter((call) => call.startedAt != null && call.endedAt != null);
  let modelWallMs = 0;
  let end = -Infinity;
  for (const call of [...timed].sort((a, b) => a.startedAt - b.startedAt)) {
    modelWallMs += Math.max(0, call.endedAt - Math.max(end, call.startedAt));
    end = Math.max(end, call.endedAt);
  }
  return {
    modelCalls: calls.length,
    usageReports: usage.length,
    inputTokens,
    outputTokens: usage.reduce((sum, row) => sum + row.output, 0),
    cacheReadTokens: cacheReported ? cacheReadTokens : null,
    uncachedInputTokens: cacheReported ? inputTokens - cacheReadTokens : null,
    toolTableChanges,
    newSchemaBytes,
    schemaBytesSent: calls.reduce((sum, call) => sum + call.schemaBytes, 0),
    modelElapsedMs: calls.reduce((sum, call) => sum + (call.elapsedMs ?? 0), 0),
    modelWallMs: timed.length === calls.length ? Math.round(modelWallMs) : null,
    firstRequest: calls[0]?.anatomy ?? null
  };
}

export async function observeLocalInference(upstream, options = {}) {
  const key = randomBytes(32).toString('hex');
  const calls = [];
  const server = createServer(async (req, res) => {
    if (
      (req.headers.authorization !== 'Bearer ' + key && req.headers['x-api-key'] !== key) ||
      req.method !== 'POST' ||
      req.url !==
        (upstream.protocol === 'anthropic.messages' ? '/v1/messages' : '/v1/chat/completions')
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
      const body = JSON.parse(payload);
      if (options.sampleTag) record.sampleTag = options.sampleTag(body);
      {
        const systemMessages = (body.messages ?? []).filter((m) =>
          ['system', 'developer'].includes(m.role)
        );
        const system = JSON.stringify(body.system ?? systemMessages);
        record.purpose = system.includes('你是会话历史压缩器')
          ? 'session-summary'
          : system.includes('你是运行记录压缩器')
            ? 'run-summary'
            : 'model';
        record.schemaBytes = Buffer.byteLength(JSON.stringify(body.tools ?? []));
        record.anatomy = {
          requestBytes: payload.byteLength,
          systemBytes: Buffer.byteLength(system),
          schemaBytes: record.schemaBytes,
          messagesBytes: Buffer.byteLength(
            JSON.stringify((body.messages ?? []).filter((m) => !systemMessages.includes(m)))
          ),
          systemDigest: createHash('sha256').update(system).digest('hex')
        };
        record.schemas = (body.tools ?? []).map((tool) => ({
          name: tool.name ?? tool.function?.name,
          bytes: Buffer.byteLength(JSON.stringify(tool)),
          digest: createHash('sha256').update(JSON.stringify(tool)).digest('hex')
        }));
        record.toolMessages = (body.messages ?? [])
          .filter((m) => m.role === 'tool')
          .map((m) => ({
            callId: m.tool_call_id,
            characters:
              typeof m.content === 'string'
                ? m.content.length
                : JSON.stringify(m.content ?? []).length
          }));
        if (upstream.protocol === 'anthropic.messages')
          record.toolMessages = (body.messages ?? []).flatMap((m) =>
            Array.isArray(m.content)
              ? m.content
                  .filter((b) => b.type === 'tool_result')
                  .map((b) => ({
                    callId: b.tool_use_id,
                    characters: JSON.stringify(b.content ?? '').length
                  }))
              : []
          );
        calls.push(record);
      }
      const started = performance.now();
      record.startedAt = started;
      const response = await upstream.request(body, abort.signal);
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
          if (item.delta?.type === 'text_delta')
            record.answerCharacters += item.delta.text?.length ?? 0;
          if (record.answerCharacters && record.firstTextMs == null) {
            const at = performance.now();
            record.firstTextMs = Math.round(at - started);
            if (options.sampleTag) record.firstTextAt = at;
          }
          if (item.delta?.type === 'thinking_delta')
            record.reasoningCharacters += item.delta.thinking?.length ?? 0;
          if (item.message?.usage || (item.usage && upstream.protocol === 'anthropic.messages')) {
            const usage = item.message?.usage ?? item.usage;
            const input = usage.input_tokens ?? record.usage?.input ?? 0;
            const output = usage.output_tokens ?? record.usage?.output ?? 0;
            const cacheRead = usage.cache_read_input_tokens ?? record.usage?.cacheRead ?? null;
            const cacheWrite =
              usage.cache_creation_input_tokens ?? record.usage?.cacheWrite ?? null;
            record.usage = {
              input,
              output,
              total: input + output + (cacheRead ?? 0) + (cacheWrite ?? 0),
              cacheRead,
              cacheWrite
            };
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
    } finally {
      if (record.startedAt != null) {
        record.endedAt = performance.now();
        record.elapsedMs = Math.round(record.endedAt - record.startedAt);
      }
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
