import {
  keecoCreationKinds,
  localizedAssetField,
  type KeeCoCreationFile,
  type KeeCoCreationMemberTarget
} from '@keeco/contracts';
import { importManifestPackage } from '@keeco/imports';
import { assembleManifestPackage } from '@keeco/imports/manifest-assembly';
import { creatorDigest } from '@keeco/creator-runtime';
import { z } from 'zod';
import { inc } from 'semver';
import { isScalar, parseAllDocuments } from 'yaml';

export const creationKind = z.enum(keecoCreationKinds);
export const creationFiles = z
  .array(z.strictObject({ path: z.string().min(1).max(512), text: z.string().max(250_000) }))
  .min(1)
  .max(64)
  .refine(
    (files) => files.reduce((size, file) => size + Buffer.byteLength(file.text), 0) <= 750_000,
    '候选包超过会话创作支持的文本文件容量'
  );

export function inspectCreationCandidate(
  kind: z.infer<typeof creationKind>,
  files: KeeCoCreationFile[]
) {
  const ordered = [...creationFiles.parse(files)].sort((a, b) => a.path.localeCompare(b.path));
  const bytes = ordered.map(({ path, text }) => ({ path, content: Buffer.from(text) }));
  const assembly = assembleManifestPackage(bytes, { generateBundlePatch: true });
  if (assembly.resource.kind !== kind) throw Error('keeco.yaml 的根资源类型与创作对象不一致。');
  const version = assembly.resource.metadata.version;
  if (!version) throw Error('请在 keeco.yaml 的 metadata.version 声明发行版本。');
  const { supply } = importManifestPackage(bytes, [], { generateBundlePatch: true });
  const root = assembly.parts.get(assembly.root)!;
  return {
    kind,
    key: assembly.root,
    title: localizedAssetField(root.display, 'name', 'zh-CN') || root.resource.metadata.name,
    version,
    files: ordered,
    supply,
    root,
    assembly,
    members: [...assembly.parts].map(([key, { resource, display, owner, uses }]) => ({
      key,
      owner,
      title: localizedAssetField(display, 'name', 'zh-CN') || resource.metadata.name,
      kind: resource.kind,
      uses: uses.map(({ target }) => target)
    })),
    operations: [...assembly.parts.values()].flatMap(({ resource }) =>
      Object.keys(resource.spec.operations ?? {})
    ),
    dependencies: Object.keys(assembly.resource.spec.dependencies ?? {}),
    permissions: [...assembly.parts.values()].flatMap(({ resource, asset }) => [
      ...Object.keys(resource.spec.permissions ?? {}),
      ...('contract' in asset && asset.contract
        ? asset.contract.capabilities.flatMap(({ permissions }) =>
            Array.isArray(permissions)
              ? permissions.map((permission) => JSON.stringify(permission))
              : []
          )
        : [])
    ])
  };
}

export function creationFileChanges(base: KeeCoCreationFile[], candidate: KeeCoCreationFile[]) {
  const before = new Map(base.map(({ path, text }) => [path, text]));
  const after = new Map(candidate.map(({ path, text }) => [path, text]));
  return [...new Set([...before.keys(), ...after.keys()])]
    .sort()
    .flatMap((path) =>
      before.get(path) === after.get(path)
        ? []
        : [{ path, before: before.get(path) ?? null, after: after.get(path) ?? null }]
    );
}

/** Replace only the root version scalar, retaining other documents and source formatting. */
export function advanceCreationVersion(candidate: ReturnType<typeof inspectCreationCandidate>) {
  const root = candidate.root.resource;
  const manifest = candidate.files.find((file) => file.path === 'keeco.yaml')!;
  const document = parseAllDocuments(manifest.text).find(
    (doc) =>
      doc.get('kind') === root.kind &&
      doc.getIn(['metadata', 'name']) === root.metadata.name &&
      (doc.getIn(['metadata', 'namespace']) ?? 'default') === (root.metadata.namespace ?? 'default')
  );
  const scalar = document?.getIn(['metadata', 'version'], true);
  const next = inc(candidate.version, 'patch');
  if (!next || !isScalar(scalar) || !scalar.range)
    throw Error('无法更新根清单的发行版本，请检查 keeco.yaml。');
  const [start, end] = scalar.range;
  return candidate.files.map((file) =>
    file === manifest
      ? { ...file, text: file.text.slice(0, start) + next + file.text.slice(end) }
      : file
  );
}

export function creationReviewDigest(
  candidate: ReturnType<typeof inspectCreationCandidate>,
  baseId: string | null,
  baseFingerprint: string | null,
  sessionId: string | null,
  memberChange?: { fromId: string; target: KeeCoCreationMemberTarget; memberKey: string },
  brief?: string
) {
  return creatorDigest({
    schema: 'keeco.creation-review/v1',
    sessionId,
    kind: candidate.kind,
    baseId,
    baseFingerprint,
    files: candidate.files,
    deliverable: candidate.supply.digest,
    ...(memberChange ? { memberChange } : {}),
    ...(brief ? { brief } : {})
  });
}

/** Wrap an existing native resource without changing the bytes of its definition. */
export function nativeCreationFiles(input: {
  kind: 'Agent' | 'Skill' | 'Workflow';
  id: string;
  key?: string;
  name: string;
  description?: string;
  version: string;
  definition: unknown;
}): KeeCoCreationFile[] {
  const name =
    input.key && /^[a-z][a-z0-9-]{0,62}$/u.test(input.key)
      ? input.key
      : `${input.kind.toLowerCase()}-${input.id}`;
  const path =
    input.kind === 'Skill' ? `skills/${name}/SKILL.md` : `${input.kind.toLowerCase()}.json`;
  const title = JSON.stringify(input.name);
  const summary = JSON.stringify(input.description?.trim() || input.name);
  return [
    {
      path: 'keeco.yaml',
      text: `apiVersion: keeco.dev/v1alpha1\nkind: ${input.kind}\nmetadata:\n  name: ${name}\n  version: ${input.version}\n  title: ${title}\n  description: ${summary}\nspec:\n  path: ${path}\n`
    },
    {
      path,
      text:
        input.kind === 'Skill'
          ? `---\nname: ${name}\ndescription: ${summary}\n---\n\n${String(input.definition)}\n`
          : JSON.stringify(input.definition, null, 2) + '\n'
    }
  ];
}
