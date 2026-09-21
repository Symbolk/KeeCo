process.stdout.write(
  JSON.stringify({
    hasParent: process.env.KEECO_PARENT_SECRET === 'from-parent',
    injected: process.env.STDIO_INJECTED ?? null,
    hasPath: typeof process.env.PATH === 'string',
    keys: Object.keys(process.env).sort()
  }) + '\n'
);
process.exit(0);
