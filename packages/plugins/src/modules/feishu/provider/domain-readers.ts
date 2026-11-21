import { z } from 'zod';
import {
  ConnectionInvokeError,
  ConnectorInvokeError,
  EgressError,
  type ConnectorDefinition,
  type ConnectorExec
} from '@keeco/connections';
import { feishuDomainOperations, type FeishuDomainTransport } from './domain-protocol.js';

const maximumResponseBytes = 10 * 1024 * 1024;
const invalidResponse = () =>
  new ConnectorInvokeError(
    'feishu_response_invalid',
    '飞书返回的数据不完整或格式无效，请稍后重试。'
  );

async function boundedText(
  response: Response,
  signal: AbortSignal,
  budget: { remainingBytes: number }
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw invalidResponse();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    while (true) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      budget.remainingBytes -= chunk.value.byteLength;
      if (budget.remainingBytes < 0) throw invalidResponse();
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    signal.removeEventListener('abort', abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function feishuDomainTransport(exec: ConnectorExec): FeishuDomainTransport {
  // All pages share one budget, so a bounded page count cannot multiply memory usage.
  const budget = { remainingBytes: maximumResponseBytes };
  const request = async (path: string, method: 'GET' | 'POST' = 'GET', body?: string) => {
    exec.signal.throwIfAborted();
    const response = await exec.fetch(`https://open.feishu.cn/open-apis/${path}`, {
      method,
      signal: exec.signal,
      headers: {
        accept: 'application/json, text/plain, application/octet-stream',
        'content-type': 'application/json; charset=utf-8'
      },
      ...(body === undefined ? {} : { body })
    });
    exec.signal.throwIfAborted();
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      throw new ConnectorInvokeError(
        'feishu_request_failed',
        '飞书读取失败，请检查权限或稍后重试。'
      );
    }
    return response;
  };
  return {
    async json(path, method, body) {
      const response = await request(path, method, body);
      const envelope = z
        .object({ code: z.literal(0), data: z.unknown() })
        .parse(JSON.parse(await boundedText(response, exec.signal, budget)));
      return envelope.data;
    },
    async text(path) {
      const response = await request(path);
      const contentType = response.headers.get('content-type')?.split(';')[0]?.trim();
      if (!['text/plain', 'application/octet-stream'].includes(contentType ?? '')) {
        await response.body?.cancel().catch(() => {});
        throw invalidResponse();
      }
      return boundedText(response, exec.signal, budget);
    }
  };
}

export interface FeishuDomainReaderBinding {
  readonly identity: 'user' | 'app';
  readonly dataClasses: readonly ('personal-read' | 'enterprise-read')[];
}

/** Trusted assembly selects the identity lane and source classification. App-only approval is never
 * registered on the existing user OAuth lane. Installation/owner/resource and
 * current domain permission checks still belong to the invocation authority.
 * This argument does not authenticate a credential or inspect its token type;
 * it must come from the trusted installation binding, never request input.
 */
export function createFeishuDomainReaders(
  options: FeishuDomainReaderBinding
): readonly ConnectorDefinition[] {
  const binding = z
    .object({
      identity: z.enum(['user', 'app']),
      dataClasses: z
        .array(z.enum(['personal-read', 'enterprise-read']))
        .min(1)
        .max(2)
    })
    .strict()
    .parse(options);
  const supported = feishuDomainOperations.filter(
    (entry) => !entry.appOnly || binding.identity === 'app'
  );
  return [...new Set(supported.map((entry) => entry.connectorId))].map((id) => {
    const entries = supported.filter((entry) => entry.connectorId === id);
    return {
      id,
      provider: 'feishu',
      version: '1.0.0',
      operations: entries.map((entry) => ({
        id: entry.id,
        title: entry.title,
        version: '1.0.0',
        effect: 'none' as const,
        requiredScopes: [entry.scope],
        dataClasses: [...new Set(binding.dataClasses)],
        resourceType: entry.resourceType,
        inputSchema: z.toJSONSchema(entry.input),
        timeoutMs: 60_000
      })),
      async invoke(operation, input, exec) {
        exec.signal.throwIfAborted();
        const entry = entries.find((candidate) => candidate.id === operation);
        if (!entry || !entry.input.safeParse(input).success)
          throw new ConnectorInvokeError('feishu_invalid_input', '飞书读取参数无效。');
        try {
          const result = await entry.read(input, feishuDomainTransport(exec));
          exec.signal.throwIfAborted();
          return result;
        } catch (error) {
          // Required audit failure must remain visible even when it races cancellation.
          if (error instanceof EgressError && error.code === 'egress_audit_failed') throw error;
          exec.signal.throwIfAborted();
          if (
            error instanceof ConnectionInvokeError ||
            error instanceof EgressError ||
            error instanceof ConnectorInvokeError
          )
            throw error;
          throw invalidResponse();
        }
      }
    };
  });
}
