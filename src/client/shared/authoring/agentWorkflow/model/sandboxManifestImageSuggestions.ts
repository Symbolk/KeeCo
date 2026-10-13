import type {
  SandboxPackageManifest,
  SandboxPackageServiceProtocol,
  SandboxPackageServiceSpec,
  SandboxRuntimePackageImageInspection
} from '@keeco/shared/api';
import { composeImageRef, parseImageRef } from './sandboxManifestImage';

const DIGEST_BODY = /^[a-f0-9]{64}$/i;
const LINUX_ARCH_KEY = /^linux-(amd64|arm64)(?:-\d+)?$/;

function patchSpec(
  manifest: SandboxPackageManifest,
  patch: Partial<SandboxPackageManifest['spec']>
): SandboxPackageManifest {
  return { ...manifest, spec: { ...manifest.spec, ...patch } };
}

function isValidProbeDigest(digest: string): boolean {
  const body = digest
    .trim()
    .replace(/^sha256:/i, '')
    .toLowerCase();
  return DIGEST_BODY.test(body) && !/^0{64}$/.test(body);
}

/** Build the reference sent to image inspection. */
export function buildProbeReference(repository: string, digest: string, probeTag?: string): string {
  const repo = repository.trim();
  if (isValidProbeDigest(digest)) {
    return composeImageRef(repo, digest);
  }
  const tag = (probeTag ?? '').trim().replace(/^:/, '');
  if (tag) {
    return `${repo}:${tag}`;
  }
  return repo;
}

export function summarizeInspection(inspection: SandboxRuntimePackageImageInspection): {
  portCount: number;
  hasEntrypoint: boolean;
  architecture: string;
} {
  const entrypoint = inspection.config.entrypoint ?? [];
  const cmd = inspection.config.cmd ?? [];
  return {
    portCount: inspection.config.exposedPorts?.length ?? 0,
    hasEntrypoint: entrypoint.length > 0 || cmd.length > 0,
    architecture: inspection.architecture || '—'
  };
}

export function applyResolvedImage(
  manifest: SandboxPackageManifest,
  inspection: SandboxRuntimePackageImageInspection
): SandboxPackageManifest {
  const ref = inspection.suggestions.image.ref.trim();
  if (!ref) return manifest;
  return patchSpec(manifest, { image: { ref } });
}

export function applyProcessDefaults(
  manifest: SandboxPackageManifest,
  inspection: SandboxRuntimePackageImageInspection
): SandboxPackageManifest {
  if (
    !manifest.spec.process.useImageDefaults &&
    (manifest.spec.process.entrypoint?.length ?? 0) > 0
  ) {
    return manifest;
  }
  const suggested = inspection.suggestions.process;
  const process = { ...manifest.spec.process };
  if ((suggested.entrypoint?.length ?? 0) > 0) {
    process.useImageDefaults = false;
    process.entrypoint = [...suggested.entrypoint];
    process.arguments = suggested.arguments?.length ? [...suggested.arguments] : undefined;
  }
  const workingDirectory = suggested.workingDirectory?.trim();
  if (workingDirectory) {
    process.workingDirectory = workingDirectory;
  }
  return patchSpec(manifest, { process });
}

function isPlaceholderService(service: SandboxPackageServiceSpec): boolean {
  return (
    service.containerPort === 8080 &&
    (!service.name.trim() || service.name === 'http' || service.name === 'workspace')
  );
}

function defaultServiceFromSuggestion(
  suggestion: { name: string; protocol: string; containerPort: number },
  primary: boolean
): SandboxPackageServiceSpec {
  const protocol: SandboxPackageServiceProtocol = suggestion.protocol === 'tcp' ? 'tcp' : 'http';
  return {
    name: primary ? 'workspace' : suggestion.name || `port-${suggestion.containerPort}`,
    protocol,
    containerPort: suggestion.containerPort,
    primary,
    required: true,
    webSocket: false,
    readiness: { kind: 'tcp', timeoutSeconds: 2 }
  };
}

function ensureSinglePrimary(services: SandboxPackageServiceSpec[]): SandboxPackageServiceSpec[] {
  let primaryIndex = services.findIndex((service) => service.primary);
  if (primaryIndex < 0) primaryIndex = 0;
  return services.map((service, index) => ({
    ...service,
    primary: index === primaryIndex
  }));
}

export function applyServicePorts(
  manifest: SandboxPackageManifest,
  inspection: SandboxRuntimePackageImageInspection
): SandboxPackageManifest {
  const suggestions = inspection.suggestions.services ?? [];
  if (suggestions.length === 0) return manifest;

  const current = manifest.spec.services ?? [];
  const placeholderOnly =
    current.length === 0 || (current.length === 1 && isPlaceholderService(current[0]!));

  if (placeholderOnly && current.length === 1) {
    const [firstSuggestion, ...rest] = suggestions;
    const updated = defaultServiceFromSuggestion(firstSuggestion!, true);
    const appended = rest.map((suggestion) => defaultServiceFromSuggestion(suggestion, false));
    return patchSpec(manifest, {
      services: ensureSinglePrimary([updated, ...appended])
    });
  }

  if (placeholderOnly && current.length === 0) {
    const services = suggestions.map((suggestion, index) =>
      defaultServiceFromSuggestion(suggestion, index === 0)
    );
    return patchSpec(manifest, { services: ensureSinglePrimary(services) });
  }

  const existingPorts = new Set(current.map((service) => service.containerPort));
  const merged = [...current];
  for (const suggestion of suggestions) {
    if (existingPorts.has(suggestion.containerPort)) continue;
    merged.push(defaultServiceFromSuggestion(suggestion, false));
    existingPorts.add(suggestion.containerPort);
  }
  return patchSpec(manifest, { services: ensureSinglePrimary(merged) });
}

export function applyEnvironmentArch(
  manifest: SandboxPackageManifest,
  inspection: SandboxRuntimePackageImageInspection
): SandboxPackageManifest {
  const target = inspection.suggestions.environments?.[0];
  if (!target) return manifest;

  const architecture = target.architecture === 'arm64' ? 'arm64' : 'amd64';
  const environments = [...manifest.spec.environments];
  if (environments.length === 0) {
    environments.push({
      key: `linux-${architecture}`,
      os: 'linux',
      architecture,
      runtimeAPI: 'docker>=1.44',
      cgroupMode: 'any',
      dnsRequired: true
    });
    return patchSpec(manifest, { environments });
  }

  const first = { ...environments[0]! };
  first.os = 'linux';
  first.architecture = architecture;
  const key = first.key.trim();
  if (!key || LINUX_ARCH_KEY.test(key)) {
    first.key = `linux-${architecture}`;
  }
  environments[0] = first;
  return patchSpec(manifest, { environments });
}

export function applyImageRuntimeIdentity(
  manifest: SandboxPackageManifest,
  inspection: SandboxRuntimePackageImageInspection
): SandboxPackageManifest {
  const imageUser = inspection.config.user.trim().toLowerCase();
  const startsAsRoot = imageUser === '' || imageUser === 'root' || /^0(?::0)?$/.test(imageUser);
  if (!startsAsRoot) return manifest;
  return patchSpec(manifest, {
    security: {
      ...manifest.spec.security,
      bootstrap: { uid: 0, gid: 0 },
      dropBeforeWorkload: true,
      capabilityDrop: ['ALL'],
      capabilityAdd: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETUID', 'SETGID']
    }
  });
}

export function applyAllImageSuggestionsExceptEnv(
  manifest: SandboxPackageManifest,
  inspection: SandboxRuntimePackageImageInspection
): SandboxPackageManifest {
  let next = manifest;
  next = applyResolvedImage(next, inspection);
  next = applyProcessDefaults(next, inspection);
  next = applyServicePorts(next, inspection);
  next = applyEnvironmentArch(next, inspection);
  next = applyImageRuntimeIdentity(next, inspection);
  return next;
}

/** Resolve repository from manifest for probe UI. */
export function readManifestImageRepository(manifest: SandboxPackageManifest): string {
  return parseImageRef(manifest.spec.image.ref).repository;
}

/** Resolve digest body from manifest for probe UI. */
export function readManifestImageDigest(manifest: SandboxPackageManifest): string {
  return parseImageRef(manifest.spec.image.ref).digest;
}
