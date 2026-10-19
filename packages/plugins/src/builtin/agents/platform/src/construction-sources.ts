import {
  SOURCE_VERSIONS,
  artifactBuildPlanDigest,
  canonicalizeConversionReport,
  isValidDigest,
  marshalConstructionSource,
  validateConstructionSource,
  type ConstructionSource,
  type ConversionDiagnostic,
  type ResolutionItemSeed,
  type SourceConversion,
  type SourceKind
} from './construction.js';
import { AgentPlatformError } from './types.js';
import {
  AGENT_API_VERSION,
  AGENT_KIND,
  agentSpecSchema,
  canonicalizeSpec,
  validateAgentSpec,
  type AgentSpec
} from './spec.js';
import { createHash } from 'node:crypto';

/**
 * Construction source adapters (P12c batch 6, b-1), ported from the legacy Go
 * `integration/source/{common,native,git,oci,template}` packages. Conversion
 * is deterministic and pure: git/OCI sources convert the pinned in-envelope
 * manifest only — no repository fetch, registry pull, or daemon access ever
 * happens here (the isolated build stage is a BuildSandbox port concern).
 */

const MAX_SOURCE_BYTES = 1048576;

const URL_USERINFO_PATTERN = /[a-z][a-z0-9+.-]*:\/\/[^\s/@]+(?::[^\s/@]*)?@/i;
const SENSITIVE_ASSIGNMENT_PATTERN =
  /(?:^|[\n\r,;{(/[])\s*["']?(?:api[_-]?key|authorization|password|passwd|token|secret|cookie)["']?\s*[:=]\s*[^\n\r,;}\])]+/i;
const STABLE_CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]*$/;
const CONTROL_PATTERN = /\p{Cc}/u;

const invalidInput = (): never => {
  throw new AgentPlatformError('construction_source_invalid', 'source adapter input is invalid');
};

const sha256 = (body: string): string =>
  `sha256:${createHash('sha256').update(body, 'utf8').digest('hex')}`;

const hasControl = (value: string): boolean => CONTROL_PATTERN.test(value);

const unsafeText = (value: string): boolean =>
  SENSITIVE_ASSIGNMENT_PATTERN.test(value) || URL_USERINFO_PATTERN.test(value);

// ---------------------------------------------------------------------------
// Adapter-local sensitive scan (legacy common/normalize.go variant — differs
// deliberately from the domain-level scan: secret:// refs and numeric
// maxOutputTokens are allowed, unknown JSON is rejected)
// ---------------------------------------------------------------------------

function adapterContainsSensitiveMaterial(body: string): boolean {
  if (SENSITIVE_ASSIGNMENT_PATTERN.test(body)) return true;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return true;
  }
  return containsSensitiveValue(value);
}

const normalizeKey = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '');

const sensitiveKey = (value: string): boolean =>
  ['apikey', 'authorization', 'password', 'passwd', 'token', 'secret', 'cookie'].some((marker) =>
    value.includes(marker)
  );

function containsSensitiveValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsSensitiveValue);
  if (typeof value === 'string') return unsafeText(value);
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const normalized = normalizeKey(key);
      if (sensitiveKey(normalized)) {
        if (normalized === 'maxoutputtokens' && typeof child === 'number') continue;
        if (
          normalized === 'secretref' &&
          typeof child === 'string' &&
          child.startsWith('secret://') &&
          !hasControl(child) &&
          child.length <= 2048
        ) {
          continue;
        }
        if (typeof child !== 'string' || child.trim() !== '') return true;
      }
      if (containsSensitiveValue(child)) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Reference normalization
// ---------------------------------------------------------------------------

/** Legacy common.NormalizeRepositoryURL. */
export function normalizeRepositoryUrl(value: string): string {
  if (
    value !== value.trim() ||
    value === '' ||
    value.length > 2048 ||
    hasControl(value) ||
    URL_USERINFO_PATTERN.test(value)
  ) {
    invalidInput();
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return invalidInput();
  }
  if (
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    invalidInput();
  }
  const scheme = parsed.protocol.replace(':', '').toLowerCase();
  if (scheme !== 'http' && scheme !== 'https' && scheme !== 'ssh') invalidInput();
  let hostname = parsed.hostname.toLowerCase();
  if (hostname === '') invalidInput();
  let port = parsed.port;
  if ((scheme === 'https' && port === '443') || (scheme === 'http' && port === '80')) port = '';
  if (scheme === 'ssh' && port === '22') port = '';
  if (port !== '') hostname = `${hostname}:${port}`;
  const rawPath = parsed.pathname;
  if (rawPath.split('/').some((segment) => segment === '..')) invalidInput();
  // path.Clean equivalent: resolve . and duplicate slashes; parent segments
  // were rejected above.
  const segments = rawPath.split('/').filter((segment) => segment !== '' && segment !== '.');
  const cleanPath = segments.length === 0 ? '/' : `/${segments.join('/')}`;
  if (cleanPath === '.' || cleanPath === '/' || cleanPath.includes('..')) invalidInput();
  return `${scheme}://${hostname}${cleanPath === '/' ? '' : cleanPath}`;
}

/** distribution/reference ParseNormalizedNamed subset (lowercase, defaults). */
function normalizeNamed(name: string): { familiar: string; full: string } {
  const lowered = name.toLowerCase();
  if (lowered !== name || lowered === '') invalidInput();
  const parts = lowered.split('/');
  const first = parts.at(0) ?? '';
  const hasRegistry = first === 'localhost' || first.includes('.') || first.includes(':');
  const registry = hasRegistry ? first : 'docker.io';
  let pathParts = hasRegistry ? parts.slice(1) : parts;
  if (
    pathParts.length === 0 ||
    pathParts.some((part) => part === '' || part === '.' || part === '..')
  ) {
    invalidInput();
  }
  if (registry === 'docker.io' && pathParts.length === 1) pathParts = ['library', ...pathParts];
  const full = `${registry}/${pathParts.join('/')}`;
  // TrimNamed: strip docker.io and library/ defaults for the familiar form.
  let familiar: string;
  if (registry === 'docker.io') {
    familiar = pathParts.join('/');
    if (pathParts.at(0) === 'library' && pathParts.length === 2)
      familiar = pathParts[1] ?? familiar;
  } else {
    familiar = `${registry}/${pathParts.join('/')}`;
  }
  return { familiar, full };
}

/** Legacy common.ParseOCIReference: digest-qualified, tag-free, normalized. */
export function parseOciReference(value: string): { repository: string; digest: string } {
  if (
    value !== value.trim() ||
    value === '' ||
    value.length > 2048 ||
    hasControl(value) ||
    value.includes('://') ||
    URL_USERINFO_PATTERN.test(value) ||
    value.split('@').length - 1 !== 1
  ) {
    invalidInput();
  }
  const at = value.indexOf('@');
  const nameValue = value.slice(0, at);
  const digestValue = value.slice(at + 1);
  if (!isValidDigest(digestValue)) invalidInput();
  const nameTail = nameValue.slice(nameValue.lastIndexOf('/') + 1);
  if (nameTail.includes(':')) invalidInput();
  return { repository: normalizeNamed(nameValue).familiar, digest: digestValue };
}

/** Legacy common.NormalizeOCIReferenceIdentity. */
export function normalizeOciReferenceIdentity(value: string): {
  referenceIdentity: string;
  repositoryIdentity: string;
} {
  if (
    value !== value.trim() ||
    value === '' ||
    value.length > 2048 ||
    hasControl(value) ||
    value.includes('://') ||
    URL_USERINFO_PATTERN.test(value)
  ) {
    invalidInput();
  }
  const named = normalizeNamed(value.includes('@') ? value.slice(0, value.indexOf('@')) : value);
  const suffix = value.includes('@') ? value.slice(value.indexOf('@')) : '';
  return {
    referenceIdentity: `${named.full}${suffix}`,
    repositoryIdentity: named.familiar
  };
}

// ---------------------------------------------------------------------------
// Conversion builders (legacy common/normalize.go)
// ---------------------------------------------------------------------------

const EMPTY_AGENT_SPEC: AgentSpec = agentSpecSchema.parse({
  apiVersion: AGENT_API_VERSION,
  kind: AGENT_KIND,
  metadata: {}
});

const diagnosticKey = (value: ConversionDiagnostic): string =>
  [value.code, value.path, value.sourceElementId, value.message].join('\0');

function validResolutionSeed(item: ResolutionItemSeed): boolean {
  if (
    !STABLE_CODE_PATTERN.test(item.code) ||
    item.code.length > 128 ||
    item.path.trim() === '' ||
    item.path.length > 1024 ||
    item.sourceElementId.trim() === '' ||
    item.sourceElementId.length > 256 ||
    item.message.trim() === '' ||
    item.message.length > 1024
  ) {
    return false;
  }
  return [item.code, item.path, item.sourceElementId, item.message].every(
    (value) => value === value.trim() && !hasControl(value) && !unsafeText(value)
  );
}

const uniqueSorted = (values: readonly string[]): string[] => [...new Set(values)].sort();

function canonicalAdapterVersion(kind: SourceKind, version: string): boolean {
  return SOURCE_VERSIONS[kind] === version;
}

function buildConversion(
  adapterKind: SourceKind,
  adapterVersion: string,
  sourceRevision: string,
  sourceBytes: string,
  spec: AgentSpec,
  diagnostics: readonly ConversionDiagnostic[],
  items: readonly ResolutionItemSeed[],
  validCanonicalDigest: string
): SourceConversion {
  if (
    !canonicalAdapterVersion(adapterKind, adapterVersion) ||
    sourceRevision.trim() === '' ||
    sourceRevision !== sourceRevision.trim() ||
    sourceRevision.length > 2048 ||
    hasControl(sourceRevision) ||
    unsafeText(sourceRevision) ||
    sourceBytes.length > MAX_SOURCE_BYTES ||
    adapterContainsSensitiveMaterial(sourceBytes) ||
    URL_USERINFO_PATTERN.test(sourceBytes)
  ) {
    invalidInput();
  }
  const sortedDiagnostics = [...diagnostics].sort((a, b) =>
    diagnosticKey(a) < diagnosticKey(b) ? -1 : diagnosticKey(a) > diagnosticKey(b) ? 1 : 0
  );
  for (const item of items) {
    if (!validResolutionSeed(item)) invalidInput();
  }
  const sortedItems = [...items].sort((a, b) =>
    diagnosticKey(a) < diagnosticKey(b) ? -1 : diagnosticKey(a) > diagnosticKey(b) ? 1 : 0
  );
  const contentDigest = sha256(sourceBytes);
  const canonicalDigest = sortedItems.length === 0 ? validCanonicalDigest : '';
  const codes = uniqueSorted(sortedDiagnostics.map((diagnostic) => diagnostic.code));
  const provenanceDigest = sha256(
    [
      adapterKind,
      adapterVersion,
      sourceRevision,
      contentDigest,
      canonicalDigest,
      codes.join(',')
    ].join('\n')
  );
  const reportBase = {
    adapterKind,
    adapterVersion,
    transformations: [] as ConversionDiagnostic[],
    diagnostics: sortedDiagnostics
  };
  const report = { ...reportBase, digest: canonicalizeConversionReport(reportBase) };
  return {
    spec,
    provenance: {
      sourceRevision,
      provenanceDigest,
      contentDigest,
      diagnosticCodes: codes
    },
    report,
    resolutionItems: sortedItems,
    canonicalDigest
  };
}

/** Legacy common.BuildConversion (strict: spec must canonicalize). */
export function buildStrictConversion(
  adapterKind: SourceKind,
  adapterVersion: string,
  sourceRevision: string,
  sourceBytes: string,
  spec: AgentSpec,
  diagnostics: readonly ConversionDiagnostic[],
  items: readonly ResolutionItemSeed[]
): SourceConversion {
  const specCopy = agentSpecSchema.parse(JSON.parse(JSON.stringify(spec)));
  const canonical = canonicalizeSpec(specCopy);
  return buildConversion(
    adapterKind,
    adapterVersion,
    sourceRevision,
    sourceBytes,
    specCopy,
    diagnostics,
    items,
    canonical.digest
  );
}

/** Legacy common.BuildResolutionOnly: no spec, at least one item. */
export function buildResolutionOnly(
  adapterKind: SourceKind,
  adapterVersion: string,
  sourceRevision: string,
  sourceBytes: string,
  diagnostics: readonly ConversionDiagnostic[],
  items: readonly ResolutionItemSeed[]
): SourceConversion {
  if (items.length === 0) invalidInput();
  return buildConversion(
    adapterKind,
    adapterVersion,
    sourceRevision,
    sourceBytes,
    EMPTY_AGENT_SPEC,
    diagnostics,
    items,
    ''
  );
}

/**
 * Legacy common.BuildArtifactPending: preserves the exact native manifest
 * only for the automatic artifact supply-chain stage.
 */
export function buildArtifactPending(
  adapterKind: SourceKind,
  adapterVersion: string,
  sourceRevision: string,
  sourceBytes: string,
  spec: AgentSpec,
  items: readonly ResolutionItemSeed[]
): SourceConversion {
  if (
    (adapterKind !== 'git' && adapterKind !== 'oci') ||
    items.length !== 1 ||
    items.at(0)?.code !== 'artifact_supply_chain_pending' ||
    hasNonArtifactValidationIssue(spec)
  ) {
    invalidInput();
  }
  const specCopy = agentSpecSchema.parse(JSON.parse(JSON.stringify(spec)));
  return buildConversion(
    adapterKind,
    adapterVersion,
    sourceRevision,
    sourceBytes,
    specCopy,
    [],
    items,
    ''
  );
}

/** Legacy common.ValidateEnvelope. */
export function validateEnvelope(
  source: ConstructionSource,
  kind: SourceKind,
  version: string
): void {
  if (
    !canonicalAdapterVersion(kind, version) ||
    source.kind !== kind ||
    source.version !== version
  ) {
    invalidInput();
  }
  // Exactly one payload matching the kind is structural in the TS union;
  // re-run the domain validation + wire marshal for the sensitive gates.
  validateConstructionSource(source);
  const body = marshalConstructionSource(source);
  if (adapterContainsSensitiveMaterial(body) || URL_USERINFO_PATTERN.test(body)) invalidInput();
}

/** Legacy common.ValidateSpecIsolation. */
export function validateSpecIsolation(spec: AgentSpec, ...fragments: string[]): void {
  const lower = JSON.stringify(spec).toLowerCase();
  for (const raw of ['coze', 'bisheng', ...fragments]) {
    const fragment = raw.trim().toLowerCase();
    if (fragment !== '' && lower.includes(fragment)) invalidInput();
  }
}

/** Legacy common.HasNonArtifactValidationIssue. */
export function hasNonArtifactValidationIssue(spec: AgentSpec): boolean {
  const allowed = new Set<string>();
  spec.dependencyRequirements.forEach((dependency, index) => {
    if (dependency.kind === 'artifact' && !isValidDigest(dependency.revisionDigest)) {
      allowed.add(`dependencyRequirements[${index}].revisionDigest`);
    }
  });
  for (const issue of validateAgentSpec(spec)) {
    if (allowed.has(issue.path) && issue.code === 'dependency_digest_invalid') continue;
    return true;
  }
  return false;
}

/** Legacy common.SpecWireDigest. */
export function specWireDigest(spec: AgentSpec): string {
  const body = JSON.stringify(spec);
  if (body.length > MAX_SOURCE_BYTES) invalidInput();
  return sha256(body);
}

const resolutionItem = (
  code: string,
  path: string,
  sourceElementId: string,
  message: string
): ResolutionItemSeed => ({ code, path, sourceElementId, message });

// ---------------------------------------------------------------------------
// Adapters
// ---------------------------------------------------------------------------

export interface SourceAdapter {
  readonly kind: SourceKind;
  readonly version: string;
  convert(source: ConstructionSource): SourceConversion;
}

const nativeAdapter: SourceAdapter = {
  kind: 'native',
  version: SOURCE_VERSIONS.native,
  convert(source) {
    validateEnvelope(source, 'native', this.version);
    if (source.kind !== 'native') return invalidInput();
    validateSpecIsolation(source.native.spec, this.version);
    const canonical = canonicalizeSpec(source.native.spec);
    return buildStrictConversion(
      'native',
      this.version,
      canonical.digest,
      canonical.json,
      source.native.spec,
      [],
      []
    );
  }
};

const templateAdapter: SourceAdapter = {
  kind: 'template',
  version: SOURCE_VERSIONS.template,
  convert(source) {
    validateEnvelope(source, 'template', this.version);
    if (source.kind !== 'template') return invalidInput();
    if (!isValidDigest(source.template.revisionDigest)) invalidInput();
    validateSpecIsolation(source.template.spec, this.version);
    const canonical = canonicalizeSpec(source.template.spec);
    return buildStrictConversion(
      'template',
      this.version,
      source.template.revisionDigest,
      canonical.json,
      source.template.spec,
      [],
      []
    );
  }
};

const gitAdapter: SourceAdapter = {
  kind: 'git',
  version: SOURCE_VERSIONS.git,
  convert(source) {
    validateEnvelope(source, 'git', this.version);
    if (source.kind !== 'git') return invalidInput();
    let repositoryUrl: string;
    try {
      repositoryUrl = normalizeRepositoryUrl(source.git.repositoryUrl);
    } catch {
      return invalidInput();
    }
    if (source.git.manifest !== undefined) {
      validateSpecIsolation(
        source.git.manifest,
        source.git.repositoryUrl,
        repositoryUrl,
        source.git.commitSha,
        this.version
      );
    }

    const items: ResolutionItemSeed[] = [];
    let spec = EMPTY_AGENT_SPEC;
    let strictSpec = false;
    let artifactPending = false;
    let manifestDigest = '';
    if (source.git.manifest === undefined) {
      items.push(
        resolutionItem(
          'git_native_manifest_missing',
          '/source/git/manifest',
          'git',
          'Git source requires a platform-native AgentSpec manifest.'
        )
      );
    } else {
      spec = source.git.manifest;
      manifestDigest = specWireDigest(spec);
      const artifactCount = spec.dependencyRequirements.filter(
        (dependency) => dependency.kind === 'artifact'
      ).length;
      if (source.git.buildPlan !== undefined && artifactCount !== 1) {
        items.push(
          resolutionItem(
            'git_artifact_dependency_count_invalid',
            '/source/git/manifest/dependencyRequirements',
            'git',
            'A Git build plan requires exactly one artifact dependency.'
          )
        );
      } else if (source.git.buildPlan === undefined && artifactCount !== 0) {
        items.push(
          resolutionItem(
            'git_artifact_build_plan_required',
            '/source/git/buildPlan',
            'git',
            'An artifact dependency requires a Dockerfile or Buildpacks build plan.'
          )
        );
      } else if (source.git.buildPlan !== undefined) {
        artifactPending = true;
        items.push(
          resolutionItem(
            'artifact_supply_chain_pending',
            '/source/git/buildPlan',
            'git',
            'The isolated build and supply-chain evidence stage must complete.'
          )
        );
      }
      try {
        canonicalizeSpec(spec);
        strictSpec = true;
      } catch {
        if (hasNonArtifactValidationIssue(spec)) {
          items.push(
            resolutionItem(
              'git_native_manifest_invalid',
              '/source/git/manifest',
              'git',
              'Git AgentSpec manifest must pass the canonical compiler.'
            )
          );
        }
      }
    }

    const sourceBytes = JSON.stringify({
      repositoryUrl,
      commitSha: source.git.commitSha,
      ...(source.git.subdirectory !== '' ? { subdirectory: source.git.subdirectory } : {}),
      ...(source.git.buildPlan !== undefined
        ? { buildPlanDigest: artifactBuildPlanDigest(source.git.buildPlan) }
        : {}),
      ...(manifestDigest !== '' ? { manifestDigest } : {})
    });
    if (!strictSpec && !artifactPending) {
      return buildResolutionOnly('git', this.version, source.git.commitSha, sourceBytes, [], items);
    }
    if (artifactPending && items.length === 1) {
      return buildArtifactPending(
        'git',
        this.version,
        source.git.commitSha,
        sourceBytes,
        spec,
        items
      );
    }
    if (items.length !== 0) {
      return buildResolutionOnly('git', this.version, source.git.commitSha, sourceBytes, [], items);
    }
    return buildStrictConversion(
      'git',
      this.version,
      source.git.commitSha,
      sourceBytes,
      spec,
      [],
      []
    );
  }
};

const artifactDigestAgrees = (spec: AgentSpec, digest: string): boolean => {
  let found = false;
  for (const dependency of spec.dependencyRequirements) {
    if (dependency.kind !== 'artifact') continue;
    found = true;
    if (dependency.revisionDigest !== digest) return false;
  }
  return found;
};

const ociAdapter: SourceAdapter = {
  kind: 'oci',
  version: SOURCE_VERSIONS.oci,
  convert(source) {
    validateEnvelope(source, 'oci', this.version);
    if (source.kind !== 'oci') return invalidInput();
    const trimmedReference = source.oci.reference.trim();
    if (
      trimmedReference === '' ||
      trimmedReference.length > 2048 ||
      trimmedReference.includes('://') ||
      /[\r\n\0]/.test(trimmedReference)
    ) {
      invalidInput();
    }

    const items: ResolutionItemSeed[] = [];
    let repository = '';
    let digest = '';
    let referenceParsed = true;
    try {
      const parsed = parseOciReference(source.oci.reference);
      repository = parsed.repository;
      digest = parsed.digest;
    } catch {
      referenceParsed = false;
    }
    let normalizedReference = '';
    let repositoryIdentity = '';
    try {
      const identity = normalizeOciReferenceIdentity(source.oci.reference);
      normalizedReference = identity.referenceIdentity;
      repositoryIdentity = identity.repositoryIdentity;
    } catch {
      // Legacy: normalization failure degrades to empty identities.
    }
    let sourceRevision = digest;
    if (!referenceParsed) {
      sourceRevision = 'unresolved';
      items.push(
        resolutionItem(
          'oci_digest_not_immutable',
          '/source/oci/reference',
          'oci',
          'OCI source must use a non-zero digest-qualified reference.'
        )
      );
    }
    if (source.oci.manifest !== undefined) {
      validateSpecIsolation(
        source.oci.manifest,
        source.oci.reference,
        normalizedReference,
        repository,
        repositoryIdentity,
        this.version
      );
    }

    let spec = EMPTY_AGENT_SPEC;
    let strictSpec = false;
    let artifactPending = false;
    let manifestDigest = '';
    if (source.oci.manifest === undefined) {
      items.push(
        resolutionItem(
          'oci_native_manifest_missing',
          '/source/oci/manifest',
          'oci',
          'OCI source requires a platform-native AgentSpec manifest.'
        )
      );
    } else {
      spec = source.oci.manifest;
      manifestDigest = specWireDigest(spec);
      if (digest !== '' && !artifactDigestAgrees(spec, digest)) {
        items.push(
          resolutionItem(
            'oci_artifact_digest_mismatch',
            '/source/oci/manifest/dependencyRequirements',
            'oci',
            'AgentSpec artifact dependency must agree with the OCI reference digest.'
          )
        );
      } else if (digest !== '') {
        artifactPending = true;
        items.push(
          resolutionItem(
            'artifact_supply_chain_pending',
            '/source/oci/reference',
            'oci',
            'The isolated verification and supply-chain evidence stage must complete.'
          )
        );
      }
      try {
        canonicalizeSpec(spec);
        strictSpec = true;
      } catch {
        if (hasNonArtifactValidationIssue(spec)) {
          items.push(
            resolutionItem(
              'oci_native_manifest_invalid',
              '/source/oci/manifest',
              'oci',
              'OCI AgentSpec manifest must pass the canonical compiler.'
            )
          );
        }
      }
    }

    const sourceBytes = JSON.stringify({
      ...(repository !== '' ? { repository } : {}),
      ...(digest !== '' ? { digest } : {}),
      referenceHash: sha256(source.oci.reference),
      ...(manifestDigest !== '' ? { manifestDigest } : {})
    });
    if (!strictSpec) {
      return buildResolutionOnly('oci', this.version, sourceRevision, sourceBytes, [], items);
    }
    if (artifactPending && items.length === 1) {
      return buildArtifactPending('oci', this.version, sourceRevision, sourceBytes, spec, items);
    }
    return buildResolutionOnly('oci', this.version, sourceRevision, sourceBytes, [], items);
  }
};

const ADAPTERS: readonly SourceAdapter[] = [nativeAdapter, gitAdapter, ociAdapter, templateAdapter];

/** Legacy source registry: kind → adapter, with version identity checks. */
export function adapterForKind(kind: SourceKind): SourceAdapter | null {
  return ADAPTERS.find((adapter) => adapter.kind === kind) ?? null;
}
