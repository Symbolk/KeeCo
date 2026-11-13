import { readFile, readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  parseAppPackage,
  parseAppDefinitionYaml,
  serializeAppDefinitionYaml,
  decodeAppPackageUpload,
  AppManifestError,
  AppPackageError
} from '@keeco/app-store';
import { builtInApplicationPackages } from '../packages/plugins/src/composition/application-packages.js';

const bytes = (value: string) => new TextEncoder().encode(value);
const fixture = (name = 'mcp') =>
  readFile(new URL(`./fixtures/app-definitions/${name}/app.yaml`, import.meta.url), 'utf8');

describe('app.yaml standard intake', () => {
  it('requires the exact root filename instead of detecting alternative formats', async () => {
    const yaml = await fixture();
    for (const path of ['app.yml', 'App.yaml', 'package/app.yaml', 'manifest.yaml']) {
      expect(() => parseAppPackage([{ path, bytes: bytes(yaml) }])).toThrowError(
        expect.objectContaining({ code: 'app_manifest_missing', path: 'app.yaml' })
      );
    }
  });

  it('retains exact source bytes and computes a deterministic package digest independent of file ordering', async () => {
    const yaml = await fixture();
    const files = [
      { path: 'app.yaml', bytes: bytes(yaml) },
      { path: 'README.md', bytes: bytes('Package documentation') }
    ];
    const parsed = parseAppPackage(files);
    expect(parsed.appYaml).toBe(yaml);
    expect(parsed.definition).toEqual(parseAppDefinitionYaml(yaml));
    expect(parsed.artifactDigest).toBe(parseAppPackage([...files].reverse()).artifactDigest);
    const changed = parseAppPackage([
      files[0]!,
      { ...files[1]!, bytes: bytes('Changed documentation') }
    ]);
    expect(changed.manifestDigest).toBe(parsed.manifestDigest);
    expect(changed.artifactDigest).not.toBe(parsed.artifactDigest);
    expect(
      parseAppPackage([{ path: 'app.yaml', bytes: bytes(yaml + '\n# source comment\n') }])
        .manifestDigest
    ).not.toBe(parsed.manifestDigest);
  });

  it('requires component and icon files to exist without importing executable bytes', async () => {
    const app = parseAppDefinitionYaml(await fixture('documents'));
    app.components = [{ key: 'documents', driver: 'plugin', entry: 'plugin/index.js' }];
    // Keep the existing references intact while changing only the implementation driver.
    const original = app.capabilities[0]!;
    if (original.kind === 'discovery') throw new Error('Unexpected fixture');
    original.implementation.component = 'documents';
    for (const entry of app.entrypoints)
      if (entry.action === 'open') entry.view.component = 'documents';
    app.meta.icon = { kind: 'package', path: 'assets/icon.svg' };
    const yaml = { path: 'app.yaml', bytes: bytes(serializeAppDefinitionYaml(app)) };
    expect(() => parseAppPackage([yaml])).toThrowError(
      expect.objectContaining({ code: 'app_package_reference_missing', path: 'plugin/index.js' })
    );
    const code = {
      path: 'plugin/index.js',
      bytes: bytes('throw new Error("Package parsing must never execute this file");')
    };
    expect(() => parseAppPackage([yaml, code])).toThrowError(
      expect.objectContaining({ path: 'assets/icon.svg' })
    );
    expect(
      parseAppPackage([yaml, code, { path: 'assets/icon.svg', bytes: bytes('<svg/>') }]).files
    ).toHaveLength(3);
  });

  it('rejects duplicate, cross-platform ambiguous and escaping paths', async () => {
    const yaml = { path: 'app.yaml', bytes: bytes(await fixture()) };
    for (const path of [
      'app.yaml',
      'APP.YAML',
      '../entry.js',
      'a/../entry.js',
      '/etc/passwd',
      'a\\b'
    ])
      expect(() => parseAppPackage([yaml, { path, bytes: bytes('data') }])).toThrow(
        AppPackageError
      );
  });

  it('rejects invalid UTF-8 and canonicalizes neither input encoding nor YAML', async () => {
    expect(() =>
      parseAppPackage([{ path: 'app.yaml', bytes: new Uint8Array([0xff, 0xfe, 0x00]) }])
    ).toThrow(AppPackageError);
    const yaml = '\ufeff' + (await fixture());
    expect(parseAppPackage([{ path: 'app.yaml', bytes: bytes(yaml) }]).appYaml).toBe(yaml);
  });

  it('reports useful YAML positions and schema field paths', async () => {
    const yaml = await fixture();
    try {
      parseAppDefinitionYaml(yaml + '\nkey: duplicate\n');
      throw new Error('Expected failure');
    } catch (error) {
      expect(error).toBeInstanceOf(AppManifestError);
      expect((error as AppManifestError).code).toBe('app_manifest_invalid_yaml');
      expect((error as AppManifestError).issues[0]?.line).toBeGreaterThan(1);
    }
    expect(() =>
      parseAppDefinitionYaml(yaml.replace('schemaVersion: 1', 'schemaVersion: 99'))
    ).toThrowError(expect.objectContaining({ code: 'app_manifest_unsupported_version' }));
    try {
      parseAppDefinitionYaml(yaml.replace('kind: external', 'kind: agent'));
      throw new Error('Expected failure');
    } catch (error) {
      expect((error as AppManifestError).issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: ['kind'] })])
      );
    }
  });

  it('rejects ambiguous base64 rather than silently changing uploaded bytes', async () => {
    const binary = Uint8Array.from({ length: 100003 }, (_, index) => index % 251);
    expect(
      decodeAppPackageUpload({
        files: [{ path: 'asset.bin', base64: Buffer.from(binary).toString('base64') }]
      })[0]?.bytes
    ).toEqual(binary);
    const yaml = await fixture();
    const encoded = Buffer.from(yaml).toString('base64');
    expect(
      parseAppPackage(decodeAppPackageUpload({ files: [{ path: 'app.yaml', base64: encoded }] }))
        .appYaml
    ).toBe(yaml);
    for (const base64 of ['Zg==junk', 'Zh==', '!!!', 'Zg==\n', '====', 'Zg=', '=AAA', 'A==='])
      expect(() => decodeAppPackageUpload({ files: [{ path: 'app.yaml', base64 }] })).toThrow(
        AppPackageError
      );
  });

  it('decodes large valid files without overflowing the regular-expression stack', () => {
    const content = Buffer.alloc(4 * 1024 * 1024, 97);
    const [file] = decodeAppPackageUpload({
      files: [{ path: 'asset.bin', base64: content.toString('base64') }]
    });
    expect(file?.bytes.byteLength).toBe(content.byteLength);
    expect(Buffer.compare(Buffer.from(file!.bytes), content)).toBe(0);
  });

  it('ships byte-identical app.yaml files through the portable bundle and shared parser', async () => {
    const directory = new URL('../packages/plugins/applications/', import.meta.url);
    const sources = new Map<string, string>();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const source = await readFile(new URL(`${entry.name}/app.yaml`, directory), 'utf8');
      const key = parseAppDefinitionYaml(source).key;
      expect(sources.has(key)).toBe(false);
      sources.set(key, source);
    }
    expect(builtInApplicationPackages()).toHaveLength(sources.size);
    for (const upload of builtInApplicationPackages()) {
      const parsed = parseAppPackage(decodeAppPackageUpload(upload));
      const source = sources.get(parsed.definition.key);
      expect(source).toBeDefined();
      expect(parsed.appYaml).toBe(source);
      expect(upload.files.some((file) => file.path === 'app.yaml')).toBe(true);
    }
  });
});
