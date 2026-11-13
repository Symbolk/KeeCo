import type { Pool } from 'pg';
import { pgApplicationDatabase } from './pg-application-catalog.js';
import { StoredApplicationPackages } from './application-packages.js';

export class PgApplicationPackages extends StoredApplicationPackages {
  constructor(pool: Pool) {
    super(pgApplicationDatabase(pool));
  }
}
