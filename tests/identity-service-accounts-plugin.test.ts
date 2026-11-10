import { Context } from '@keeco/cordis';
import { describe, expect, it } from 'vitest';
import {
  IdentityAuthorizationService,
  InMemoryIdentityAuditLog,
  InMemoryIdentityStore,
  InMemoryRoleDirectoryStore,
  InMemoryServiceAccountStore,
  MemoryIdentityTransactor,
  createServiceAccountPlugin,
  type ServiceAccountStore
} from '@keeco/identity';

/**
 * P01c round 2: the identity service-account Cordis plugin's LIFECYCLE
 * contract, behaviorally — disposal waits for admitted work to settle
 * (in-flight reads and writes converge before dispose resolves), a closed
 * host rejects new work as unavailable, the borrowed stores are never
 * closed or destroyed by the plugin (their owner closes them after
 * disposal settles), and an initialization failure leaves every borrowed
 * resource untouched.
 */

const FIXED_NOW = new Date('2026-09-19T00:00:00Z');
const TENANT = 'tenant-a';
const MANAGER = { userId: 'manager', tenantId: TENANT };

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * The composition root's borrowed store with lifecycle spies: the plugin
 * must never call `end`/`close` — those belong to the pool owner — and the
 * store must stay usable after the plugin is gone.
 */
class BorrowedStore extends InMemoryServiceAccountStore {
  endCalls = 0;
  closeCalls = 0;
  readGate = deferred();

  end(): void {
    this.endCalls += 1;
  }

  close(): void {
    this.closeCalls += 1;
  }

  override async readPrincipal(query: Parameters<ServiceAccountStore['readPrincipal']>[0]) {
    await this.readGate.promise;
    return super.readPrincipal(query);
  }
}

function makeDeps(
  storeOf: (users: InMemoryIdentityStore) => InMemoryServiceAccountStore = (users) =>
    new InMemoryServiceAccountStore(users)
) {
  const users = new InMemoryIdentityStore();
  const store = storeOf(users);
  const directory = new InMemoryRoleDirectoryStore(users, () => FIXED_NOW);
  const transactor = new MemoryIdentityTransactor();
  const audit = new InMemoryIdentityAuditLog();
  const authorization = new IdentityAuthorizationService({
    users,
    directory,
    transactor,
    audit,
    now: () => FIXED_NOW
  });
  directory.defineTenantStatus(TENANT, 'active');
  users.createUser({
    id: 'manager',
    tenantId: TENANT,
    email: 'manager@example.com',
    displayName: 'Manager',
    roles: ['api_admin'],
    passwordHash: 'test-hash'
  });
  return {
    plugin: createServiceAccountPlugin({ store, authorization, transactor, audit })
  };
}

describe('identity service-account Cordis plugin (round 2)', () => {
  it('disposal waits for an admitted read; new work is rejected once closed', async () => {
    let store: BorrowedStore;
    const { plugin } = makeDeps((users) => (store = new BorrowedStore(users)));
    const app = new Context();
    const fiber = app.plugin(plugin);
    await fiber;
    const host = app.serviceAccounts;

    // Seed one account through the host while it is open.
    const created = await host.accounts.create(MANAGER, { tenantId: TENANT, name: 'CI Bot' });
    expect(created.name).toBe('CI Bot');

    // Admit a read whose store leg is gated; dispose must NOT settle first.
    const read = host.accounts.authority.read({ tenantId: TENANT, subjectId: created.id });
    let readSettled = false;
    void read.then(() => {
      readSettled = true;
    });
    let disposed = false;
    const disposing = fiber.dispose().then(() => {
      disposed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(disposed).toBe(false); // disposal is waiting on the admitted read
    expect(host.accounts.closed).toBe(true); // admission stopped immediately

    store!.readGate.resolve();
    await expect(read).resolves.toMatchObject({ id: created.id }); // the read converges
    await expect(disposing).resolves.toBeUndefined(); // and THEN dispose settles
    expect(readSettled).toBe(true);
    expect(disposed).toBe(true);

    // New work after close: unavailable, and nothing was written.
    const rejected = await host.accounts
      .create(MANAGER, { tenantId: TENANT, name: 'Another' })
      .then(
        () => null,
        (error: unknown) => error
      );
    expect(rejected).toMatchObject({ kind: 'unavailable', code: 'service_closed' });

    // The borrowed store was never closed or ended, and still answers.
    expect(store!.endCalls).toBe(0);
    expect(store!.closeCalls).toBe(0);
    await expect(store!.list(TENANT)).resolves.toHaveLength(1);
  });

  it('disposal converges over an admitted WRITE transaction too', async () => {
    class SlowTxStore extends InMemoryServiceAccountStore {
      txGate = deferred();
      override async create(
        ...args: Parameters<InMemoryServiceAccountStore['create']>
      ): ReturnType<InMemoryServiceAccountStore['create']> {
        await this.txGate.promise;
        return super.create(...args);
      }
    }
    let store: SlowTxStore;
    const { plugin } = makeDeps((users) => (store = new SlowTxStore(users)));
    const app = new Context();
    const fiber = app.plugin(plugin);
    await fiber;
    const host = app.serviceAccounts;

    const write = host.accounts.create(MANAGER, { tenantId: TENANT, name: 'CI Bot' });
    let disposed = false;
    const disposing = fiber.dispose().then(() => {
      disposed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(disposed).toBe(false); // the write transaction is still in flight

    store!.txGate.resolve();
    await expect(write).resolves.toMatchObject({ name: 'CI Bot' });
    await expect(disposing).resolves.toBeUndefined();
    expect(disposed).toBe(true);
    await expect(store!.list(TENANT)).resolves.toHaveLength(1); // committed
  });

  it('an initialization failure registers nothing and never touches the borrowed store', async () => {
    const store = new BorrowedStore(new InMemoryIdentityStore());
    const users = new InMemoryIdentityStore();
    const directory = new InMemoryRoleDirectoryStore(users, () => FIXED_NOW);
    const transactor = new MemoryIdentityTransactor();
    const audit = new InMemoryIdentityAuditLog();
    // A dependency that fails on first use: the host constructor reads
    // `deps.authorization` and the service reaches `deps.now` lazily — a
    // throwing getter forces the initialization failure inside apply().
    const explodingDeps = {
      store,
      authorization: new IdentityAuthorizationService({
        users,
        directory,
        transactor,
        audit,
        now: () => FIXED_NOW
      }),
      transactor,
      audit,
      get now(): () => Date {
        throw new Error('bad wiring');
      }
    } as unknown as Parameters<typeof createServiceAccountPlugin>[0];

    const app = new Context();
    const fiber = app.plugin(createServiceAccountPlugin(explodingDeps));
    const applied = await fiber.then(
      () => 'applied',
      (error: unknown) => error
    );
    expect(applied).toBeInstanceOf(Error);
    expect((applied as Error).message).toBe('bad wiring');
    expect(app.serviceAccounts).toBeUndefined();

    // The borrowed store survived the failed initialization untouched.
    expect(store.endCalls).toBe(0);
    expect(store.closeCalls).toBe(0);
    await expect(store.list(TENANT)).resolves.toEqual([]);
  });
});
