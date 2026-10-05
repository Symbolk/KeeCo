import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

class MockPool extends EventEmitter {
  static latest: MockPool | null = null;
  readonly options: unknown;

  constructor(options: unknown) {
    super();
    this.options = options;
    MockPool.latest = this;
  }
}

vi.mock('pg', () => ({ default: { Pool: MockPool } }));

describe('storage pool error boundary', () => {
  beforeEach(() => {
    MockPool.latest = null;
  });

  it('observes socket failures while a client is checked out', async () => {
    const { createPool } = await import('../packages/storage/src/index.js');
    const observed: Error[] = [];
    const pool = createPool(
      {
        connectionString: 'postgres://keeco.invalid/keeco',
        schema: 'keeco',
        maxConnections: 4
      },
      (error) => {
        if (error) observed.push(error);
      }
    );
    expect(pool).toBe(MockPool.latest);

    const client = new EventEmitter();
    MockPool.latest!.emit('connect', client);
    const failure = new Error('socket read timed out');

    expect(client.emit('error', failure)).toBe(true);
    expect(observed).toEqual([failure]);
  });

  it('continues to observe the pool idle-client error surface', async () => {
    const { createPool } = await import('../packages/storage/src/index.js');
    const observed: Error[] = [];
    createPool(
      {
        connectionString: 'postgres://keeco.invalid/keeco',
        schema: 'keeco',
        maxConnections: 4
      },
      (error) => {
        if (error) observed.push(error);
      }
    );
    const failure = new Error('idle connection lost');

    MockPool.latest!.emit('error', failure);
    expect(observed).toEqual([failure]);
  });
});
