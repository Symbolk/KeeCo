import { posix } from 'node:path';
import { parseAgentPluginPackage } from '../local-preview/standard/package.js';
import { parseDocument } from 'yaml';
import { digest, SCAN_LIMITS, ScanFailure } from './external-scan-policy.js';
import type { ScanFile } from './external-scan-policy.js';

export function externalInventoryDigest(files: readonly ScanFile[]): string {
  return digest(
    JSON.stringify(
      [...files]
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        .map((file) => [file.path, file.content.byteLength, digest(file.content)])
    )
  );
}
export function snapshotInventory(input: readonly ScanFile[]): ScanFile[] {
  const unsupported = (reason: string): never => {
    throw new ScanFailure('unsupported', reason);
  };
  if (!Array.isArray(input) || input.length === 0 || input.length > SCAN_LIMITS.files)
    return unsupported('inventory-limit');
  const names = new Set<string>();
  let total = 0;
  return input.map((file) => {
    if (
      !file ||
      typeof file.path !== 'string' ||
      !(file.content instanceof Uint8Array) ||
      Object.keys(file).some((key) => !['path', 'content'].includes(key))
    )
      return unsupported('invalid-file');
    if (
      file.path.length > 240 ||
      !/^[A-Za-z0-9_.\-/]+$/.test(file.path) ||
      file.path.split('/').length > 16 ||
      file.path
        .split('/')
        .some(
          (segment: string) =>
            !segment || segment === '.' || segment === '..' || segment.endsWith('.')
        ) ||
      names.has(file.path.toLowerCase())
    )
      return unsupported('invalid-path');
    names.add(file.path.toLowerCase());
    total += file.content.byteLength;
    if (file.content.byteLength > SCAN_LIMITS.fileBytes || total > SCAN_LIMITS.totalBytes)
      return unsupported('inventory-limit');
    return { path: file.path, content: Uint8Array.from(file.content) };
  });
}

/** A deliberately narrow fenced-block grammar, not a general Markdown renderer.
 * Containers, deeper/tab indentation and nested/inline fence candidates stay unsupported.
 */
function validateCodeFences(text: string): void {
  let opening: { delimiter: string; length: number } | undefined;
  for (const line of text.split(/\r\n|\r|\n/)) {
    const candidate = /(`{3,}|~{3,})/.exec(line);
    if (!candidate) continue;
    const prefix = line.slice(0, candidate.index);
    if (prefix.length > 3 || !/^ *$/.test(prefix))
      throw new ScanFailure('unsupported', 'unsupported-code-fence-layout');
    const fence = candidate[1]!;
    const info = line.slice(candidate.index + fence.length);
    if (opening) {
      if (fence[0] !== opening.delimiter || fence.length < opening.length || !/^[ \t]*$/.test(info))
        throw new ScanFailure('unsupported', 'mismatched-code-fence');
      opening = undefined;
    } else {
      if (!/^[ \t]*(?:text|plaintext|markdown|md)[ \t]*$/.test(info))
        throw new ScanFailure('unsupported', 'executable-or-ambiguous-code-fence');
      opening = { delimiter: fence[0]!, length: fence.length };
    }
  }
  if (opening) throw new ScanFailure('unsupported', 'unclosed-code-fence');
}

export function validateInventory(files: ScanFile[]): void {
  const reject = (reason: string): never => {
    throw new ScanFailure('unsupported', reason);
  };
  const texts = new Map<string, string>();
  for (const file of files) {
    if (/^(?:requirements[^/]*|constraints[^/]*|cmakelists)\.txt$/i.test(posix.basename(file.path)))
      reject('unsupported-dependency-or-build-descriptor');
    if (file.path !== 'plugin.json' && !/\.(?:md|txt)$/.test(file.path))
      reject('unsupported-file-format');
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.content);
    } catch {
      return reject('invalid-encoding');
    }
    if (
      [...text].some((char) => {
        const code = char.charCodeAt(0);
        return (code < 32 && ![9, 10, 13].includes(code)) || code === 127;
      }) ||
      /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(text)
    )
      reject('binary-or-ambiguous-text');
    if (/data:|<\s*(?:script|iframe|object)\b|^#!|[A-Za-z0-9+/]{128,}={0,2}/im.test(text))
      reject('embedded-payload');
    validateCodeFences(text);
    if (
      /^\s*(?:\$\s+)?(?:curl|wget|bash|sh|zsh|powershell|pwsh|python[0-9.]*|node|npm|npx|pip[0-9]*|sudo)\s+\S/im.test(
        text
      )
    )
      reject('ambiguous-active-execution');
    texts.set(file.path, text);
  }
  const manifest = texts.get('plugin.json');
  if (!manifest) reject('missing-manifest');
  try {
    JSON.parse(manifest!);
    const parsed = parseDocument(manifest!, { uniqueKeys: true });
    if (parsed.errors.length || parsed.warnings.length) reject('ambiguous-manifest');
  } catch {
    reject('invalid-manifest');
  }
  const result = parseAgentPluginPackage({ market: 'agent-plugins', files });
  if (!result.ok) return reject('invalid-standard-package');
  const pkg = result.pkg;
  if (
    pkg.schemaConformant !== true ||
    'extensions' in pkg.originalManifest ||
    pkg.skills.length === 0 ||
    pkg.servers.length ||
    pkg.diagnostics.some((item) => item.layer !== 'admission')
  )
    reject('unsupported-manifest-or-component');
  for (const skill of pkg.skills) {
    if (
      Object.keys(skill.metadata).some((key) => !['name', 'description', 'license'].includes(key))
    )
      reject('unsupported-skill-metadata');
  }
  const paths = new Set(files.map((file) => file.path));
  for (const [path, text] of texts) {
    if (path === 'plugin.json') continue;
    // This initial grammar supports inline Markdown links and explicit backtick file references.
    if (/\][ \t]*\[|^[ \t]*\[[^\]\r\n]{1,240}\]:|<[ \t]*[a-z]/im.test(text))
      reject('unsupported-reference-syntax');
    const references: string[] = [];
    let offset = 0;
    while ((offset = text.indexOf('](', offset)) !== -1) {
      const window = text.slice(offset + 2, offset + 514);
      const end = window.indexOf(')');
      if (end < 1 || references.length >= 1024) reject('unsupported-reference-syntax');
      references.push(window.slice(0, end));
      offset += end + 3;
    }
    references.push(
      ...[...text.matchAll(/`([^`\r\n]{1,240}\.(?:md|txt|sh|js|py|json))`/g)].map(
        (match) => match[1]!
      )
    );
    for (const reference of references) {
      if (/^https?:\/\//.test(reference) || reference.startsWith('#')) continue;
      if (!/^[A-Za-z0-9_.\-/]+(?:#[A-Za-z0-9_.-]+)?$/.test(reference) || reference.startsWith('/'))
        reject('unsupported-reference');
      const resolved = posix.normalize(posix.join(posix.dirname(path), reference.split('#')[0]!));
      if (resolved.startsWith('../') || !paths.has(resolved)) reject('missing-reference');
    }
  }
}
