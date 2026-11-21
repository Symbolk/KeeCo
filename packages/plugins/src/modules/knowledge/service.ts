import type { Pool } from 'pg';
import { KnowledgeService } from '@keeco/knowledge';
import { knowledgeEngine, knowledgeRepository } from './repository.js';
import type { KnowledgeConfig } from './config.js';

/**
 * The module-owned construction path. A host without a database exposes no
 * knowledge service; a host without configuration still gets a service whose
 * engine is null (retrieval degrades honestly instead of disappearing).
 */
export function createKnowledgeService(
  pool: Pool,
  config: KnowledgeConfig | null
): KnowledgeService {
  return new KnowledgeService(knowledgeRepository(pool), knowledgeEngine(pool, config));
}
