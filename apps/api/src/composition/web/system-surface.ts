import type { FastifyInstance } from 'fastify';
import type { MonitorSnapshot, RuntimeEvent, SystemStatus } from '@keeco/contracts';

/** Observation accepted by the diagnostic ring; id/sequence/time are assigned there. */
type MonitorObservation = Omit<RuntimeEvent, 'id' | 'sequence' | 'time'>;

/**
 * The slice of the diagnostic monitor this surface consumes. `MonitorService`
 * satisfies it structurally; tests can pass a stub without a Cordis context.
 */
export interface SystemMonitorPort {
  record(observation: MonitorObservation): void;
  snapshot(): MonitorSnapshot;
  subscribe(listener: () => void): () => void;
  readonly subscriberCount: number;
}

export interface SystemStatusSurfaceDeps {
  /**
   * Live platform status. Readiness is derived from this call on every probe,
   * never cached here: a composition that cannot answer its own status must
   * not report ready.
   */
  readonly status: () => Promise<SystemStatus>;
  readonly monitor: SystemMonitorPort;
}

export interface MonitorStreamDeps {
  readonly monitor: SystemMonitorPort;
  /** Live SSE closers owned by the host so shutdown can release them. */
  readonly streams: Set<() => void>;
  /** Concurrent stream cap; the host keeps the same number for its observers. */
  readonly streamLimit?: number;
}

const DEFAULT_STREAM_LIMIT = 32;

/**
 * Stateless system surface of the Web host: liveness, readiness, the platform
 * status document and the diagnostic window. Assembly step of the Web
 * composition root (issue #807); it owns no closure over the host, so the same
 * registration is unit-testable in isolation.
 */
export function registerSystemStatusSurface(
  app: FastifyInstance,
  deps: SystemStatusSurfaceDeps
): void {
  const { status, monitor } = deps;
  app.get('/health/live', async () => ({ status: 'alive' }));
  app.get('/health/ready', async (_request, reply) => {
    const current = await status();
    return reply
      .code(current.ready ? 200 : 503)
      .send({ ready: current.ready, database: current.database, release: current.version });
  });
  app.get('/api/v1/system', async (request) => {
    monitor.record({
      layer: 'L5',
      level: 'info',
      component: 'api',
      name: 'system.inspected',
      message: 'Platform status requested',
      requestId: request.id
    });
    return status();
  });
  app.get('/api/v1/monitor/events', async () => monitor.snapshot());
}

/**
 * Server-sent diagnostic stream. Registered separately from the status surface
 * because the host mounts it later in its assembly order, once the runtime is
 * fully composed.
 */
export function registerMonitorStream(app: FastifyInstance, deps: MonitorStreamDeps): void {
  const { monitor, streams } = deps;
  const streamLimit = deps.streamLimit ?? DEFAULT_STREAM_LIMIT;
  app.get('/api/v1/monitor/stream', (request, reply) => {
    if (streams.size >= streamLimit || monitor.subscriberCount >= streamLimit)
      return reply.code(503).send({
        error: {
          code: 'STREAM_LIMIT',
          message: 'Monitor stream limit reached',
          requestId: request.id
        }
      });
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
      'x-request-id': request.id
    });
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    let unsubscribe: () => void = () => {};
    const close = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe();
      streams.delete(close);
      reply.raw.end();
    };
    const send = () => {
      if (closed) return;
      const snapshot = monitor.snapshot();
      // Each message replaces the diagnostic window. No claim of durable event replay.
      if (
        !reply.raw.write(
          `event: snapshot\nid: ${snapshot.cursor}\ndata: ${JSON.stringify(snapshot)}\n\n`
        )
      )
        close();
    };
    streams.add(close);
    unsubscribe = monitor.subscribe(send);
    reply.raw.on('close', close);
    send();
    if (!closed) {
      heartbeat = setInterval(() => {
        if (!reply.raw.write(': heartbeat\n\n')) close();
      }, 15000);
      heartbeat.unref();
    }
  });
}
