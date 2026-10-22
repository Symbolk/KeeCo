// Explicit protocol-fixture answers. Never used by enterprise-model acceptance.
export const manifestSolution: Record<string, string> = {
  'src/options.mjs': `export function parseOptions(args) {
  let file, extensions = null, includeHidden = false;
  for (let i = 0; i < args.length; i++) {
    const value = args[i];
    if (value === '--include-hidden') {
      if (includeHidden) throw new Error('duplicate hidden option');
      includeHidden = true;
    } else if (value === '--ext') {
      if (extensions !== null || typeof args[i + 1] !== 'string') throw new Error('invalid extension option');
      const parts = args[++i].split(',').map(part => part.trim().replace(/^\\./, '').toLowerCase());
      if (parts.some(part => !/^[a-z0-9]+$/.test(part))) throw new Error('invalid extension');
      extensions = [...new Set(parts)];
    } else {
      if (typeof value !== 'string' || !value || value.startsWith('-') || file !== undefined) throw new Error('invalid file argument');
      file = value;
    }
  }
  if (file === undefined) throw new Error('file required');
  return {file, extensions, includeHidden};
}
`,
  'src/manifest.mjs': `export function buildManifest(entries, options) {
  if (!Array.isArray(entries)) throw new Error('array required');
  const paths = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry.path !== 'string' || !entry.path || entry.path.includes('\\\\') || entry.path.split('/').some(part => !part || part === '.' || part === '..') || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || paths.has(entry.path)) throw new Error('invalid entry');
    paths.add(entry.path);
  }
  const files = entries.filter(entry => {
    if (!options.includeHidden && entry.path.split('/').some(part => part.startsWith('.'))) return false;
    if (options.extensions === null) return true;
    const name = entry.path.split('/').at(-1), dot = name.lastIndexOf('.');
    return dot > 0 && dot < name.length - 1 && options.extensions.includes(name.slice(dot + 1).toLowerCase());
  }).map(({path, bytes}) => ({path, bytes})).sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const totalBytes = files.reduce((total, file) => total + file.bytes, 0);
  if (!Number.isSafeInteger(totalBytes)) throw new Error('unsafe total');
  return {files, count: files.length, totalBytes};
}
`
};
