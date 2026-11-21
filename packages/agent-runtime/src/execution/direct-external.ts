import type { ExecutionBinding } from './binding.js';

/** A host-sealed single delegation has no coordinator model or other tools. */
export function directExternalCapability(
  binding: ExecutionBinding | null | undefined
): string | null {
  if (
    !binding ||
    binding.model ||
    binding.graph ||
    binding.agent ||
    binding.agentDebug ||
    !Array.isArray(binding.skills) ||
    binding.skills.length ||
    binding.applicationInstructions?.length ||
    !Array.isArray(binding.tools) ||
    binding.tools.length !== 1
  )
    return null;
  const capability = binding.tools[0]?.capability;
  if (typeof capability !== 'string') return null;
  return /^external\.(registered|codex|claude-code|opencode|zcode|workbuddy|deepseek-harness|openclaw|hermes-agent)\.run$/.test(
    capability
  )
    ? capability
    : null;
}
