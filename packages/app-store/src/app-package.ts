import {
  APP_INSTRUCTION_MAX_BYTES,
  appPackagePathSchema,
  appPackageUploadSchema,
  type AppDefinition,
  type AppPackageUpload
} from '@keeco/contracts';
import { sha256Hex, sha256BytesHex } from '@keeco/contracts/sha256';
import { decodeBase64Text, encodeBase64Text } from '@keeco/contracts/base64';
import { parseAppDefinitionYaml } from './app-definition.js';
import { parseAgentSkill } from '@keeco/imports/agent-skill';

export const APP_MANIFEST_FILENAME = 'app.yaml';
export interface AppPackageFile {
  path: string;
  bytes: Uint8Array;
}
export type { AppPackageUpload } from '@keeco/contracts';
export interface ParsedAppPackage {
  appYaml: string;
  definition: AppDefinition;
  manifestDigest: string;
  artifactDigest: string;
  files: { path: string; size: number; digest: string }[];
}
export class AppPackageError extends Error {
  constructor(
    readonly code: 'app_package_invalid' | 'app_manifest_missing' | 'app_package_reference_missing',
    readonly path: string,
    message: string
  ) {
    super(message);
    this.name = 'AppPackageError';
  }
}
const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
const MAX_FILES = 4096;

/** Pure intake: locates app.yaml, parses it, validates references and seals the inventory.
 * Files come from an authorized artifact reader. This function never reads the host filesystem,
 * resolves credentials, imports code, connects a server or registers a capability. */
export function parseAppPackage(files: readonly AppPackageFile[]): ParsedAppPackage {
  if (!files.length || files.length > MAX_FILES)
    throw new AppPackageError('app_package_invalid', '', 'Invalid application package file count');
  const paths = new Map<string, Uint8Array>();
  const portablePaths = new Set<string>();
  let total = 0;
  for (const file of files) {
    if (!appPackagePathSchema.safeParse(file.path).success || !(file.bytes instanceof Uint8Array))
      throw new AppPackageError(
        'app_package_invalid',
        file.path,
        'Expected a regular package file with a relative path'
      );
    const portable = file.path.normalize('NFC').toLowerCase();
    if (portablePaths.has(portable))
      throw new AppPackageError(
        'app_package_invalid',
        file.path,
        'Duplicate or platform-ambiguous package path'
      );
    portablePaths.add(portable);
    total += file.bytes.byteLength;
    if (total > MAX_PACKAGE_BYTES)
      throw new AppPackageError(
        'app_package_invalid',
        file.path,
        'Application package exceeds 64 MiB'
      );
    paths.set(file.path, file.bytes);
  }
  const manifest = paths.get(APP_MANIFEST_FILENAME);
  if (!manifest)
    throw new AppPackageError(
      'app_manifest_missing',
      APP_MANIFEST_FILENAME,
      'Application packages require app.yaml at the package root'
    );
  let appYaml: string;
  try {
    appYaml = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(manifest);
  } catch {
    throw new AppPackageError(
      'app_package_invalid',
      APP_MANIFEST_FILENAME,
      'app.yaml must be valid UTF-8'
    );
  }
  const definition = parseAppDefinitionYaml(appYaml);
  const required = definition.components.flatMap((component) =>
    component.driver === 'skill' || component.driver === 'plugin' ? [component.entry] : []
  );
  if (definition.meta.icon?.kind === 'package') required.push(definition.meta.icon.path);
  if (definition.origin) required.push(definition.origin.manifest);
  for (const path of required)
    if (!paths.has(path))
      throw new AppPackageError(
        'app_package_reference_missing',
        path,
        'Referenced application package file is missing'
      );
  for (const component of definition.components) {
    if (component.driver !== 'skill') continue;
    const parts = component.entry.split('/');
    try {
      if (parts.length < 2 || parts.at(-1) !== 'SKILL.md')
        throw new Error('Skill entry must be <skill-name>/SKILL.md');
      if (paths.get(component.entry)!.byteLength > APP_INSTRUCTION_MAX_BYTES)
        throw new Error(
          'SKILL.md exceeds the 64 KiB instruction limit; move supporting content into references/'
        );
      parseAgentSkill(paths.get(component.entry)!, parts.at(-2)!, component.entry);
    } catch (error) {
      throw new AppPackageError(
        'app_package_invalid',
        component.entry,
        error instanceof Error ? error.message : 'Invalid Agent Skill'
      );
    }
  }
  const inventory = [...paths]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, bytes]) => ({
      path,
      size: bytes.byteLength,
      digest: `sha256:${sha256BytesHex(bytes)}`
    }));
  return {
    appYaml,
    definition,
    files: inventory,
    manifestDigest: `sha256:${sha256BytesHex(manifest)}`,
    artifactDigest: `sha256:${sha256Hex(JSON.stringify({ format: 'keeco-app-package-v1', files: inventory }))}`
  };
}

/** Strict transport decoder: base64 is only a byte envelope, never an alternative manifest. */
export function decodeAppPackageUpload(upload: AppPackageUpload): AppPackageFile[] {
  const parsed = appPackageUploadSchema.safeParse(upload);
  if (!parsed.success)
    throw new AppPackageError('app_package_invalid', '', 'Invalid application package envelope');
  upload = parsed.data;
  if (!Array.isArray(upload.files) || !upload.files.length || upload.files.length > MAX_FILES)
    throw new AppPackageError('app_package_invalid', '', 'Invalid application package file count');
  let total = 0;
  return upload.files.map(({ path, base64 }) => {
    total += base64.length;
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    if (
      total > Math.ceil(MAX_PACKAGE_BYTES / 3) * 4 ||
      base64.length % 4 !== 0 ||
      /[^A-Za-z0-9+/]/.test(base64.slice(0, base64.length - padding))
    )
      throw new AppPackageError(
        'app_package_invalid',
        path,
        'Invalid application file encoding or size'
      );
    const bytes = new Uint8Array((base64.length / 4) * 3 - padding);
    let offset = 0;
    // Bound intermediate allocations in the portable codec for large package files.
    for (let start = 0; start < base64.length; start += 32768) {
      const encoded = base64.slice(start, start + 32768);
      const chunk = decodeBase64Text(encoded);
      if (encodeBase64Text(chunk) !== encoded)
        throw new AppPackageError('app_package_invalid', path, 'Expected canonical base64');
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { path, bytes };
  });
}
