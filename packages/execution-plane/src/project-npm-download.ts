import { SafeWebTransport, WebSearchError, type NetworkRequest } from '@keeco/websearch';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createNpmDependencySnapshot,
  inspectNpmDependencies,
  npmDependencyLimits,
  npmIntegrity,
  type NpmDependencyArchive,
  type NpmDependencyPlan
} from './project-npm-dependencies.js';

/** Exact public tarball targets only; no redirects, credential URLs or ambient proxies. */
export function publicNpmArchiveUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('npm_dependency_registry_unsupported');
  }
  if (
    url.href !== value ||
    url.origin !== 'https://registry.npmjs.org' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+\/-\/[A-Za-z0-9._+-]+\.tgz$/.test(url.pathname)
  )
    throw new Error('npm_dependency_registry_unsupported');
  return url.href;
}

/** A trusted adapter seam for isolated tests; request data cannot supply a transport. */
export function createNpmDependencyRuntime(
  transport: Pick<SafeWebTransport, 'request' | 'close'> = new SafeWebTransport({
    proxyMode: 'direct'
  }),
  native = false
) {
  async function requestArchive(request: NetworkRequest, validate: () => Promise<void>) {
    for (let attempt = 0; ; attempt++) {
      request.signal.throwIfAborted();
      await validate();
      try {
        const response = await transport.request(request);
        await response.revalidate();
        if (
          attempt === 2 ||
          response.truncated ||
          response.finalUrl !== request.url ||
          ![429, 502, 503, 504].includes(response.statusCode)
        )
          return response;
      } catch (error) {
        if (
          attempt === 2 ||
          !(error instanceof WebSearchError) ||
          error.code !== 'upstream_error' ||
          !['connection_failed', 'proxy_connection_failed'].includes(error.reason)
        )
          throw error;
      }
      await delay(250 * 2 ** attempt, undefined, { signal: request.signal });
    }
  }
  return {
    inspect: (input: Parameters<typeof inspectNpmDependencies>[0]) => {
      const plan = inspectNpmDependencies(input, native);
      for (const entry of plan.packages) publicNpmArchiveUrl(entry.url);
      return plan;
    },
    bind: (input: Parameters<typeof createNpmDependencySnapshot>[0]) =>
      createNpmDependencySnapshot(input, native),
    close: () => transport.close(),
    async download(input: {
      tenantId: string;
      plan: NpmDependencyPlan;
      signal: AbortSignal;
      validate(): Promise<void>;
    }): Promise<readonly NpmDependencyArchive[]> {
      // Reject the entire plan before the first request, including unsupported later packages.
      const targets = input.plan.packages.map((entry) => ({
        ...entry,
        url: publicNpmArchiveUrl(entry.url)
      }));
      const archives: NpmDependencyArchive[] = [];
      let total = 0;
      const stop = new AbortController();
      const signal = AbortSignal.any([input.signal, stop.signal]);
      const fetchArchive = async (index: number) => {
        const target = targets[index]!;
        signal.throwIfAborted();
        const response = await requestArchive(
          {
            tenantId: input.tenantId,
            url: target.url,
            authorizeUrl: publicNpmArchiveUrl,
            signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
            purpose: 'fetch',
            redirects: false,
            allowTruncation: false,
            limit: Math.min(
              npmDependencyLimits.archiveBytes,
              npmDependencyLimits.totalBytes - total
            ),
            policy: async () => {
              await input.validate();
              return { internetBlacklist: [], internalWhitelist: [] };
            }
          },
          input.validate
        );
        signal.throwIfAborted();
        if (response.statusCode !== 200 || response.truncated || response.finalUrl !== target.url)
          throw new Error('npm_dependency_download_failed');
        total += response.body.length;
        if (!response.body.length || total > npmDependencyLimits.totalBytes)
          throw new Error('npm_dependency_limit_exceeded');
        const integrity = npmIntegrity(target.integrity);
        if (
          createHash(integrity.algorithm).update(response.body).digest('base64') !==
          integrity.digest
        )
          throw new Error('npm_dependency_integrity_mismatch');
        archives[index] = { integrity: target.integrity, bytes: response.body };
      };
      // Verify the route and the first archive before starting additional requests.
      if (targets.length) await fetchArchive(0);
      let next = 1;
      const worker = async () => {
        try {
          while (next < targets.length && !signal.aborted) await fetchArchive(next++);
        } catch (error) {
          stop.abort(error);
        }
      };
      await Promise.all(Array.from({ length: Math.min(8, targets.length) }, worker));
      signal.throwIfAborted();
      return archives;
    }
  };
}
