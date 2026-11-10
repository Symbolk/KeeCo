import './node-resources.js';
import { dirname, join } from 'node:path';
import { FsObjectStore, type SqliteDatabase } from '@keeco/storage';
import { DocumentContentStore, nodeContentStore } from './content-store.js';
import { SqliteDocumentStore as SharedSqliteDocumentStore } from './sqlite-core.js';
/** Node defaults; the transition rules and SQLite schema are shared by all hosts. */
export class SqliteDocumentStore extends SharedSqliteDocumentStore {
  constructor(
    db: SqliteDatabase,
    contentStore = new DocumentContentStore(
      nodeContentStore(new FsObjectStore(join(dirname(db.path), 'document-content')))
    )
  ) {
    super(db, contentStore);
  }
}
