export type OciImageSourceKind =
  'public_registry' | 'private_registry' | 'docker_archive' | 'local_image';

export interface OciImageSourceOption {
  kind: OciImageSourceKind;
  title: string;
  description: string;
  support: string;
  available: boolean;
}

export const OCI_IMAGE_SOURCES: readonly OciImageSourceOption[] = [
  {
    kind: 'public_registry',
    title: '公网镜像',
    description: '从可匿名拉取的容器镜像仓库导入',
    support: '填写仓库地址与 Tag',
    available: true
  },
  {
    kind: 'private_registry',
    title: '私网镜像',
    description: '从需要身份验证的镜像仓库导入',
    support: '需要用户名与访问令牌',
    available: true
  },
  {
    kind: 'docker_archive',
    title: 'Docker 压缩包',
    description: '上传可 docker load 的镜像包',
    support: '仅支持 .tar.gz',
    available: true
  },
  {
    kind: 'local_image',
    title: '本地 Docker 镜像',
    description: '从运行时宿主已存在的镜像中选择',
    support: '授权镜像下拉选择',
    available: true
  }
] as const;

export function ociImageSourceOption(kind: OciImageSourceKind): OciImageSourceOption {
  const option = OCI_IMAGE_SOURCES.find((entry) => entry.kind === kind);
  if (!option) {
    throw new Error(`unknown OCI image source: ${kind}`);
  }
  return option;
}

export function isOciImageSourceKind(value: string | null): value is OciImageSourceKind {
  return OCI_IMAGE_SOURCES.some((entry) => entry.kind === value);
}

export function isRegistryOciImageSource(
  kind: OciImageSourceKind
): kind is 'public_registry' | 'private_registry' {
  return kind === 'public_registry' || kind === 'private_registry';
}

export function ociImageAcquisition(
  kind: OciImageSourceKind
): 'registry' | 'local-daemon' | 'docker-archive' {
  if (kind === 'docker_archive') return 'docker-archive';
  if (kind === 'local_image') return 'local-daemon';
  return 'registry';
}

// Registry inspection returns a registry-qualified digest reference. A
// digest-pinned reference whose first path segment is not a registry host is
// therefore a Docker-daemon identity produced by the local image adapter.
export function isLocalDockerDigestReference(reference: string): boolean {
  const normalized = reference.trim().toLowerCase();
  const at = normalized.lastIndexOf('@sha256:');
  if (at <= 0 || normalized.length !== at + '@sha256:'.length + 64) return false;
  const name = normalized.slice(0, at);
  const firstSegment = name.split('/')[0] || '';
  return firstSegment !== 'localhost' && !firstSegment.includes('.') && !firstSegment.includes(':');
}

export function shouldInspectImageFromLocalDaemon(
  kind: OciImageSourceKind,
  reference: string
): boolean {
  return (
    kind === 'local_image' || kind === 'docker_archive' || isLocalDockerDigestReference(reference)
  );
}

export function parseOciImageInputReference(reference: string): {
  repository: string;
  version: string;
} {
  const normalized = reference.trim();
  const digestIndex = normalized.lastIndexOf('@');
  if (digestIndex >= 0) {
    return { repository: normalized.slice(0, digestIndex), version: '' };
  }
  const slashIndex = normalized.lastIndexOf('/');
  const tagIndex = normalized.lastIndexOf(':');
  if (tagIndex > slashIndex) {
    return {
      repository: normalized.slice(0, tagIndex),
      version: normalized.slice(tagIndex + 1)
    };
  }
  return { repository: normalized, version: '' };
}

export function restoreOciImageSourceKind(
  acquisition: 'registry' | 'local-daemon' | 'docker-archive' | undefined,
  registryAuthenticationRequired: boolean | undefined,
  preferred: OciImageSourceKind | undefined,
  reference: string
): OciImageSourceKind {
  if (preferred) return preferred;
  if (acquisition === 'local-daemon') return 'local_image';
  if (acquisition === 'docker-archive') return 'docker_archive';
  if (acquisition === 'registry') {
    return registryAuthenticationRequired ? 'private_registry' : 'public_registry';
  }
  return isLocalDockerDigestReference(reference) ? 'local_image' : 'public_registry';
}
