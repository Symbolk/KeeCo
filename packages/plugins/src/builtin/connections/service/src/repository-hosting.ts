import {
  repositoryPageSchema,
  repositoryRefSchema,
  repositoryBranchesQuerySchema,
  repositorySegmentSchema,
  repositoryCloneRequestSchema,
  repositoryProjectCloneOperationSchema,
  type RepositoryProjectCloneRequest,
  type RepositoryCloneRequest,
  type RepositoryCloneView,
  type RepositoryProvider,
  type RemoteRepositoryView
} from '@keeco/contracts';
import {
  ConnectorInvokeError,
  type ConnectorAdapter,
  type ConnectorInvokeContext
} from './connectors.js';
import { createHttpRequestConnector } from './http-request.js';
import { createConnectorPlugin } from './plugin.js';
import { repositoryWriteOperations, invokeRepositoryWrite } from './repository-create.js';
import type { RepositorySubmissions } from './repository-submissions.js';
import { invokeRepositoryPush, repositoryPushOperations, repositoryFetchOperation, repositoryIntegrationOperations, repositoryComparisonOperations, type RepositoryPushHost } from './repository-pushing.js';
import { repositoryReviewOperations, invokeRepositoryReview } from './repository-reviews.js';
import { invokeRepositoryCloneJob, repositoryCloneJobOperations, repositoryCloneRecoveryOperations, repositoryCloneResult, type RepositoryCloneJobs } from './repository-clone-jobs.js';

const endpoints = {
  github: {
    title: 'GitHub',
    origin: 'https://api.github.com',
    prefix: '',
    web: 'https://github.com'
  },
  gitee: {
    title: 'Gitee',
    origin: 'https://gitee.com',
    prefix: '/api/v5',
    web: 'https://gitee.com'
  }
} as const;
export interface RepositoryHostingTransport {
  post?(request: { url: string; token: string; body: Record<string, unknown>; signal?: AbortSignal }): Promise<{ status: number; json?: unknown; headers?: Record<string, unknown> }>;
  get(request: {
    url: string;
    token: string;
    signal?: AbortSignal;
  }): Promise<{ status: number; json?: unknown; headers?: Record<string, unknown> }>;
}
export interface RepositoryHostingOptions {
  cloneJobs?: RepositoryCloneJobs;
  push?: RepositoryPushHost;
  submissions?: RepositorySubmissions;
  /** Trusted host test seam. No endpoint/transport override is accepted through HTTP or tool input. */
  transport?: RepositoryHostingTransport;
  /** Trusted desktop host port; omitted hosts do not advertise local clone support. */
  clone?: (input: {
    request: RepositoryCloneRequest; repository: RemoteRepositoryView; token: string; login: string;
    authority: NonNullable<ConnectorInvokeContext['authority']>;
  }) => Promise<RepositoryCloneView>;
  /** Trusted project host; target directories are allocated by its file owner. */
  cloneProject?: (input: {
    request: RepositoryProjectCloneRequest; repository: RemoteRepositoryView; token: string; login: string;
    authority: NonNullable<ConnectorInvokeContext['authority']>;
  }) => Promise<RepositoryCloneView>;
}
interface Credential {
  provider: RepositoryProvider;
  token: string;
  externalAccountId: string;
  login: string;
}
const object = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const invalid = () =>
  new ConnectorInvokeError('repository_invalid_response', '仓库服务返回了无法识别的数据。');
const text = (value: unknown, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');
const externalId = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : typeof value === 'string' && /^[0-9]+$/.test(value)
      ? value
      : '';
const oid = (value: unknown) =>
  typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value) ? value : null;
function credentialOf(value: unknown, provider: RepositoryProvider): Credential {
  const record = object(value);
  if (
    record?.provider !== provider ||
    typeof record.token !== 'string' ||
    !record.token ||
    typeof record.login !== 'string' ||
    typeof record.externalAccountId !== 'string'
  )
    throw new ConnectorInvokeError('repository_invalid_credential', '此连接不能用于当前仓库服务。');
  return record as unknown as Credential;
}
function statusError(status: number, headers?: Record<string, unknown>) {
  if (status === 401)
    return new ConnectorInvokeError(
      'repository_token_invalid',
      '访问令牌已失效，请更新此连接的凭据。',
      true,
      true
    );
  if (status === 429 || (status === 403 && String(headers?.['x-ratelimit-remaining']) === '0'))
    return new ConnectorInvokeError(
      'repository_rate_limited',
      '仓库服务的请求额度已用完，请稍后重试。'
    );
  if (status === 403)
    return new ConnectorInvokeError(
      'repository_access_denied',
      '访问令牌没有此操作的权限，或组织尚未授权访问。'
    );
  if (status === 404)
    return new ConnectorInvokeError('repository_not_found', '仓库不存在，或此连接无权访问。');
  if (status >= 300 && status < 400)
    return new ConnectorInvokeError(
      'repository_redirect_refused',
      '仓库地址已重定向，请核对提供方及仓库名称后重试。'
    );
  return new ConnectorInvokeError('repository_unavailable', '仓库服务暂时不可用，请稍后重试。');
}
function repository(provider: RepositoryProvider, value: unknown): RemoteRepositoryView {
  const row = object(value),
    owner = object(row?.owner);
  const ownerName = repositorySegmentSchema.safeParse(owner?.login),
    name = repositorySegmentSchema.safeParse(row?.path ?? row?.name);
  if (
    !row ||
    !ownerName.success ||
    !name.success ||
    !externalId(row.id) ||
    typeof row.private !== 'boolean'
  )
    throw invalid();
  const fullName = `${ownerName.data}/${name.data}`;
  const webUrl = `${endpoints[provider].web}/${encodeURIComponent(ownerName.data)}/${encodeURIComponent(name.data)}`;
  return {
    provider,
    externalId: externalId(row.id),
    owner: ownerName.data,
    name: name.data,
    fullName,
    description: text(row.description, 2000),
    private: row.private,
    archived: row.archived === true,
    defaultBranch:
      typeof row.default_branch === 'string' && row.default_branch.length <= 255
        ? row.default_branch
        : null,
    webUrl,
    cloneUrl: `${webUrl}.git`,
    updatedAt:
      typeof row.updated_at === 'string' && Number.isFinite(Date.parse(row.updated_at))
        ? row.updated_at
        : null
  };
}
const pageProperties = {
  page: { type: 'integer', minimum: 1, maximum: 10000 },
  perPage: { type: 'integer', minimum: 1, maximum: 100 }
};
const refProperties = { owner: { type: 'string' }, repo: { type: 'string' } };
/** Fixed-provider protocol adapter; credential and arbitrary URL dispatch remain unavailable to models. */
export function createRepositoryHostingConnector(
  provider: RepositoryProvider,
  options: RepositoryHostingOptions = {}
): ConnectorAdapter {
  const endpoint = endpoints[provider];
  const http = createHttpRequestConnector({
    protocolHeaders: {
      'user-agent': 'KeeCo',
      accept: provider === 'github' ? 'application/vnd.github+json' : 'application/json',
      ...(provider === 'github' ? { 'x-github-api-version': '2022-11-28' } : {})
    }
  });
  const transport: RepositoryHostingTransport = options.transport ?? {
    async post({ url, token, body, signal }) {
      const response = await http.invoke('post', { kind: 'bearer', token, audience: endpoint.origin }, { url, body }, signal ? { signal } : {});
      return { status: Number(response.status), json: response.json };
    },
    async get({ url, token, signal }) {
      const response = await http.invoke(
        'get',
        { kind: 'bearer', token, audience: endpoint.origin },
        { url },
        signal ? { signal } : {}
      );
      return {
        status: Number(response.status),
        json: response.json,
        headers: object(response.headers) ?? {}
      };
    }
  };
  const get = async (token: string, path: string, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    let result;
    try {
      result = await transport.get({
        url: `${endpoint.origin}${endpoint.prefix}${path}`,
        token,
        ...(signal ? { signal } : {})
      });
    } catch {
      if (signal?.aborted)
        throw new ConnectorInvokeError('repository_canceled', '仓库请求已取消。');
      throw new ConnectorInvokeError(
        'repository_unavailable',
        '无法连接仓库服务，请检查网络后重试。'
      );
    }
    signal?.throwIfAborted();
    if (result.status !== 200) throw statusError(result.status, result.headers);
    return result;
  };
  const account = async (token: string, signal?: AbortSignal) => {
    const value = object((await get(token, '/user', signal)).json);
    if (!value || !externalId(value.id) || !repositorySegmentSchema.safeParse(value.login).success)
      throw invalid();
    return { externalAccountId: externalId(value.id), login: value.login as string };
  };
  return {
    id: provider,
    title: endpoint.title,
    resultFailure(operation, output) {
      if (operation === 'integrate') {
        const result = object(output.result);
        if (result?.state === 'complete') return null;
        if (result?.state === 'paused')
          return {
            code: 'repository_integration_paused',
            message: '合入尚未完成，请核对源代码管理中的合并状态，解决冲突并完成提交，或明确取消合并。不要重复合入。'
          };
        return {
          code: 'repository_integration_unconfirmed',
          outcome: 'external-unknown',
          message: '合入结果尚未确认，请核对源代码管理和同步冲突中的文件与提交，不要重复合入。'
        };
      }
      if (operation === 'push') {
        const submission = object(output.submission);
        if (submission?.status === 'succeeded') return null;
        return {
          code: submission?.status === 'rejected'
            ? 'repository_submission_rejected'
            : 'repository_submission_unconfirmed',
          outcome: submission?.status === 'rejected' ? 'failed' : 'external-unknown',
          message: '推送尚未确认完成。请查询原推送记录，不要重新提交。'
        };
      }
      if (operation !== 'create-pull') return null;
      const submission = object(output.submission);
      if (submission?.status === 'succeeded' && object(submission.pull)) return null;
      return submission?.status === 'rejected'
        ? { code: 'repository_submission_rejected', message: '合并请求未创建，请查看提交记录中的原因。' }
        : {
            code: 'repository_submission_unconfirmed',
            outcome: 'external-unknown',
            message: '合并请求创建结果未确认。请查询原提交记录和远端列表，不要重新提交。'
          };
    },
    operations: [
      ...(options.cloneJobs ? repositoryCloneJobOperations : []),
      ...(options.cloneJobs?.reviewRecovery && options.cloneJobs.recover ? repositoryCloneRecoveryOperations : []),
      ...(options.push ? repositoryPushOperations : []),
      ...(options.push?.integrate && options.push?.integrateReview ? repositoryIntegrationOperations : []),
      ...(options.push?.fetch ? [repositoryFetchOperation] : []),
      ...(options.push?.compare && options.push?.patch ? repositoryComparisonOperations : []),
      ...repositoryReviewOperations,
      ...(options.submissions && transport.post ? repositoryWriteOperations : []),
      ...(options.clone ? [{ id: 'clone', title: '克隆仓库到已选择的本机目录', effect: 'idempotent' as const, version: '1.0.0',
        description: 'Clone into a new child directory using a short-lived native folder selection. Returns admission of a durable job, not completion. Use clone-status until projectReady=true. Never overwrites an existing directory; reuse the same commandKey when checking an uncertain submission.',
        inputSchema: { type: 'object', properties: { ...refProperties, directoryName: { type: 'string' }, selectionToken: { type: 'string' }, commandKey: { type: 'string' } }, required: ['owner', 'repo', 'directoryName', 'selectionToken', 'commandKey'], additionalProperties: false } }] : []),
      ...(options.cloneProject ? [{ id: 'clone-project', title: '从仓库创建项目', effect: 'idempotent' as const, version: '1.1.0',
        description: 'Clone a repository into a new managed project. The trusted host allocates its directory and returns admission of a durable job, not completion. Use clone-status until projectReady=true. Reuse the same commandKey for uncertain admission. No client filesystem path is accepted.',
        inputSchema: { type: 'object', properties: { ...refProperties, projectName: { type: 'string', minLength: 1, maxLength: 120 }, commandKey: { type: 'string', minLength: 8, maxLength: 160 } }, required: ['owner', 'repo', 'projectName', 'commandKey'], additionalProperties: false } }] : []),
      {
        id: 'repositories',
        title: '读取可访问的仓库',
        effect: 'none',
        version: '1.0.0',
        description:
          'List one page of repositories accessible to the connected account. Pagination is explicit.',
        inputSchema: { type: 'object', properties: pageProperties, additionalProperties: false }
      },
      {
        id: 'repository',
        title: '读取仓库信息',
        effect: 'none',
        version: '1.0.0',
        inputSchema: {
          type: 'object',
          properties: refProperties,
          required: ['owner', 'repo'],
          additionalProperties: false
        }
      },
      {
        id: 'branches',
        title: '读取仓库分支',
        effect: 'none',
        version: '1.0.0',
        inputSchema: {
          type: 'object',
          properties: { ...refProperties, ...pageProperties },
          required: ['owner', 'repo'],
          additionalProperties: false
        }
      }
    ],
    async connect(input) {
      const token = input.accessToken;
      if (typeof token !== 'string' || token.length < 8 || token.length > 4096 || /\s/.test(token))
        throw new ConnectorInvokeError('repository_invalid_token', '请输入有效的访问令牌。');
      return { provider, token, ...(await account(token)) } satisfies Credential;
    },
    async updateCredential(value, input) {
      const previous = credentialOf(value, provider);
      const updated = credentialOf(await this.connect(input), provider);
      if (previous.externalAccountId !== updated.externalAccountId)
        throw new ConnectorInvokeError(
          'repository_account_mismatch',
          '新令牌属于另一个账号，请单独连接，原连接保持不变。'
        );
      return updated;
    },
    accountLabel(value) {
      return `${endpoint.title} · ${credentialOf(value, provider).login}`;
    },
    async refresh(value) {
      const credential = credentialOf(value, provider);
      try {
        const verified = await account(credential.token);
        if (verified.externalAccountId !== credential.externalAccountId) return { kind: 'expired' };
        return { kind: 'refreshed', credential: { ...credential, ...verified } };
      } catch (error) {
        if (error instanceof ConnectorInvokeError && error.code === 'repository_token_invalid')
          return { kind: 'expired' };
        throw error;
      }
    },
    async invoke(operation, value, input, context: ConnectorInvokeContext) {
      const credential = credentialOf(value, provider);
      if (repositoryIntegrationOperations.some(item => item.id === operation) || repositoryPushOperations.some(item => item.id === operation) || operation === 'fetch' || repositoryComparisonOperations.some(item => item.id === operation)) {
        if (!options.push) throw new ConnectorInvokeError('repository_unavailable', '当前宿主未接入项目推送。');
        return invokeRepositoryPush(operation, input, context, provider, options.push, async target => {
          const result = await get(credential.token, `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`, context.signal);
          const resolved = repository(provider, result.json);
          if (resolved.owner !== target.owner || resolved.name !== target.repo)
            throw new ConnectorInvokeError('repository_review_changed', '仓库身份已变化，请重新选择仓库。');
          return { repository: resolved, token: credential.token, login: credential.login };
        }, async (target, expectedRepository, branch, signal) => {
          await context.authority?.revalidate();
          const path = `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`;
          const response = object((await get(credential.token, `${path}/branches/${encodeURIComponent(branch)}`, signal)).json);
          const commit = oid(object(response?.commit)?.sha);
          if (response?.name !== branch || !commit)
            throw new ConnectorInvokeError('repository_invalid_response', '远端未返回可核验的分支提交。');
          const current = repository(provider, (await get(credential.token, path, signal)).json);
          if (current.externalId !== expectedRepository.externalId || current.fullName !== expectedRepository.fullName)
            throw new ConnectorInvokeError('repository_review_changed', '核验期间仓库身份发生变化，请重新选择仓库。');
          await context.authority?.revalidate();
          return commit.toLowerCase();
        });
      }
      if (repositoryWriteOperations.some(item => item.id === operation)) {
        if (!options.submissions || !transport.post) throw new ConnectorInvokeError('repository_unavailable', '当前宿主未接入远端提交。');
        return invokeRepositoryWrite(provider, operation, input, context, options.submissions, async path => {
          await context.authority?.revalidate();
          return get(credential.token, path, context.signal);
        }, async (path, body) => transport.post!({ url: `${endpoint.origin}${endpoint.prefix}${path}`, token: credential.token, body, ...(context.signal ? { signal: context.signal } : {}) }));
      }
      if (repositoryReviewOperations.some(item => item.id === operation)) {
        const result = await invokeRepositoryReview(provider, operation, input, async path => {
          await context.authority?.revalidate();
          return get(credential.token, path, context.signal);
        });
        await context.authority?.revalidate();
        return result;
      }
      if (operation === 'clone') {
        const parsed = repositoryCloneRequestSchema.safeParse(input);
        if (!parsed.success || !options.clone || !context.authority)
          throw new ConnectorInvokeError('repository_invalid_input', '当前无法克隆仓库，请重新选择目标文件夹。');
        const result = await get(credential.token, `/repos/${encodeURIComponent(parsed.data.owner)}/${encodeURIComponent(parsed.data.repo)}`, context.signal);
        return repositoryCloneResult(await options.clone({ request: parsed.data, repository: repository(provider, result.json), token: credential.token, login: credential.login, authority: context.authority }));
      }
      if (operation === 'clone-project') {
        const parsed = repositoryProjectCloneOperationSchema.safeParse(input);
        if (!parsed.success || !options.cloneProject || !context.authority)
          throw new ConnectorInvokeError('repository_invalid_input', '当前无法从仓库创建项目，请检查项目名称和连接授权。');
        const result = await get(credential.token, `/repos/${encodeURIComponent(parsed.data.owner)}/${encodeURIComponent(parsed.data.repo)}`, context.signal);
        context.signal?.throwIfAborted();
        await context.authority.revalidate();
        const { projectName, ...request } = parsed.data;
        return repositoryCloneResult(await options.cloneProject({ request: { ...request, name: projectName }, repository: repository(provider, result.json), token: credential.token, login: credential.login, authority: context.authority }));
      }
      if ([...repositoryCloneJobOperations, ...repositoryCloneRecoveryOperations].some(item => item.id === operation)) {
        if (!options.cloneJobs) throw new ConnectorInvokeError('repository_unavailable', '当前宿主未接入仓库克隆任务。');
        return invokeRepositoryCloneJob(operation, input, context, provider, options.cloneJobs);
      }
      const schema =
        operation === 'repositories'
          ? repositoryPageSchema
          : operation === 'repository'
            ? repositoryRefSchema
            : operation === 'branches'
              ? repositoryBranchesQuerySchema
              : null;
      const parsed = schema?.safeParse(input);
      if (!parsed?.success)
        throw new ConnectorInvokeError('repository_invalid_input', '仓库请求参数不合法。');
      const params = parsed.data;
      if (operation === 'repository' && 'owner' in params) {
        const result = await get(
          credential.token,
          `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}`,
          context.signal
        );
        return { repository: repository(provider, result.json) };
      }
      const page = 'page' in params ? params.page : 1,
        perPage = 'perPage' in params ? params.perPage : 30;
      const path =
        operation === 'repositories'
          ? '/user/repos'
          : `/repos/${encodeURIComponent((params as { owner: string }).owner)}/${encodeURIComponent((params as { repo: string }).repo)}/branches`;
      const query = new URLSearchParams({ page: String(page), per_page: String(perPage) });
      if (operation === 'repositories') {
        query.set('sort', 'updated');
        query.set('direction', 'desc');
      }
      const result = await get(credential.token, `${path}?${query}`, context.signal);
      if (!Array.isArray(result.json) || result.json.length > perPage) throw invalid();
      // No arbitrary Link URL is followed. Request the next numbered page only.
      const link = result.headers?.link;
      const hasMore =
        provider === 'github' && typeof link === 'string'
          ? /rel="next"/.test(link)
          : result.json.length === perPage;
      if (operation === 'repositories')
        return { repositories: result.json.map((row) => repository(provider, row)), page, hasMore };
      return {
        branches: result.json.map((value) => {
          const row = object(value),
            commit = object(row?.commit);
          if (
            !row ||
            typeof row.name !== 'string' ||
            !row.name.length ||
            row.name.length > 255 ||
            [...row.name].some(
              (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
            ) ||
            !oid(commit?.sha)
          )
            throw invalid();
          return { name: row.name, commit: oid(commit?.sha)!, protected: row.protected === true };
        }),
        page,
        hasMore
      };
    }
  };
}
export function createRepositoryHostingPlugin(
  provider: RepositoryProvider,
  options: RepositoryHostingOptions = {}
) {
  return createConnectorPlugin(createRepositoryHostingConnector(provider, options));
}
