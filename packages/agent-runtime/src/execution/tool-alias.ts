import { sanitizeOpenAiToolName } from '@keeco/model-adapters';
import type { BoundTool } from './binding.js';

/**
 * Resolve a model-emitted tool name to the sealed capability id.
 *
 * OpenAI-compatible providers require function names to match
 * `^[a-zA-Z0-9_-]+$`, so the adapter sanitizes dotted capability ids on the
 * wire (`connector.feishu-workspace.read-document` becomes
 * `connector_feishu-workspace_read-document`). The adapter restores that
 * name from its own per-request map, but a model that only saw the name as
 * text can emit the sanitized form. Resolve it against the sealed binding:
 * one unambiguous match keeps the call; anything else keeps the original name
 * so the existing refusal path stays fail-closed.
 */
export function resolveSealedToolAlias(
  name: string,
  tools: readonly Pick<BoundTool, 'capability'>[]
): string {
  if (tools.some((tool) => tool.capability === name)) return name;
  const matches = tools.filter((tool) => sanitizeOpenAiToolName(tool.capability) === name);
  return matches.length === 1 ? matches[0]!.capability : name;
}
