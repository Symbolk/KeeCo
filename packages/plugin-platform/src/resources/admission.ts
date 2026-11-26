import { sha256Hex } from '@keeco/contracts/sha256';
import {
  appStoreRequiredVersions,
  type AppStoreApplication,
  type AppStoreItem,
  type AppStoreOwner,
  type AppStoreVersion,
  type AppStoreManifest,
  type CapabilityOrigin
} from '@keeco/contracts';
import { AppStoreError, type AppStoreCatalog } from './catalog.js';

export interface AppStorePublicationBinding {
  owner: AppStoreOwner;
  itemId: string;
  versionId: string;
  artifactDigest: string;
  manifestDigest: string;
  closureDigest: string;
  graph: { itemId: string; versionId: string; artifactDigest: string; manifestDigest: string }[];
}
/** Returned only by a trusted provenance/scanning authority. Never accepted over HTTP.
 * References are opaque identifiers, not credential material or report bodies. */
export interface AppStorePublicationEvidence {
  reference: string;
  subject: AppStoreOwner;
  sourceIdentity: string;
  source: 'native-infrastructure' | 'developer-tool' | 'external';
  binding: AppStorePublicationBinding;
  policyVersion: string;
  issuedAt: string;
  expiresAt: string;
  revoked: boolean;
  containsThirdPartyExecutable: boolean;
  scan: {
    outcome: 'passed' | 'pending' | 'failed' | 'timeout' | 'unsupported';
    reference: string;
    rulesVersion: string;
    completedAt: string;
    closureDigest: string;
  } | null;
}
export interface AppStorePublicationVerifier {
  verify(binding: AppStorePublicationBinding): Promise<AppStorePublicationEvidence | null>;
}
export interface AppStoreAdmissionDecision {
  id: string;
  acceptedAt: string;
  evidence: AppStorePublicationEvidence;
}
export function appStoreDigest(value: unknown): string {
  return `sha256:${sha256Hex(JSON.stringify(value))}`;
}
export function sameOwner(a: AppStoreOwner, b: AppStoreOwner): boolean {
  return a.kind === b.kind && a.id === b.id;
}
/** A store item on a shipped position is KeeCo's. What another owner shared is the enterprise's. */
export function storeItemOrigin(
  item: Pick<AppStoreItem, 'owner'>,
  viewer: AppStoreOwner,
  position: AppStoreApplication['position'] | undefined
): CapabilityOrigin {
  if (position === 'builtin' || position === 'os') return 'builtin';
  return sameOwner(item.owner, viewer) && item.owner.kind !== 'enterprise' ? 'user' : 'enterprise';
}
export function requiresInfrastructureAdmission(manifest: AppStoreManifest): boolean {
  return (
    manifest.systemEssential === true ||
    (manifest.schemaVersion === 2 &&
      (manifest.application.position === 'builtin' || manifest.application.position === 'os'))
  );
}
export async function publicationBinding(
  catalog: AppStoreCatalog,
  owner: AppStoreOwner,
  itemId: string,
  versionId: string
): Promise<AppStorePublicationBinding> {
  const graph: AppStorePublicationBinding['graph'] = [];
  const seen = new Map<string, string>(),
    active = new Set<string>();
  let root: AppStoreVersion | undefined;
  async function visit(id: string, vid: string): Promise<void> {
    if (active.has(id) || (seen.has(id) && seen.get(id) !== vid))
      throw new AppStoreError('app_store_dependency_invalid');
    if (seen.has(id)) return;
    if (graph.length >= 128) throw new AppStoreError('app_store_dependency_invalid');
    const item = await catalog.getItem(owner, id),
      version = await catalog.getVersion(owner, id, vid);
    if (!item || !version) throw new AppStoreError('app_store_not_found');
    if (version.revokedAt) throw new AppStoreError('app_store_version_revoked');
    if (
      id !== itemId &&
      (!item.head.versionId || !(await catalog.isVersionPublished(owner, id, vid)))
    )
      throw new AppStoreError('app_store_unpublished');
    if (id === itemId) root = version;
    seen.set(id, vid);
    active.add(id);
    graph.push({
      itemId: id,
      versionId: vid,
      artifactDigest: version.artifactDigest,
      manifestDigest: appStoreDigest(version.manifest)
    });
    for (const dep of appStoreRequiredVersions(version.manifest))
      await visit(dep.itemId, dep.versionId);
    active.delete(id);
  }
  await visit(itemId, versionId);
  graph.sort((a, b) => a.itemId.localeCompare(b.itemId));
  return {
    owner,
    itemId,
    versionId,
    artifactDigest: root!.artifactDigest,
    manifestDigest: appStoreDigest(root!.manifest),
    closureDigest: appStoreDigest(graph),
    graph
  };
}
export function validatePublicationEvidence(
  evidence: AppStorePublicationEvidence | null,
  binding: AppStorePublicationBinding,
  now: Date,
  systemEssential: boolean
): asserts evidence is AppStorePublicationEvidence {
  const invalid = () => {
    throw new AppStoreError('app_store_admission_denied');
  };
  if (
    !evidence ||
    evidence.revoked !== false ||
    !sameOwner(evidence.subject, binding.owner) ||
    JSON.stringify(evidence.binding) !== JSON.stringify(binding)
  )
    return invalid();
  const exactKeys = (value: object, keys: string[]) =>
    Object.keys(value).every((key) => keys.includes(key)) &&
    keys.every((key) => Object.hasOwn(value, key));
  if (
    !exactKeys(evidence, [
      'reference',
      'subject',
      'sourceIdentity',
      'source',
      'binding',
      'policyVersion',
      'issuedAt',
      'expiresAt',
      'revoked',
      'containsThirdPartyExecutable',
      'scan'
    ]) ||
    !exactKeys(evidence.subject, ['kind', 'id'])
  )
    return invalid();
  if (
    evidence.scan &&
    !exactKeys(evidence.scan, [
      'outcome',
      'reference',
      'rulesVersion',
      'completedAt',
      'closureDigest'
    ])
  )
    return invalid();
  const reference = (v: string) => typeof v === 'string' && /^[a-zA-Z0-9._:/-]{1,240}$/.test(v);
  if (
    !reference(evidence.reference) ||
    !reference(evidence.sourceIdentity) ||
    !reference(evidence.policyVersion)
  )
    return invalid();
  const issued = Date.parse(evidence.issuedAt),
    expiry = Date.parse(evidence.expiresAt);
  if (
    !Number.isFinite(issued) ||
    !Number.isFinite(expiry) ||
    issued > now.getTime() ||
    expiry <= now.getTime() ||
    expiry <= issued
  )
    return invalid();
  if (
    !['native-infrastructure', 'developer-tool', 'external'].includes(evidence.source) ||
    typeof evidence.containsThirdPartyExecutable !== 'boolean'
  )
    return invalid();
  if (systemEssential && evidence.source !== 'native-infrastructure') return invalid();
  if (
    evidence.scan &&
    (!reference(evidence.scan.reference) ||
      !reference(evidence.scan.rulesVersion) ||
      !Number.isFinite(Date.parse(evidence.scan.completedAt)) ||
      !['passed', 'pending', 'failed', 'timeout', 'unsupported'].includes(evidence.scan.outcome) ||
      evidence.scan.closureDigest !== binding.closureDigest)
  )
    return invalid();
  if (evidence.source === 'external' || evidence.containsThirdPartyExecutable) {
    const scan = evidence.scan;
    if (
      !scan ||
      scan.outcome !== 'passed' ||
      !reference(scan.reference) ||
      !reference(scan.rulesVersion) ||
      scan.closureDigest !== binding.closureDigest ||
      !Number.isFinite(Date.parse(scan.completedAt)) ||
      Date.parse(scan.completedAt) > issued
    )
      return invalid();
  }
}
