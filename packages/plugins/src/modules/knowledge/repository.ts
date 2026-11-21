import type { Pool } from 'pg';
import {
  EmbeddedKnowledgeEngine,
  FakeKnowledgeEngine,
  PgKnowledgeRepository,
  RagflowKnowledgeEngine,
  type KnowledgeEngineAdapter,
  type KnowledgeRepository
} from '@keeco/knowledge';
import type { KnowledgeConfig } from './config.js';

/**
 * An unset `knowledge` configuration is degraded mode (the service keeps its
 * repository but no engine, so retrieval reports `index_unavailable`); an
 * unknown engine is rejected by the configuration schema before reaching here.
 */
export function knowledgeEngine(
  pool: Pool,
  config: KnowledgeConfig | null
): KnowledgeEngineAdapter | null {
  if (!config) return null;
  switch (config.engine) {
    case 'embedded':
      return new EmbeddedKnowledgeEngine(pool);
    case 'fake':
      return new FakeKnowledgeEngine();
    case 'ragflow':
      return new RagflowKnowledgeEngine({
        baseUrl: config.ragflow!.baseUrl,
        apiKey: config.ragflow!.apiKey,
        timeoutMs: config.ragflow!.timeoutMs
      });
  }
}

export function knowledgeRepository(pool: Pool): KnowledgeRepository {
  return new PgKnowledgeRepository(pool);
}
