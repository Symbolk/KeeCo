import { readFileSync } from 'node:fs';
import { keecoCreationKinds, parseResourceIcon, type KeeCoCreationKind } from '@keeco/contracts';
import { importManifestPackage } from '@keeco/imports';
import { parseManifest } from '@keeco/imports/manifest';
import { assembleManifestPackage } from '@keeco/imports/manifest-assembly';
import { z } from 'zod';

const directory = new URL('../../../packages/plugins/src/modules/authoring/', import.meta.url);
const source = readFileSync(new URL('keeco.yaml', directory));
const manifest = parseManifest(source.toString('utf8'));
const paths = new Set(
  [...manifest.resources.values()].flatMap(({ metadata, spec }) => {
    const icon = parseResourceIcon(metadata.icon);
    return [...(spec.path ? [spec.path] : []), ...(icon && 'path' in icon ? [icon.path] : [])];
  })
);
const files = [
  { path: 'keeco.yaml', content: source },
  ...[...paths].map((path) => ({ path, content: readFileSync(new URL('./' + path, directory)) }))
];

export const creationPackage = importManifestPackage(files).supply;
const assembly = assembleManifestPackage(files);
const modeSchema = z.enum(['create', 'optimize']);
type Mode = z.infer<typeof modeSchema>;
const kindSchema = z.enum(keecoCreationKinds);
const declarations = [...assembly.parts].flatMap(([key, part]) => {
  const declaredKind = part.resource.metadata.labels?.['keeco.dev/creation-kind'];
  const declaredMode = part.resource.metadata.labels?.['keeco.dev/creation-mode'];
  if (declaredKind === undefined && declaredMode === undefined) return [];
  if (part.owner !== assembly.root || part.asset.kind !== 'Skill' || !part.asset.skill.body.trim())
    throw Error(key + ' must be a bundled creation skill with instructions');
  const kind = kindSchema.parse(declaredKind);
  const mode = modeSchema.parse(declaredMode);
  return [[kind + ':' + mode, { key, instructions: part.asset.skill.body }] as const];
});
const skills = new Map(declarations);
if (
  skills.size !== declarations.length ||
  skills.size !== keecoCreationKinds.length * modeSchema.options.length
)
  throw Error('KeeCo-Creation requires a distinct skill for each resource and operation');

function sharedSkill(name: string) {
  const part = assembly.parts.get('Skill/' + name);
  if (part?.owner !== assembly.root || part.asset.kind !== 'Skill' || !part.asset.skill.body.trim())
    throw Error('Missing bundled creation skill: ' + name);
  return part.asset.skill.body;
}

const commonGuidance = sharedSkill('keeco-creation');
const packageGuidance = sharedSkill('keeco-package-assembly');

export function creationGuidance(input: {
  kind: KeeCoCreationKind;
  packageKind: KeeCoCreationKind;
  mode: Mode;
}) {
  const skill = skills.get(input.kind + ':' + input.mode)!;
  return {
    key: skill.key,
    instructions: [
      skill.instructions,
      commonGuidance,
      ...(input.packageKind === 'Plugin' ? [packageGuidance] : [])
    ]
  };
}
