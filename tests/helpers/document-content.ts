import { DocumentContentStore } from '@keeco/document';
import { InMemoryObjectStore } from '@keeco/storage';

// Deterministic storage for existing domain/SQL contract tests, scoped to each
// isolated pool. Real filesystem durability is tested in document-content-store.
const stores = new WeakMap<object, DocumentContentStore>();
export function testDocumentContent(owner: object): DocumentContentStore {
  let store = stores.get(owner);
  if (!store) {
    store = new DocumentContentStore(new InMemoryObjectStore());
    stores.set(owner, store);
  }
  return store;
}
