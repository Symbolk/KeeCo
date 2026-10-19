import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import type { SqliteDriverPort } from '@keeco/storage/driver';

import {
  mobileRunLedgerCapabilities,
  openMobileRunLedger
} from '../apps/mobile/host/run-ledger.js';
import { MobileSqliteDriver } from '../apps/mobile/host/sqlite-driver.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';

/**
 * M2 device-local Run ledger adaptation (A05 host side).
 *
 * Asserts only what the seam owns: the same agent-runtime schema is applied on
 * a mobile host, the sessions hook runs after it, the port shape is enforced,
 * reopening is idempotent, and the capability statement stays narrower than the
 * desktop runtime. Sources only — nothing here runs during development.
 */

async function openMobileDriver(database: DatabaseSync, path: string) {
  return MobileSqliteDriver.open(new NodeSqliteBinding(path, database));
}

async function withDriver(
  work: (context: { readonly driver: SqliteDriverPort; readonly path: string }) => Promise<void>
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-ledger-'));
  const path = join(directory, 'keeco.sqlite3');
  const database = new DatabaseSync(path);
  const driver = await openMobileDriver(database, path);
  try {
    await work({ driver, path });
  } finally {
    try {
      await driver.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

describe('data: mobile run ledger adaptation', () => {
  it('applies the agent-runtime schema, then prepares sessions, then wires both ports', async () => {
    await withDriver(async ({ driver }) => {
      const order: string[] = [];
      const ports = await openMobileRunLedger(driver, {
        prepareSessions: async ({ database }) => {
          const tables = await database.query(
            "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
          );
          const names = tables.rows.map((row) => String(row['name']));
          order.push('sessions');
          // The run tables must already exist: session stores borrow them.
          expect(names).toContain('agent_runs');
          expect(names).toContain('agent_run_events');
        }
      });
      expect(order).toEqual(['sessions']);
      expect(ports.store).toBeDefined();
      expect(ports.ledger).toBeDefined();
      expect(ports.approvals).toBeDefined();
      // An empty durable ledger answers honestly instead of inventing a Run.
      expect(await ports.store.getRun('missing-run')).toBeNull();
    });
  });

  it('is idempotent across a reopen of the same owner file', async () => {
    await withDriver(async ({ driver }) => {
      let prepared = 0;
      const prepareSessions = async () => {
        prepared += 1;
      };
      await openMobileRunLedger(driver, { prepareSessions });
      await openMobileRunLedger(driver, { prepareSessions });
      // The migration is re-run idempotently; the host hook is the host's call.
      expect(prepared).toBe(2);
    });
  });

  it('refuses a driver that does not carry the frozen port surface', async () => {
    let caught: unknown;
    try {
      await openMobileRunLedger({} as SqliteDriverPort, { prepareSessions: async () => {} });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'sqlite_driver_shape' });
  });

  it('refuses to open without the sessions hook instead of guessing the schema', async () => {
    await withDriver(async ({ driver }) => {
      let caught: unknown;
      try {
        await openMobileRunLedger(driver, {
          prepareSessions: undefined as unknown as () => Promise<void>
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(TypeError);
    });
  });

  it('claims exactly what the device host has, and no more', () => {
    expect(mobileRunLedgerCapabilities()).toEqual({
      deviceLocalLedger: true,
      backgroundResidency: false,
      pluginShell: false,
      offlineModel: false,
      executionRequiresTarget: true
    });
  });
});
