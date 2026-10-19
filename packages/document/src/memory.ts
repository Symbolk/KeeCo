/** Volatile adapter for deterministic tests; persistent hosts use SqliteDocumentStore or PgDocumentStore. */
export { DocumentState as InMemoryDocumentStore } from './state.js';
