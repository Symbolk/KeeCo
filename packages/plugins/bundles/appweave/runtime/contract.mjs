/** Declarative discovery only; generated source is never imported by the host. */
export function runtimeTools(manifest) {
  if (
    !manifest ||
    !/^[a-z][a-z0-9-]*$/.test(manifest.id) ||
    !Array.isArray(manifest.operations) ||
    !manifest.operations.length ||
    manifest.operations.length > 100
  )
    throw Error('appweave_runtime_contract_invalid');
  const origin = new URL(manifest.site.baseUrl);
  if (!['https:', 'http:'].includes(origin.protocol) || origin.username || origin.password)
    throw Error('appweave_runtime_origin_invalid');
  const names = new Set();
  return manifest.operations.map((operation) => {
    if (
      !/^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/.test(operation.id) ||
      names.has(operation.id) ||
      !['read', 'write', 'unknown'].includes(operation.effect)
    )
      throw Error('appweave_runtime_operation_invalid');
    names.add(operation.id);
    // Input schema references must be resolved into the package before publication.
    if (
      !operation.inputSchema ||
      typeof operation.inputSchema !== 'object' ||
      operation.inputSchema.type !== 'object'
    )
      throw Error('appweave_runtime_inline_input_schema_required');
    return {
      name: 'appweave.run.' + operation.id,
      description: operation.description || operation.id,
      inputSchema: {
        type: 'object',
        properties: {
          resourceId: { type: 'string', description: '当前会话中已授权的网站标签 ID' },
          input: operation.inputSchema
        },
        required: ['resourceId', 'input'],
        additionalProperties: false
      },
      annotations: {
        readOnlyHint: operation.effect === 'read',
        destructiveHint: operation.effect !== 'read',
        openWorldHint: true
      }
    };
  });
}

export function generatedLayout(manifest, tools) {
  if (!/^[a-z][a-z0-9-]*$/.test(manifest.id)) throw Error('appweave_invalid_skill_id');
  const key = 'appweave.' + manifest.id;
  return {
    'package.json': {
      name: key,
      version: manifest.version,
      type: 'module',
      exports: './index.mjs',
      description: manifest.site.name || manifest.id,
      keywords: ['织语生成'],
      keeco: {
        generatedBy: 'AppWeave',
        runtime: {
          schemaVersion: 1,
          bundle: { platforms: ['desktop'], patch: ['cordis.patch.yml'] }
        }
      }
    },
    'cordis.patch.yml': [{ insert: [{ id: 'generated-site', name: key }] }],
    'contracts/operations.json': { id: manifest.id, tools }
  };
}
