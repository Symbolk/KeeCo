import { createHash } from 'node:crypto';
import ts from 'typescript';
import { satisfies, valid, validRange } from 'semver';
import {
  parsePluginPackageMetadata,
  pluginPackageNameSchema,
  pluginPackagePathSchema,
  type PluginCompatibilityFinding,
  type PluginTargetHost
} from '@keeco/contracts';
import { parsePatchDocument } from '@keeco/harness';

export const DSH_ADAPTER_VERSION = 'keeco-dsh-host/1';
export const DSH_CONTRACT_VERSION = '0.2.2-rc.3';
/** This is an import contract table, never an upstream runtime dependency. */
const contracts = [
  {
    dsh: '@deepseek-ai/cordis',
    keeco: '@keeco/cordis',
    dshVersion: '4.1.0',
    exports: ['Context', 'Service']
  },
  {
    dsh: '@deepseek-ai/dsh-tools',
    keeco: '@keeco/harness/runtime/tools',
    dshVersion: DSH_CONTRACT_VERSION,
    exports: ['defineTool']
  }
] as const;

export interface HostTargetInput {
  readonly files: readonly { path: string; content: Uint8Array }[];
  readonly target: PluginTargetHost;
  /** Adapted bytes get a different coordinate from the source release. */
  readonly name: string;
  readonly version: string;
}
export interface HostTargetResult {
  readonly files: readonly { path: string; content: Uint8Array }[];
  readonly findings: readonly PluginCompatibilityFinding[];
  readonly sourceDigest: string;
  readonly targetDigest: string | null;
  readonly adapterVersion: string;
}
export function pluginTargetDigest(
  files: readonly { path: string; content: Uint8Array }[]
): string {
  return `sha256:${createHash('sha256')
    .update(
      JSON.stringify(
        [...files]
          .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
          .map((file) => [file.path, createHash('sha256').update(file.content).digest('hex')])
      )
    )
    .digest('hex')}`;
}

/** Build a separate target without evaluating source code or installing either host kernel.
 * Only the contracts below are portable. An unrecognized host dependency is a porting task. */
export function buildHostPluginTarget(input: HostTargetInput): HostTargetResult {
  pluginPackageNameSchema.parse(input.name);
  if (!/^\d/.test(input.version) || valid(input.version) === null)
    throw new Error('Target requires an exact SemVer');
  const source = new Map<string, Uint8Array>();
  for (const file of input.files) {
    if (pluginPackagePathSchema.parse(file.path) !== file.path || source.has(file.path))
      throw new Error('Target input contains a duplicate or non-normalized path');
    if (file.path === 'node_modules' || file.path.startsWith('node_modules/'))
      throw new Error('Target input cannot contain embedded dependencies');
    source.set(file.path, Uint8Array.from(file.content));
  }
  const manifestBytes = source.get('package.json');
  if (!manifestBytes) throw new Error('Target input is missing package.json');
  const manifest = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes)
  ) as Record<string, unknown>;
  const metadata = parsePluginPackageMetadata(manifest);
  if (!metadata.name || !metadata.version || !metadata.runtime?.bundle)
    throw new Error('Target input requires a named, versioned Bundle');
  const sourceName = metadata.name;
  if (metadata.name === input.name)
    throw new Error('Adapted target must use a distinct package coordinate');
  const findings: PluginCompatibilityFinding[] = [];
  const refuse = (path: string, code: string, message: string) =>
    findings.push({ path, code, message, severity: 'error' });
  const engines = manifest['engines'] as Record<string, unknown> | undefined;
  if (
    engines?.['dsh'] !== undefined &&
    (typeof engines['dsh'] !== 'string' ||
      !validRange(engines['dsh']) ||
      !satisfies(DSH_CONTRACT_VERSION, engines['dsh'], { includePrerelease: true }))
  )
    refuse(
      'package.json/engines/dsh',
      'host-version-incompatible',
      'The declared DSH version range does not include the tested adapter contract'
    );
  const output = new Map(source);
  const usedPeers = new Map<string, string>();
  const targetPrefix = input.target === 'keeco' ? '@deepseek-ai/' : '@keeco/';
  const mapSpecifier = (specifier: string, path: string, imports?: readonly string[]) => {
    if (specifier === sourceName || specifier.startsWith(`${sourceName}/`))
      return input.name + specifier.slice(sourceName.length);
    const contract = contracts.find(
      (item) => item[input.target === 'keeco' ? 'dsh' : 'keeco'] === specifier
    );
    if (contract) {
      if (
        !imports ||
        imports.some((name) => !(contract.exports as readonly string[]).includes(name))
      )
        refuse(
          path,
          'host-api-unsupported',
          `Unsupported import from ${specifier}; supported exports: ${contract.exports.join(', ')}`
        );
      const destination = contract[input.target];
      const peer =
        input.target === 'keeco' && destination.startsWith('@keeco/harness/')
          ? '@keeco/harness'
          : destination;
      usedPeers.set(peer, input.target === 'keeco' ? '0.1.0' : contract.dshVersion);
      return destination;
    }
    if (specifier.startsWith(targetPrefix))
      refuse(path, 'host-service-needs-port', `No tested host contract for ${specifier}`);
    return specifier;
  };
  if (metadata.runtime.client)
    refuse(
      'package.json',
      'client-target-required',
      'This artifact requires the Client adapter in addition to its Host target'
    );
  if (metadata.runtime.profile)
    refuse(
      'package.json',
      'profile-target-required',
      'Export selected Bundle targets before exporting their Profile'
    );

  for (const [path, bytes] of source) {
    if (!/\.(?:[cm]?js|[cm]?ts)$/.test(path) || path.endsWith('.d.ts')) continue;
    const code = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const file = ts.createSourceFile(
      path,
      code,
      ts.ScriptTarget.Latest,
      true,
      /\.[cm]?ts$/.test(path) ? ts.ScriptKind.TS : ts.ScriptKind.JS
    );
    const edits: { start: number; end: number; text: string }[] = [];
    const replace = (node: ts.StringLiteralLike, names?: readonly string[]) => {
      const mapped = mapSpecifier(node.text, path, names);
      if (mapped !== node.text)
        edits.push({ start: node.getStart(file), end: node.end, text: JSON.stringify(mapped) });
    };
    const walk = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
        if (!node.importClause?.isTypeOnly) {
          const clause = node.importClause;
          const names =
            clause?.namedBindings && ts.isNamedImports(clause.namedBindings)
              ? clause.namedBindings.elements
                  .filter((item) => !item.isTypeOnly)
                  .map((item) => (item.propertyName ?? item.name).text)
              : undefined;
          replace(node.moduleSpecifier, clause?.name ? ['default', ...(names ?? [])] : names);
          if (['module', 'node:module', 'vm', 'node:vm'].includes(node.moduleSpecifier.text))
            refuse(
              path,
              'dynamic-host-resolution',
              'Host target cannot introduce an independent module resolver or evaluator'
            );
        }
      } else if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteralLike(node.moduleSpecifier) &&
        !node.isTypeOnly
      ) {
        replace(
          node.moduleSpecifier,
          node.exportClause && ts.isNamedExports(node.exportClause)
            ? node.exportClause.elements.map((item) => (item.propertyName ?? item.name).text)
            : undefined
        );
      } else if (ts.isCallExpression(node)) {
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          ts.isPropertyAccessExpression(node.expression.expression) &&
          node.expression.expression.name.text === 'tools' &&
          node.expression.name.text !== 'register'
        )
          refuse(
            path,
            'tool-service-method-unsupported',
            'Only tool registration is covered by Host contract 1'
          );
        if (
          node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) &&
            ['require', 'eval', 'Function'].includes(node.expression.text))
        ) {
          // Static ESM imports have a reviewable closed contract. Dynamic host
          // lookup and CJS require need an explicit additional adapter.
          refuse(
            path,
            'dynamic-host-resolution',
            'Use static ESM imports for this target contract'
          );
        }
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'register' &&
          ts.isPropertyAccessExpression(node.expression.expression) &&
          node.expression.expression.name.text === 'tools' &&
          node.arguments.length !== 1
        )
          refuse(
            path,
            'tool-registration-options',
            'Conditional DSH tool registration is not covered by Host contract 1'
          );
      } else if (
        ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'Function'
      ) {
        refuse(
          path,
          'dynamic-host-resolution',
          'Generated module code is not covered by this target contract'
        );
      }
      ts.forEachChild(node, walk);
    };
    walk(file);
    let transformed = code;
    for (const edit of edits.sort((a, b) => b.start - a.start))
      transformed = transformed.slice(0, edit.start) + edit.text + transformed.slice(edit.end);
    // Strip TypeScript declarations without evaluating plugins or their build scripts.
    if (/\.[cm]?ts$/.test(path)) {
      refuse(
        path,
        'build-required',
        'Publish JavaScript before target adaptation; source build approval is separate'
      );
      continue;
    }
    output.set(path, Buffer.from(transformed));
  }

  for (const path of metadata.runtime.bundle.patch) {
    const bytes = source.get(path);
    if (!bytes) {
      refuse(path, 'missing-patch', 'Declared Bundle patch is missing');
      continue;
    }
    try {
      const patches = parsePatchDocument(new TextDecoder().decode(bytes), path, false);
      const visit = (value: unknown) => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) {
          value.forEach(visit);
          return;
        }
        const row = value as Record<string, unknown>;
        if (typeof row.name === 'string') row.name = mapSpecifier(row.name, path);
        if (Array.isArray(row.insert)) visit(row.insert);
        if (row.group === true && Array.isArray(row.config)) visit(row.config);
      };
      visit(patches);
      output.set(path, Buffer.from(JSON.stringify(patches, null, 2) + '\n'));
    } catch (error) {
      refuse(
        path,
        'patch-needs-port',
        error instanceof Error ? error.message : 'Invalid Bundle patch'
      );
    }
  }

  // Host packages are peers supplied by the selected host, never bundled implementations.
  const dependencies: Record<string, unknown> = {};
  const optionalDependencies: Record<string, unknown> = {};
  const peers: Record<string, unknown> = {};
  for (const [field, destination] of [
    ['dependencies', dependencies],
    ['peerDependencies', peers],
    ['optionalDependencies', optionalDependencies]
  ] as const) {
    const values = manifest[field];
    if (values === undefined) continue;
    if (!values || typeof values !== 'object' || Array.isArray(values))
      throw new Error(`Invalid ${field}`);
    for (const [name, range] of Object.entries(values)) {
      const contract = contracts.find(
        (item) =>
          item[input.target === 'keeco' ? 'dsh' : 'keeco'] === name ||
          (input.target === 'dsh' && name === '@keeco/harness' && item.keeco.startsWith(`${name}/`))
      );
      if (contract) {
        const testedVersion = input.target === 'keeco' ? contract.dshVersion : '0.1.0';
        if (
          typeof range !== 'string' ||
          !validRange(range) ||
          !satisfies(testedVersion, range, { includePrerelease: true })
        )
          refuse(
            `package.json/${field}/${name}`,
            'host-version-incompatible',
            `The declared range does not include tested ${name}@${testedVersion}`
          );
        const destination = contract[input.target];
        usedPeers.set(
          input.target === 'keeco' && destination.startsWith('@keeco/harness/')
            ? '@keeco/harness'
            : destination,
          input.target === 'keeco' ? '0.1.0' : contract.dshVersion
        );
        continue;
      }
      if (name.startsWith(targetPrefix))
        refuse(
          `package.json/${field}/${name}`,
          'host-dependency-needs-port',
          `No target dependency contract for ${name}`
        );
      else destination[name] = range;
    }
  }
  Object.assign(peers, Object.fromEntries(usedPeers));
  const target: Record<string, unknown> = {
    ...manifest,
    name: input.name,
    version: input.version,
    dependencies,
    optionalDependencies,
    peerDependencies: peers
  };
  delete target['scripts'];
  delete target['devDependencies'];
  delete target['peerDependenciesMeta'];
  delete target['dsh'];
  delete target['keeco'];
  if (engines) {
    const targetEngines = { ...engines };
    if (input.target === 'keeco') delete targetEngines['dsh'];
    else targetEngines['dsh'] = DSH_CONTRACT_VERSION;
    target['engines'] = targetEngines;
  }
  if (input.target === 'keeco') target['keeco'] = { runtime: metadata.runtime };
  else target['dsh'] = { bundle: metadata.runtime.bundle };
  const sourceDigest = pluginTargetDigest(input.files);
  target['keecoTarget'] = {
    adapterVersion: DSH_ADAPTER_VERSION,
    contractVersion: DSH_CONTRACT_VERSION,
    source: { name: metadata.name, version: metadata.version, digest: sourceDigest },
    target: input.target
  };
  output.set('package.json', Buffer.from(JSON.stringify(target, null, 2) + '\n'));
  const files = [...output].map(([path, content]) => ({ path, content }));
  return {
    files: findings.length ? [] : files,
    findings,
    sourceDigest,
    targetDigest: findings.length ? null : pluginTargetDigest(files),
    adapterVersion: DSH_ADAPTER_VERSION
  };
}
