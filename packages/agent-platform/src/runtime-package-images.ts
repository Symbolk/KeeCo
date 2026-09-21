/**
 * Runtime package image inspection ports (P12c batch 6 b-3c), ported from the
 * legacy Go `agent/transport/http/runtime_package_draft.go` image endpoints
 * and the service-side port surfaces they call.
 *
 * Both ports stay unimplemented in the local backend profile: there is no
 * registry inspector and no local Docker daemon integration. Every method
 * fails bounded with 503 runtime_package_image_unavailable instead of the
 * legacy plain-ErrArtifactBuildUnavailable (which surfaced as a generic 500 —
 * treated here as a legacy defect per the bounded-failure rule). Credentials
 * are request-scoped and never persisted.
 */

import { AgentPlatformError } from './types.js';

export interface RuntimePackageImageActor {
  readonly tenantId: string;
  readonly userId: string;
}

/** Request-scoped registry credentials (never stored). */
export interface OCIRegistryCredentials {
  readonly username: string;
  readonly password: string;
}

export interface OCIImageConfig {
  readonly exposedPorts: readonly string[];
  readonly env: readonly string[];
  readonly entrypoint: readonly string[];
  readonly cmd: readonly string[];
  readonly workingDir: string;
  readonly user: string;
  readonly stopSignal: string;
  readonly volumes: readonly string[];
  readonly labels: Record<string, string>;
}

export interface OCIImageDescriptorMetadata {
  readonly digest: string;
  readonly mediaType: string;
  readonly sizeBytes: number;
}

export interface OCIImageLayerMetadata {
  readonly position: number;
  readonly digest: string;
  readonly mediaType: string;
  readonly sizeBytes: number;
}

export interface OCIImageMetadata {
  readonly manifestMediaType: string;
  readonly manifestSizeBytes: number;
  readonly artifactType: string;
  readonly config: OCIImageDescriptorMetadata;
  readonly layers: readonly OCIImageLayerMetadata[];
  readonly compressedLayerSizeBytes: number;
  readonly totalDescriptorSizeBytes: number;
  readonly labelCount: number;
  readonly annotationCount: number;
  readonly historyEntryCount: number;
  readonly createdAt: string;
  readonly author: string;
  readonly variant: string;
  readonly osVersion: string;
}

export interface SuggestedOCIEnvironment {
  readonly name: string;
  readonly source: string;
  readonly value: string;
}

export interface SuggestedOCIService {
  readonly name: string;
  readonly protocol: string;
  readonly containerPort: number;
}

export interface SuggestedOCIEnvironmentTarget {
  readonly key: string;
  readonly os: string;
  readonly architecture: string;
}

export interface OCIImageSuggestions {
  readonly image: { readonly ref: string };
  readonly process: {
    readonly entrypoint: readonly string[];
    readonly arguments: readonly string[];
    readonly workingDirectory: string;
    readonly environment: readonly SuggestedOCIEnvironment[];
  };
  readonly services: readonly SuggestedOCIService[];
  readonly lifecycle: { readonly stopSignal: string };
  readonly environments: readonly SuggestedOCIEnvironmentTarget[];
}

/** Legacy service.OCIImageInspection. */
export interface OCIImageInspection {
  readonly requestedReference: string;
  readonly resolvedImageRef: string;
  readonly digest: string;
  readonly architecture: string;
  readonly os: string;
  readonly metadata: OCIImageMetadata;
  readonly config: OCIImageConfig;
  readonly suggestions: OCIImageSuggestions;
}

/** Legacy service.OCIImageFileMatch. */
export interface OCIImageFileMatch {
  readonly path: string;
  readonly content: string;
}

/** Legacy service.OCIImageFileInventoryEntry. */
export interface OCIImageFileEntry {
  readonly path: string;
  readonly name: string;
  readonly kind: string;
  readonly sizeBytes: number;
  readonly editable: boolean;
}

/** Legacy service.OCIImageFileInventory. */
export interface OCIImageFileInventory {
  readonly directory: string;
  readonly entries: readonly OCIImageFileEntry[];
  readonly truncated: boolean;
}

/** Legacy local runtime image catalog row. */
export interface LocalRuntimeImage {
  readonly reference: string;
  readonly imageId: string;
  readonly sizeBytes: number;
  readonly createdAt: string;
}

export const RUNTIME_PACKAGE_IMAGE_SOURCES = ['local', 'registry'] as const;
export type RuntimePackageImageFileSource = (typeof RUNTIME_PACKAGE_IMAGE_SOURCES)[number];

/**
 * Legacy registry-facing ports folded into one: authoring
 * InspectRuntimePackageImage / LookupRuntimePackageImageFiles, the
 * imageFileInventories port, and ResolveRuntimePackageImage.
 */
export interface RuntimePackageImageInspector {
  inspect(
    actor: RuntimePackageImageActor,
    agentId: string,
    imageReference: string,
    credentials: OCIRegistryCredentials | null
  ): Promise<OCIImageInspection>;
  lookupFiles(
    actor: RuntimePackageImageActor,
    agentId: string,
    imageReference: string,
    query: string,
    credentials: OCIRegistryCredentials | null
  ): Promise<readonly OCIImageFileMatch[]>;
  listFiles(
    actor: RuntimePackageImageActor,
    agentId: string,
    imageReference: string,
    directory: string,
    credentials: OCIRegistryCredentials | null
  ): Promise<OCIImageFileInventory>;
  /** Agent-less resolution behind /api/v1/runtime-package-images/inspection. */
  resolve(
    actor: RuntimePackageImageActor,
    imageReference: string,
    credentials: OCIRegistryCredentials | null
  ): Promise<OCIImageInspection>;
}

/** Legacy imageSources port (local Docker daemon / archive import). */
export interface RuntimePackageImageSources {
  listLocalImages(actor: RuntimePackageImageActor): Promise<readonly LocalRuntimeImage[]>;
  inspectLocalImage(
    actor: RuntimePackageImageActor,
    imageReference: string
  ): Promise<OCIImageInspection>;
  importDockerArchive(
    actor: RuntimePackageImageActor,
    archive: NodeJS.ReadableStream,
    filename: string
  ): Promise<OCIImageInspection>;
  readLocalImageFile(
    actor: RuntimePackageImageActor,
    imageReference: string,
    query: string
  ): Promise<OCIImageFileMatch>;
  listLocalImageFiles(
    actor: RuntimePackageImageActor,
    imageReference: string,
    directory: string
  ): Promise<OCIImageFileInventory>;
}

export interface RuntimePackageImageServiceOptions {
  readonly inspector?: RuntimePackageImageInspector | null;
  readonly imageSources?: RuntimePackageImageSources | null;
}

const unavailable = (): never => {
  throw new AgentPlatformError(
    'runtime_package_image_unavailable',
    'Runtime package image inspection is unavailable in this profile.'
  );
};

function requireImageReference(imageReference: string): string {
  const reference = imageReference.trim();
  if (reference === '') {
    throw new AgentPlatformError(
      'agent_runtime_package_image_reference_invalid',
      'The OCI image reference is invalid.'
    );
  }
  return reference;
}

/** Legacy validateRuntimePackageImageFileSource (checked before port routing). */
export function validateRuntimePackageImageFileSource(
  source: string
): RuntimePackageImageFileSource {
  if (source === 'local' || source === 'registry') return source;
  throw new AgentPlatformError(
    'agent_runtime_package_image_file_source_invalid',
    'Image file source must be local or registry.'
  );
}

export class RuntimePackageImageService {
  private readonly inspector: RuntimePackageImageInspector | null;
  private readonly imageSources: RuntimePackageImageSources | null;

  constructor(options: RuntimePackageImageServiceOptions = {}) {
    this.inspector = options.inspector ?? null;
    this.imageSources = options.imageSources ?? null;
  }

  /**
   * Legacy ImportDockerArchive checks the port BEFORE parsing the multipart
   * body; the REST layer consults this flag first so an absent port never
   * consumes the upload.
   */
  get imageSourcesAvailable(): boolean {
    return this.imageSources !== null;
  }

  get inspectorAvailable(): boolean {
    return this.inspector !== null;
  }

  /** Legacy authoring.InspectRuntimePackageImage (agent-scoped, registry). */
  async inspectImage(
    actor: RuntimePackageImageActor,
    agentId: string,
    imageReference: string,
    credentials: OCIRegistryCredentials | null
  ): Promise<OCIImageInspection> {
    const reference = requireImageReference(imageReference);
    if (!this.inspector) return unavailable();
    return this.inspector.inspect(actor, agentId.trim(), reference, credentials);
  }

  /**
   * Legacy LookupRuntimePackageImageFiles: source is validated first; local
   * reads a single file through imageSources, registry globs via the
   * inspector. A missing port fails bounded (503) after the 400 source gate.
   */
  async lookupImageFiles(
    actor: RuntimePackageImageActor,
    agentId: string,
    command: {
      imageReference: string;
      query: string;
      source: string;
      credentials: OCIRegistryCredentials | null;
    }
  ): Promise<readonly OCIImageFileMatch[]> {
    const source = validateRuntimePackageImageFileSource(command.source);
    const reference = requireImageReference(command.imageReference);
    if (source === 'local') {
      if (!this.imageSources) return unavailable();
      const match = await this.imageSources.readLocalImageFile(actor, reference, command.query);
      return [match];
    }
    if (!this.inspector) return unavailable();
    return this.inspector.lookupFiles(
      actor,
      agentId.trim(),
      reference,
      command.query,
      command.credentials
    );
  }

  /** Legacy ListRuntimePackageImageFiles (local via imageSources, registry via the inventory port). */
  async listImageFiles(
    actor: RuntimePackageImageActor,
    agentId: string,
    command: {
      imageReference: string;
      directory: string;
      source: string;
      credentials: OCIRegistryCredentials | null;
    }
  ): Promise<OCIImageFileInventory> {
    const source = validateRuntimePackageImageFileSource(command.source);
    const reference = requireImageReference(command.imageReference);
    if (source === 'local') {
      if (!this.imageSources) return unavailable();
      return this.imageSources.listLocalImageFiles(actor, reference, command.directory);
    }
    if (!this.inspector) return unavailable();
    return this.inspector.listFiles(
      actor,
      agentId.trim(),
      reference,
      command.directory,
      command.credentials
    );
  }

  /** Legacy ResolveRuntimePackageImage (agent-less; also feeds the NDJSON stream). */
  async resolveImage(
    actor: RuntimePackageImageActor,
    imageReference: string,
    credentials: OCIRegistryCredentials | null
  ): Promise<OCIImageInspection> {
    const reference = requireImageReference(imageReference);
    if (!this.inspector) return unavailable();
    return this.inspector.resolve(actor, reference, credentials);
  }

  /** Legacy imageSources.ListLocalImages. */
  async listLocalImages(actor: RuntimePackageImageActor): Promise<readonly LocalRuntimeImage[]> {
    if (!this.imageSources) return unavailable();
    return this.imageSources.listLocalImages(actor);
  }

  /** Legacy imageSources.InspectLocalImage. */
  async inspectLocalImage(
    actor: RuntimePackageImageActor,
    imageReference: string
  ): Promise<OCIImageInspection> {
    const reference = requireImageReference(imageReference);
    if (!this.imageSources) return unavailable();
    return this.imageSources.inspectLocalImage(actor, reference);
  }

  /** Legacy imageSources.ImportDockerArchive. */
  async importDockerArchive(
    actor: RuntimePackageImageActor,
    archive: NodeJS.ReadableStream,
    filename: string
  ): Promise<OCIImageInspection> {
    if (!this.imageSources) return unavailable();
    return this.imageSources.importDockerArchive(actor, archive, filename);
  }
}
