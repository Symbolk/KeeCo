import { LineCounter, parseDocument, stringify } from 'yaml';
import { appDefinitionSchema, type AppDefinition } from '@keeco/contracts';

const MAX_MANIFEST_BYTES = 1024 * 1024;

export interface AppManifestIssue {
  path: (string | number)[];
  message: string;
  line?: number;
  column?: number;
}
export class AppManifestError extends Error {
  constructor(
    readonly code:
      | 'app_manifest_too_large'
      | 'app_manifest_invalid_yaml'
      | 'app_manifest_invalid'
      | 'app_manifest_unsupported_version',
    readonly issues: AppManifestIssue[]
  ) {
    super(issues[0]?.message ?? code);
    this.name = 'AppManifestError';
  }
}

/** Parse declarative package bytes only. No filesystem access, imports, or connection creation. */
export function parseAppDefinitionYaml(source: string): AppDefinition {
  if (new TextEncoder().encode(source).byteLength > MAX_MANIFEST_BYTES)
    throw new AppManifestError('app_manifest_too_large', [
      { path: [], message: 'app.yaml exceeds 1 MiB' }
    ]);
  const lineCounter = new LineCounter();
  const document = parseDocument(source, {
    version: '1.2',
    uniqueKeys: true,
    strict: true,
    lineCounter
  });
  if (document.errors.length || document.warnings.length)
    throw new AppManifestError(
      'app_manifest_invalid_yaml',
      [...document.errors, ...document.warnings].map((error) => {
        const position = lineCounter.linePos(error.pos[0]);
        return { path: [], message: error.message, line: position.line, column: position.col };
      })
    );
  // A YAML directive can override the parser default. Do not let packages change
  // scalar semantics (for example YAML 1.1 interprets "yes" as a boolean).
  if (document.directives?.yaml.version !== '1.2')
    throw new AppManifestError('app_manifest_invalid_yaml', [
      { path: [], message: 'app.yaml requires YAML 1.2' }
    ]);
  let value: unknown;
  try {
    value = document.toJS({ maxAliasCount: 0 });
  } catch {
    throw new AppManifestError('app_manifest_invalid_yaml', [
      { path: [], message: 'app.yaml must not use aliases' }
    ]);
  }
  if (value && typeof value === 'object' && 'schemaVersion' in value && value.schemaVersion !== 1)
    throw new AppManifestError('app_manifest_unsupported_version', [
      { path: ['schemaVersion'], message: 'Unsupported app.yaml schemaVersion' }
    ]);
  const result = appDefinitionSchema.safeParse(value);
  if (!result.success)
    throw new AppManifestError(
      'app_manifest_invalid',
      result.error.issues.map((issue) => {
        const path = issue.path.map((part) => (typeof part === 'symbol' ? String(part) : part));
        let node: unknown;
        try {
          node = document.getIn(path, true);
        } catch {
          /* An invalid reference can point to a missing node. */
        }
        const offset =
          node && typeof node === 'object' && 'range' in node && Array.isArray(node.range)
            ? node.range[0]
            : undefined;
        const position = typeof offset === 'number' ? lineCounter.linePos(offset) : undefined;
        return {
          path,
          message: issue.message,
          ...(position ? { line: position.line, column: position.col } : {})
        };
      })
    );
  return result.data;
}

export function serializeAppDefinitionYaml(definition: AppDefinition): string {
  const source = stringify(appDefinitionSchema.parse(definition));
  if (new TextEncoder().encode(source).byteLength > MAX_MANIFEST_BYTES)
    throw new Error('Application definition exceeds 1 MiB');
  return source;
}
