function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Project a multiplexed tool onto a Run's sealed operation vocabulary. This is
 * presentation, not execution authority: dispatch must still enforce the binding.
 * Empty operation lists retain the existing non-multiplexed-tool convention.
 * Never mutate the target's schema or discard its validation constraints.
 */
export function modelFacingToolSchema(
  schema: Record<string, unknown> | undefined,
  sealed: { capability?: string; operations: readonly string[] } | null
): Record<string, unknown> {
  const base = schema ?? { type: 'object', properties: {} };
  if (!sealed?.operations.length) return base;
  const allowed = [...new Set(sealed.operations)];
  const properties = { ...object(base['properties']) };
  // Fixed connector capabilities already select the operation outside their input.
  // Do not advertise an extra argument rejected by the connector's original schema.
  // Multiplexed tools and explicitly declared discriminators keep the existing rules.
  const fixed = /^connector\.([a-z][a-z0-9-]*)\.([a-z][a-z0-9-]*)$/.exec(sealed.capability ?? '');
  if (
    fixed &&
    allowed.length === 1 &&
    allowed[0] === fixed[2] &&
    !Object.hasOwn(properties, 'operation')
  )
    return base;
  const declared = properties['operation'];
  const constraint = object(declared);
  const values = Array.isArray(constraint?.['enum'])
    ? constraint['enum'].filter((value) => typeof value === 'string' && allowed.includes(value))
    : allowed;
  properties['operation'] =
    declared === false
      ? false
      : {
          ...(constraint ?? { type: 'string' }),
          // An empty enum is an invalid schema. Keep an unsatisfiable but valid
          // constraint when the declaration and the binding have no intersection.
          ...(values.length ? { enum: values } : { not: {} })
        };
  const projected: Record<string, unknown> = { ...base, properties };
  // Only discard directly discriminated, provably impossible root branches.
  // Optional discriminators, references and unknown schema forms stay intact.
  // No recursive rewriting of argument payloads or schema definitions.
  if (Object.hasOwn(base, '$ref') || base['type'] !== 'object') return projected;
  const required = Array.isArray(base['required']) && base['required'].includes('operation');
  for (const keyword of ['oneOf', 'anyOf'] as const) {
    const branches = base[keyword];
    if (!Array.isArray(branches)) continue;
    const retained = branches.filter((branch) => {
      const node = object(branch);
      if (!node || Object.hasOwn(node, '$ref')) return true;
      if (!required && !(Array.isArray(node['required']) && node['required'].includes('operation')))
        return true;
      const discriminator = object(object(node['properties'])?.['operation']);
      if (!discriminator || Object.hasOwn(discriminator, '$ref')) return true;
      return allowed.some(
        (operation) =>
          (!Object.hasOwn(discriminator, 'const') || discriminator['const'] === operation) &&
          (!Array.isArray(discriminator['enum']) || discriminator['enum'].includes(operation))
      );
    });
    // Nonempty applicators are required by JSON Schema, even for impossible tools.
    projected[keyword] = retained.length ? retained : [false];
  }
  return projected;
}

/** Present the one tool argument object already selected by the person. Its original
 * registered schema and the separately sealed digest still govern actual dispatch. */
export function selectedToolArgumentsSchema(
  args: Record<string, unknown>
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === 'string') properties[key] = { type: 'string', enum: [value] };
    else if (object(value))
      properties[key] = selectedToolArgumentsSchema(value as Record<string, unknown>);
    else throw new Error('invalid_selected_tool_arguments');
  }
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false
  };
}
