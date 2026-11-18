import { documentAssetLocalization, localizedAssetField } from '@keeco/contracts';
import { z } from 'zod';
import { parseAgentSkill } from '@keeco/imports';
import type { StandardPackageSupply, StandardRevision } from '@keeco/plugin-platform';
import {
  officeManagement,
  officeSkillDefinitions,
  OPERATIONS
} from '@keeco/plugins/builtin/office';
import { meetingSkillDefinitions } from '@keeco/plugins/builtin/meeting';
import { sessionCommandDefinitions } from '@keeco/plugins/builtin/session-commands';
import type { HostBundle } from './builtin-bundles.js';
import { bundledPluginDocumentation } from './bundled-plugin-documentation.js';
import { bundledPluginMetadata } from './bundled-plugin-metadata.js';
import { bundledPluginEnglish } from './bundled-plugin-translations.js';
import { sessionCommandSupply } from './session-command-plugins.js';

const commands = sessionCommandDefinitions.map((definition) => ({
  definition,
  supply: sessionCommandSupply(definition)
}));

function skillPresentation(
  skill: (typeof officeSkillDefinitions)[number] | (typeof meetingSkillDefinitions)[number]
) {
  const field = (name: string) =>
    Object.fromEntries(
      ['zh-CN', 'en'].map((lang) => [lang, localizedAssetField(skill, name, lang)])
    );
  return {
    key: skill.key,
    linkComponent: skill.key,
    slug: skill.slug,
    name: field('name'),
    summary: field('description'),
    instruction: skill.instruction
  };
}
const officeContents = {
  tools: OPERATIONS,
  skills: officeSkillDefinitions.map(skillPresentation),
  templateLibrary: officeManagement.href
};
const meetingContents = {
  tools: [],
  skills: meetingSkillDefinitions.map(skillPresentation),
  templateLibrary: undefined
};

function bundledContents(files: StandardPackageSupply['files'], hostKey?: string) {
  if (hostKey === 'documents') return officeContents;
  if (hostKey === 'meeting') return meetingContents;
  const skills = files.flatMap((file) => {
    const key = /^skills\/([^/]+)\/SKILL\.md$/.exec(file.path)?.[1];
    if (!key) return [];
    try {
      const parsed = parseAgentSkill(file.content, key);
      const skill = documentAssetLocalization(parsed.metadata);
      const field = (name: string) =>
        Object.fromEntries(
          ['zh-CN', 'en'].map((lang) => [lang, localizedAssetField(skill, name, lang)])
        );
      return [
        {
          key,
          name: field('name'),
          summary: field('description'),
          instruction: parsed.body,
          linkComponent: 'skill:' + key
        }
      ];
    } catch {
      // A documentation file with the same name need not be an Agent Skill.
      return [];
    }
  });
  return skills.length ? { skills, tools: [], templateLibrary: undefined } : undefined;
}

const localizedFeatureText = z.object({
  'zh-CN': z.string().min(1).max(4096),
  en: z.string().min(1).max(4096)
});
const featureDeclaration = z
  .array(
    z.object({
      key: z.string().min(1).max(2048),
      name: localizedFeatureText,
      summary: localizedFeatureText
    })
  )
  .max(256);

// npm Bundles and Agent Plugins both carry their author-supplied tags in keywords.
export function pluginPackageTags(manifest: Record<string, unknown>): string[] {
  const keywords = manifest['keywords'];
  if (!Array.isArray(keywords)) return [];
  return [
    ...new Set(
      keywords.flatMap((keyword) =>
        typeof keyword === 'string' && keyword.trim() ? [keyword.trim()] : []
      )
    )
  ];
}

/** Display only public manifest fields. A package name alone never identifies a shipped plugin. */
export function standardPluginCatalogEntry(
  revision: Pick<
    StandardPackageSupply,
    'packageKey' | 'digest' | 'originalManifest' | 'components'
  > &
    Partial<Pick<StandardRevision, 'assets'>>,
  bundles: readonly HostBundle[],
  shippedPackage?: StandardPackageSupply
) {
  const matches = (supply: StandardPackageSupply) =>
    supply.packageKey === revision.packageKey && supply.digest === revision.digest;
  const host = bundles.find((bundle) => matches(bundle.supply));
  const command = commands.find((row) => matches(row.supply))?.definition;
  const hostKey = host?.supply.packageKey.replace(/^@keeco\/bundle-/, '');
  const files =
    host?.supply.files ??
    (shippedPackage && matches(shippedPackage) ? shippedPackage.files : undefined);
  const contents = files && bundledContents(files, hostKey);
  const manifest = revision.originalManifest;
  const localized = documentAssetLocalization(manifest);
  const tags = pluginPackageTags(manifest);
  const metadata = manifest['keeco'];
  const generatedBy =
    metadata &&
    typeof metadata === 'object' &&
    'generatedBy' in metadata &&
    typeof metadata.generatedBy === 'string'
      ? metadata.generatedBy
      : undefined;
  const author = manifest['author'];
  const publisher =
    host || command
      ? 'KeeCo'
      : typeof author === 'string'
        ? author
        : author &&
            typeof author === 'object' &&
            'name' in author &&
            typeof author.name === 'string'
          ? author.name
          : undefined;
  const bundledFeatures = (host?.entries ?? []).flatMap((entry) => {
    const key = String(entry.id).replace(/^keeco-/, '');
    const meta = bundledPluginMetadata.get(key);
    if (!meta) return [];
    const english = bundledPluginEnglish[key];
    return [
      {
        key,
        name: { 'zh-CN': meta.name, en: english?.[0] ?? meta.name },
        summary: { 'zh-CN': meta.summary, en: english?.[1] ?? meta.summary }
      }
    ];
  });
  const declaredFeatures =
    !host &&
    generatedBy === 'Klein' &&
    metadata &&
    typeof metadata === 'object' &&
    'features' in metadata
      ? featureDeclaration.safeParse(metadata.features)
      : undefined;
  const features = declaredFeatures?.success ? declaredFeatures.data : bundledFeatures;
  const field = (name: string, fallback = '') =>
    Object.fromEntries(
      ['zh-CN', 'en'].map((lang) => [
        lang,
        localizedAssetField(command ?? localized, name, lang, fallback)
      ])
    );
  const packageLabel = hostKey === 'data' ? features[0]?.name['zh-CN'] : undefined;
  const declared = manifest['description'];
  const hostTitle =
    packageLabel ?? (typeof declared === 'string' ? declared : features[0]?.name['zh-CN']);
  const importedName = field('name', revision.packageKey);
  // Quick-added MCPs store the owner's label in description and use an opaque package key.
  const customConnector =
    /^custom-mcp-[a-f0-9]{40}$/.test(revision.packageKey) &&
    revision.components.length === 1 &&
    revision.components[0]?.kind === 'mcp-server';
  const labelOnly =
    !host &&
    importedName['zh-CN'] === revision.packageKey &&
    typeof declared === 'string' &&
    declared.trim().length > 0 &&
    (customConnector ||
      (declared.length <= 12 && revision.components.some((c) => c.kind === 'bundle-host')));
  return {
    ...(tags.length ? { tags } : {}),
    ...(generatedBy ? { generatedBy } : {}),
    ...(contents ? { contents } : {}),
    ...(hostKey === 'feishu' ? { documentationFiles: bundledPluginDocumentation('feishu') } : {}),
    ...(hostKey === 'appweave' || hostKey === 'klein'
      ? {
          documentationFiles: host!.supply.files
            .filter(
              (file) =>
                file.path ===
                (hostKey === 'klein' ? 'skills/klein-compile/SKILL.md' : 'skills/appweave/SKILL.md')
            )
            .map((file) => ({
              path: file.path,
              title: hostKey === 'klein' ? '编译和安装网站插件' : '织语使用指南',
              content: new TextDecoder().decode(file.content),
              digest: file.digest
            }))
        }
      : {}),
    ...(hostKey ? { hostKey } : {}),
    ...(command ? { command: command.command } : {}),
    ...(publisher ? { publisher } : {}),
    name:
      hostKey === 'documents'
        ? 'KeeCo-Office'
        : host
          ? { 'zh-CN': hostTitle ?? hostKey, en: features[0]?.name.en ?? hostKey }
          : labelOnly
            ? declared
            : importedName,
    summary: bundledFeatures[0]?.summary ?? (labelOnly ? '' : field('description')),
    features,
    components: revision.components.map(({ id, name, kind, descriptor, assetPaths }) => {
      if (kind !== 'agent-skill' && kind !== 'mcp-server') return { id, name, kind };
      const metadata = documentAssetLocalization(descriptor.metadata);
      const display = documentAssetLocalization(descriptor.display);
      const path = `skills/${name}/SKILL.md`;
      const asset =
        kind === 'agent-skill' &&
        assetPaths.includes(path) &&
        revision.assets?.find((file) => file.path === path);
      return {
        id,
        kind,
        name,
        displayName: Object.fromEntries(
          ['zh-CN', 'en'].map((language) => [
            language,
            localizedAssetField(display, 'name', language) ||
              localizedAssetField(metadata, 'name', language, name)
          ])
        ),
        summary: Object.fromEntries(
          ['zh-CN', 'en'].map((language) => [
            language,
            localizedAssetField(display, 'description', language) ||
              localizedAssetField(metadata, 'description', language)
          ])
        ),
        ...(asset ? { documentArtifactId: asset.artifactId } : {})
      };
    })
  };
}
