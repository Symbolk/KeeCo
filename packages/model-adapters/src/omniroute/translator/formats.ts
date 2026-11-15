/**
 * @omniroute Adapted from open-sse/translator/formats.ts
 * Source: 2f2c1957638c59c9f846dc2775488871df28a123 (MIT).
 * Provenance: packages/model-adapters/upstream/omniroute.json and LICENSE.omniroute.
 * KeeCo: portable imports; no application state, network, or global fetch patch.
 */
// Format identifiers
export const FORMATS = {
  OPENAI: 'openai',
  OPENAI_RESPONSES: 'openai-responses',
  OPENAI_RESPONSE: 'openai-response',
  CLAUDE: 'claude',
  GEMINI: 'gemini',
  /** Naver CLOVA Studio Chat Completions v3 (native envelope, model in URL path). */
  CLOVA: 'clova',
  CODEX: 'codex',
  ANTIGRAVITY: 'antigravity',
  KIRO: 'kiro',
  CURSOR: 'cursor'
};
