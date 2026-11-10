import { z } from 'zod';
import type { AssetLocalization, AssetText } from './asset-localization.js';

const text = z.string();
const strings = z.array(text);
type Delivery = 'builtin-static' | 'remote' | 'container-managed' | 'deploy-authorized-local';
type Origin = 'first-party' | 'third-party';
type Distribution = 'bundled' | 'enterprise' | 'community';
type Protocol = 'http' | 'mcp' | 'builtin';
type ContextKind = 'public' | 'enterprise' | 'selector' | 'execution';

// v1 permits extension strings for classifications. The catalog emits the known values below.
const product = z.strictObject({
  sourceNamespace: text,
  packageKey: text,
  name: text,
  summary: text,
  publisher: text,
  publisherOrigin: text,
  distributionSource: text,
  delivery: text,
  sceneTags: strings,
  contracts: strings,
  documentation: text.optional(),
  icon: text.optional(),
  iconAlt: text.optional()
});
const release = z.strictObject({
  sourceNamespace: text,
  releaseId: text,
  releaseDigest: text,
  version: text,
  protocol: text,
  delivery: text,
  catalogOnly: z.boolean(),
  permissionSummary: strings,
  compatibility: z.strictObject({
    hostMin: text.optional(),
    sdkMin: text.optional(),
    platforms: strings.optional()
  }),
  publishedAt: text
});
const context = z.strictObject({
  kind: text,
  admission: text.optional(),
  installation: text.optional(),
  configuration: text.optional(),
  health: text.optional(),
  selected: z.boolean().optional()
});
const action = z.strictObject({
  code: text,
  executable: z.boolean(),
  blockers: strings,
  targetRef: text.optional(),
  expectedRevision: text.optional(),
  requiredInputs: strings.optional()
});

export const legacyPluginDisplaySchema = z
  .strictObject({
    schemaVersion: z.literal('tlaic.plugin.display/v1'),
    product,
    release: release.nullable(),
    context,
    actions: z.array(action)
  })
  .refine(
    (doc) =>
      (doc.release !== null && !doc.release.catalogOnly) ||
      !doc.actions.some((item) => item.code === 'install' && item.executable),
    'A catalog-only entry cannot install a plugin'
  );

type LegacyDisplay = z.infer<typeof legacyPluginDisplaySchema>;
export interface PluginCatalogDisplay {
  schemaVersion:
    | LegacyDisplay['schemaVersion']
    | 'keeco.plugin.display/v2'
    | 'keeco.plugin.display/v3'
    | 'keeco.plugin.display/v4';
  product: Omit<LegacyDisplay['product'], 'name' | 'summary'> &
    Omit<AssetLocalization, 'name' | 'summary'> & {
      name: AssetText;
      summary: AssetText;
      delivery: Delivery;
      distributionSource: Distribution;
      publisherOrigin: Origin;
    };
  release:
    | (NonNullable<LegacyDisplay['release']> & {
        protocol: Protocol;
        delivery: Delivery;
      })
    | null;
  context: LegacyDisplay['context'] & { kind: ContextKind };
  actions: LegacyDisplay['actions'];
}
