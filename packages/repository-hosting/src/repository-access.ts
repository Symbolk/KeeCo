import {
  repositoryPageSchema,
  type RemoteRepositoryPage,
  type RemoteRepositoryView
} from '@keeco/contracts';
import { ConnectorInvokeError } from '@keeco/connections';
import type { RepositoryHostingProtocol } from './protocol.js';
import type { AuthorizedRepository, RepositoryAccess } from './repository-oauth.js';
import { parseRemoteRepository } from './repository-protocol.js';

type RepositoryResponse = { json?: unknown; headers?: Record<string, unknown> };
export type RepositoryGet<T extends RepositoryResponse = RepositoryResponse> = (
  path: string,
  signal?: AbortSignal
) => Promise<T>;

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const denied = () =>
  new ConnectorInvokeError('repository_access_denied', '此连接尚未授权访问这个仓库。', false, true);
const pathOf = (owner: string, repo: string) =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
const samePath = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

export function injectUnmanagedRepositoryCredential(
  credential: unknown,
  request: Request
): Request {
  const record = object(credential);
  if (record?.access) throw denied();
  const token =
    typeof credential === 'string'
      ? credential
      : (record?.accessToken ?? record?.access_token ?? record?.token);
  if (typeof token !== 'string' || !token) return request;
  const headers = new Headers(request.headers);
  headers.set('authorization', `Bearer ${token}`);
  return new Request(request, { headers });
}

async function* githubPages(get: RepositoryGet, path: string, key: string) {
  const perPage = 100;
  for (let page = 1; page <= 10_000; page++) {
    const result = await get(`${path}?per_page=${perPage}&page=${page}`);
    const json = object(result.json);
    const rows = json?.[key];
    if (!Array.isArray(rows) || rows.length > perPage)
      throw new ConnectorInvokeError(
        'repository_invalid_response',
        'GitHub 返回了无法识别的安装或仓库列表。'
      );
    yield* rows;
    const link = result.headers?.link;
    if (typeof link === 'string' ? !/rel="next"/.test(link) : rows.length < perPage) return;
  }
}

export async function* githubInstalledRepositories(
  protocol: RepositoryHostingProtocol,
  get: RepositoryGet,
  owner?: string
) {
  const seen = new Set<string>();
  for await (const value of githubPages(get, '/user/installations', 'installations')) {
    const installation = object(value);
    const login = object(installation?.account)?.login;
    const id = installation?.id;
    if (
      typeof id !== 'number' ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      installation?.suspended_at ||
      (owner && (typeof login !== 'string' || !samePath(owner, login)))
    )
      continue;
    for await (const row of githubPages(
      get,
      `/user/installations/${id}/repositories`,
      'repositories'
    )) {
      const repository = parseRemoteRepository(protocol, row);
      if (seen.has(repository.externalId)) continue;
      seen.add(repository.externalId);
      yield repository;
    }
  }
}

export async function scopedRepositoryPage(
  protocol: RepositoryHostingProtocol,
  access: RepositoryAccess,
  input: Record<string, unknown>,
  get: RepositoryGet
): Promise<RemoteRepositoryPage> {
  const parsed = repositoryPageSchema.safeParse(input);
  if (!parsed.success)
    throw new ConnectorInvokeError('repository_invalid_input', '仓库请求参数不合法。');
  const { page, perPage } = parsed.data;
  const offset = (page - 1) * perPage;
  if (access.kind === 'gitee-selection') {
    const authorizedGet = scopeRepositoryRequests(protocol, access, get);
    const selected = access.repositories.slice(offset, offset + perPage);
    const current = await Promise.all(
      selected.map(async ({ owner, name }) => {
        try {
          return parseRemoteRepository(protocol, (await authorizedGet(pathOf(owner, name))).json);
        } catch (error) {
          if (
            error instanceof ConnectorInvokeError &&
            [
              'repository_access_denied',
              'repository_not_found',
              'repository_redirect_refused'
            ].includes(error.code)
          )
            return null;
          throw error;
        }
      })
    );
    return {
      repositories: current.filter((repo) => repo !== null),
      page,
      hasMore: offset + perPage < access.repositories.length
    };
  }
  const repositories: RemoteRepositoryView[] = [];
  let index = 0;
  for await (const repository of githubInstalledRepositories(protocol, get)) {
    if (index++ < offset) continue;
    if (repositories.length === perPage) return { repositories, page, hasMore: true };
    repositories.push(repository);
  }
  return { repositories, page, hasMore: false };
}

// A chosen path is only a lookup key. Confirm the platform ID before using
// its credential so a deleted, renamed or transferred repository cannot inherit a grant.
export function scopeRepositoryRequests<T extends RepositoryResponse>(
  protocol: RepositoryHostingProtocol,
  access: RepositoryAccess,
  get: RepositoryGet<T>
): RepositoryGet<T> {
  const permitted = new Map<string, AuthorizedRepository>();
  return async (path, signal) => {
    const match = /^\/repos\/([^/?]+)\/([^/?]+)(?=\/|\?|$)/.exec(path);
    if (!match) throw denied();
    const root = match[0];
    let expected = permitted.get(root);
    if (!expected) {
      const matches = (repo: AuthorizedRepository) => samePath(root, pathOf(repo.owner, repo.name));
      if (access.kind === 'gitee-selection') {
        expected = access.repositories.find(matches);
      } else {
        for await (const repo of githubInstalledRepositories(
          protocol,
          get,
          decodeURIComponent(match[1]!)
        )) {
          if (matches(repo)) {
            expected = repo;
            break;
          }
        }
      }
      if (!expected) throw denied();
    }
    const response = await get(root, signal);
    const current = parseRemoteRepository(protocol, response.json);
    if (
      current.externalId !== expected.externalId ||
      !samePath(root, pathOf(current.owner, current.name))
    )
      throw denied();
    permitted.set(root, expected);
    return path === root ? response : get(path, signal);
  };
}
