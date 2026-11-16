import { modelFacingToolSchema } from '@keeco/agent-runtime/portable';

/** The exact schema registered with ToolRuntime and committed in native intent. */
export function nativeToolParameters(
  schema: Record<string, unknown> | undefined,
  sealed?: { capability?: string; operations: readonly string[]; application?: object | null }
): Record<string, unknown> {
  const parameters = { ...schema, additionalProperties: false };
  return sealed ? modelFacingToolSchema(parameters, sealed) : parameters;
}
