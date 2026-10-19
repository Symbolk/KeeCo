/**
 * @keeco/plugins/edge — edge-cloud client-side components (B/C batches).
 *
 * Host-neutral building blocks the thin clients (Electron host, mobile
 * shells, test harnesses) compose directly. They speak the frozen transport
 * shapes (contracts DTOs / structural port slices) and own no timers,
 * threads or authority: everything durable stays on the server ledgers.
 */
export * from './sync-replica.js';
export * from './sync-outbox.js';
