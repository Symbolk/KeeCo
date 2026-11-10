/** A standalone Cordis plugin. No application or upstream runtime imports. */
export default {
  name: 'keeco-data-tools',
  inject: ['tools'],
  apply(ctx, config = {}) {
    const indent = config.indent ?? 2;
    if (!Number.isInteger(indent) || indent < 0 || indent > 4)
      throw new Error('indent must be an integer between 0 and 4');
    ctx.tools.register({
      name: 'json.format',
      description: 'Parse and format JSON text using the installation indentation setting.',
      sideEffect: 'none',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', maxLength: 100000 } },
        required: ['text'],
        additionalProperties: false
      },
      output: {
        schema: {
          type: 'object',
          properties: { text: { type: 'string' } },
          required: ['text'],
          additionalProperties: false
        },
        render: (_args, value) => [{ type: 'text', text: value.text }]
      },
      async execute(args) {
        return { text: JSON.stringify(JSON.parse(args.text), null, indent) };
      }
    });
    ctx.tools.register({
      name: 'json.keys',
      description: 'List the top-level keys of a JSON object.',
      sideEffect: 'none',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', maxLength: 100000 } },
        required: ['text'],
        additionalProperties: false
      },
      output: {
        schema: { type: 'array', items: { type: 'string' } },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
      },
      async execute(args) {
        const value = JSON.parse(args.text);
        if (!value || typeof value !== 'object' || Array.isArray(value))
          throw new Error('Expected a JSON object');
        return Object.keys(value).sort();
      }
    });
  }
};
