import type { Pool } from 'pg';
import type { AppCatalog } from './application-catalog.js';
import { pgApplicationDatabase } from './pg-application-catalog.js';
import { StoredAppInstallations } from './application-installations.js';

export class PgAppInstallations extends StoredAppInstallations {
  constructor(pool: Pool, catalog: AppCatalog) {
    super(pgApplicationDatabase(pool), catalog);
  }
}
