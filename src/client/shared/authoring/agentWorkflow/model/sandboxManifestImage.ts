const DIGEST_BODY = /^[a-f0-9]{64}$/i;
const REPO_PATTERN =
  /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[0-9]+)?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/i;

export interface ParsedImageRef {
  repository: string;
  digest: string;
}

/** Split `repo@sha256:<64 hex>` into repository + digest body (without sha256:). */
export function parseImageRef(ref: string | undefined): ParsedImageRef {
  const trimmed = (ref ?? '').trim();
  const at = trimmed.lastIndexOf('@');
  if (at < 0) {
    return { repository: trimmed, digest: '' };
  }
  const repository = trimmed.slice(0, at).trim();
  const digestPart = trimmed.slice(at + 1).trim();
  const digest = digestPart.toLowerCase().startsWith('sha256:')
    ? digestPart.slice('sha256:'.length)
    : digestPart;
  return { repository, digest };
}

export function composeImageRef(repository: string, digest: string): string {
  const repo = repository.trim();
  const body = digest
    .trim()
    .replace(/^sha256:/i, '')
    .toLowerCase();
  if (!repo && !body) return '';
  if (!body) return repo;
  return `${repo}@sha256:${body}`;
}

export function validateImageRepository(repository: string): string | undefined {
  const value = repository.trim();
  if (!value) return '请填写镜像仓库';
  if (value.includes('@') || value.includes(' ')) return '仓库路径不能包含 @ 或空格';
  if (!REPO_PATTERN.test(value)) return '仓库路径格式无效';
  return undefined;
}

export function validateImageDigest(digest: string): string | undefined {
  const body = digest
    .trim()
    .replace(/^sha256:/i, '')
    .toLowerCase();
  if (!body) return '请填写镜像摘要';
  if (!DIGEST_BODY.test(body)) return '摘要须为 64 位十六进制';
  if (/^0{64}$/.test(body)) return '占位摘要不可用';
  return undefined;
}

export function isValidImmutableImageRef(ref: string): boolean {
  const { repository, digest } = parseImageRef(ref);
  return !validateImageRepository(repository) && !validateImageDigest(digest);
}
