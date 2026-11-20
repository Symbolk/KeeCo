/**
 * INDEPENDENT A2A peer — official @a2a-js/sdk server sample (P25b round 3).
 *
 * This file deliberately imports NOTHING from KeeCo: only the official
 * SDK and node builtins. It is the "independent对端" of the interop
 * regression — a peer assembled exactly the way the SDK's own samples are,
 * so wire compatibility with it is evidence about the protocol, not about
 * shared local code.
 *
 * Verified against @a2a-js/sdk@1.2.0 (see README.md in this directory for
 * the recorded wire facts: PascalCase JSON-RPC method names, the {"text": …}
 * part shape, envelope quirks, and the differences against the SDK's
 * in-memory types).
 */
import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { AgentCard, Role, TaskState } from '@a2a-js/sdk';
import {
  DefaultRequestHandler,
  InMemoryTaskStore,
  JsonRpcTransportHandler,
  ServerCallContext
} from '@a2a-js/sdk/server';

/**
 * @param {object} [options]
 * @param {string | null} [options.bearer]  Enforce this bearer (null = open).
 * @param {'instant' | 'two-phase'} [options.mode]
 *   'instant'    — every message completes its task immediately;
 *   'two-phase'  — the FIRST message leaves the task WORKING (a legitimate
 *                  cancel/continuation target); the SECOND completes it.
 * @returns {Promise<{
 *   url: string,
 *   cardJson: object,
 *   close: () => Promise<void>,
 *   seen: { methods: string[], auth: (string|null)[], messages: string[], contexts: string[] }
 * }>} everything the regression needs to observe the wire.
 */
export async function startIndependentPeer(options = {}) {
  const mode = options.mode ?? 'instant';
  const bearer = options.bearer ?? null;

  // Observed wire facts (the interop record this fixture produces).
  const seen = { methods: [], auth: [], messages: [], contexts: [] };
  const taskMessages = new Map();

  const executor = {
    async execute(requestContext, eventBus) {
      const taskId = requestContext.taskId;
      const contextId = requestContext.contextId;
      const userMessage = requestContext.userMessage;
      seen.messages.push(userMessage.messageId);
      seen.contexts.push(contextId);
      const timestamp = new Date().toISOString();
      const seenCount = (taskMessages.get(taskId) ?? 0) + 1;
      taskMessages.set(taskId, seenCount);

      eventBus.publish({
        kind: 'task',
        data: {
          id: taskId,
          contextId,
          status: { state: TaskState.TASK_STATE_WORKING, message: undefined, timestamp },
          artifacts: [],
          metadata: {},
          history: [userMessage]
        }
      });

      if (mode === 'two-phase' && seenCount === 1) {
        eventBus.finished(); // leave the task WORKING
        return;
      }

      const reply = {
        messageId: `independent_${taskId}`,
        contextId,
        taskId,
        role: Role.ROLE_AGENT,
        parts: [
          // The SDK's IN-MEMORY part shape; toJSON serializes it to the
          // wire's {"text": "…"} form (recorded in README.md).
          {
            content: { $case: 'text', value: 'independent peer completed the task' },
            metadata: undefined,
            filename: '',
            mediaType: ''
          }
        ],
        metadata: {},
        extensions: [],
        referenceTaskIds: []
      };
      eventBus.publish({
        kind: 'statusUpdate',
        data: {
          taskId,
          contextId,
          status: { state: TaskState.TASK_STATE_COMPLETED, message: reply, timestamp },
          metadata: undefined
        }
      });
      eventBus.finished();
    },
    async cancel() {
      // The store keeps the last observed state; the handler answers with it.
      // Recording the arrival is the interop fact under test.
    }
  };

  const reserve = createServer(() => {});
  await new Promise((resolve) => reserve.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${reserve.address().port}`;

  const cardJson = {
    name: 'Independent Peer Agent',
    description: 'Official SDK sample assembled without any KeeCo code',
    version: '1.0.0',
    provider: undefined,
    supportedInterfaces: [
      { url: `${url}/jsonrpc`, protocolBinding: 'JSONRPC', tenant: '', protocolVersion: '1.0' }
    ],
    capabilities: {
      streaming: true,
      pushNotifications: false,
      extendedAgentCard: false,
      extensions: []
    },
    securitySchemes: {},
    securityRequirements: [],
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [],
    signatures: []
  };

  const handler = new DefaultRequestHandler(
    AgentCard.fromJSON(cardJson),
    new InMemoryTaskStore(),
    executor
  );
  const transport = new JsonRpcTransportHandler(handler);

  const server = reserve; // same socket — the handler below takes it over
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    seen.auth.push(req.headers.authorization ?? null);
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      let rpcId = null;
      let method = null;
      try {
        const parsed = JSON.parse(body);
        rpcId = parsed.id ?? null;
        method = parsed.method ?? null;
      } catch {
        // not JSON-RPC: fall through to the transport's own error
      }
      if (method !== null) seen.methods.push(method);
      if (bearer !== null && req.headers.authorization !== bearer) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32091, message: 'authentication required' }
          })
        );
        return;
      }
      void (async () => {
        // The transport builds its own per-request event bus internally
        // (2-arg handle in 1.2.0); streaming replies come back as a generator.
        const reply = await transport.handle(body, new ServerCallContext({ state: new Map() }));
        if (reply && typeof reply.next === 'function') {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          try {
            for await (const frame of reply) {
              res.write(`data: ${JSON.stringify(frame)}\n\n`);
            }
          } finally {
            res.end();
          }
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(reply === undefined ? '' : JSON.stringify(reply));
      })().catch((error) => {
        res.writeHead(500).end(String(error));
      });
    });
  });

  return {
    url,
    cardJson,
    seen,
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    }
  };
}
