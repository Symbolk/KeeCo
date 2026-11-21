/**
 * Skill Hub hooks — read + acquire over the remote skill sources. Search is
 * POST (upstream protocol), everything else reads through backend routes;
 * acquisition mutations invalidate the installed list because install state
 * is a local receipt, never a remote counter.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { skillHubApi } from '@keeco/plugins/skills/client/api/skillHub';
import {
  type SkillHubAcquisitionPreview,
  type SkillHubAcquisitionView,
  type SkillHubDetail,
  type SkillHubFilePreview,
  type SkillHubFilesystem,
  type SkillHubInstalledView,
  type SkillHubSearchInput,
  type SkillHubSearchPage,
  type SkillHubSourceView,
  type SkillHubUseFactView
} from '@keeco/shared/api/types/skillHub';
import { ApiError } from '@keeco/shared/api/errors';
import { installedSkillCatalogKey, queryKeys } from '@keeco/shared/hooks/queryKeys';

type QueryOptions<T> = Omit<
  import('@tanstack/react-query').UseQueryOptions<T, ApiError>,
  'queryKey' | 'queryFn'
>;

function unwrap<T>(payload: { data: T }): T {
  return payload.data;
}

export function useSkillHubSources(options?: QueryOptions<SkillHubSourceView[]>) {
  return useQuery<SkillHubSourceView[], ApiError>({
    queryKey: queryKeys.skillHub.sources,
    queryFn: async () => unwrap(await skillHubApi.listSources()),
    ...options
  });
}

export function useSkillHubSearch(
  input: SkillHubSearchInput,
  options?: QueryOptions<SkillHubSearchPage>
) {
  return useQuery<SkillHubSearchPage, ApiError>({
    queryKey: queryKeys.skillHub.search(input),
    queryFn: async () => unwrap(await skillHubApi.search(input)),
    ...options
  });
}

export function useSkillHubDetail(
  sourceKey: string | undefined,
  remoteAssetId: string | undefined,
  options?: QueryOptions<SkillHubDetail>
) {
  return useQuery<SkillHubDetail, ApiError>({
    queryKey: queryKeys.skillHub.detail(sourceKey ?? 'none', remoteAssetId ?? 'none'),
    queryFn: async () => unwrap(await skillHubApi.detail(sourceKey!, remoteAssetId!)),
    enabled: (options?.enabled ?? true) && Boolean(sourceKey && remoteAssetId),
    ...options
  });
}

export function useSkillHubFilesystem(
  sourceKey: string | undefined,
  remoteAssetId: string | undefined,
  version: string | undefined,
  options?: QueryOptions<SkillHubFilesystem>
) {
  return useQuery<SkillHubFilesystem, ApiError>({
    queryKey: queryKeys.skillHub.filesystem(
      sourceKey ?? 'none',
      remoteAssetId ?? 'none',
      version ?? 'none'
    ),
    queryFn: async () => unwrap(await skillHubApi.filesystem(sourceKey!, remoteAssetId!, version!)),
    enabled: (options?.enabled ?? true) && Boolean(sourceKey && remoteAssetId && version),
    ...options
  });
}

export function useSkillHubFilePreview(
  sourceKey: string | undefined,
  remoteAssetId: string | undefined,
  version: string | undefined,
  path: string | undefined,
  options?: QueryOptions<SkillHubFilePreview>
) {
  return useQuery<SkillHubFilePreview, ApiError>({
    queryKey: queryKeys.skillHub.file(
      sourceKey ?? 'none',
      remoteAssetId ?? 'none',
      version ?? 'none',
      path ?? 'none'
    ),
    queryFn: async () =>
      unwrap(await skillHubApi.filePreview(sourceKey!, remoteAssetId!, version!, path!)),
    enabled: (options?.enabled ?? true) && Boolean(sourceKey && remoteAssetId && version && path),
    ...options
  });
}

export function useSkillHubInstalled(options?: QueryOptions<SkillHubInstalledView[]>) {
  return useQuery<SkillHubInstalledView[], ApiError>({
    queryKey: queryKeys.skillHub.installed,
    queryFn: async () => (await skillHubApi.listInstalled()).data,
    ...options
  });
}

export function useSkillHubUseFacts(
  filter: { skillId?: string; useKind?: string; limit?: number } = {},
  options?: QueryOptions<SkillHubUseFactView[]>
) {
  return useQuery<SkillHubUseFactView[], ApiError>({
    queryKey: queryKeys.skillHub.useFacts(filter),
    queryFn: async () => (await skillHubApi.listUseFacts(filter)).data,
    ...options
  });
}

/** The in-place acquisition flow: preview (server verifies the exact
 *  version's package) then confirm (re-download + digest equality). */
export function useSkillHubAcquisition() {
  const queryClient = useQueryClient();
  const preview = useMutation<
    SkillHubAcquisitionPreview,
    ApiError,
    {
      sourceKey: string;
      remoteAssetId: string;
      version: string;
    }
  >({
    mutationFn: async (input) => unwrap(await skillHubApi.previewAcquisition(input))
  });
  const confirm = useMutation<
    SkillHubAcquisitionView,
    ApiError,
    { acquisitionId?: string; token?: string }
  >({
    mutationFn: async (input) => {
      const result = unwrap(await skillHubApi.confirmAcquisition(input));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.skillHub.installed }),
        queryClient.invalidateQueries({ queryKey: installedSkillCatalogKey })
      ]);
      await queryClient.invalidateQueries({ queryKey: ['skillHub', 'search'] });
      await queryClient.invalidateQueries({ queryKey: queryKeys.selfSkills.skills });
      return result;
    }
  });
  return { preview, confirm };
}

export function useRecordSkillDiscovery() {
  return useMutation<
    { result: 'created' | 'replayed' },
    ApiError,
    {
      skillId: string;
      revisionId?: string;
      sessionId?: string;
    }
  >({
    mutationFn: async (input) => unwrap(await skillHubApi.recordDiscovery(input))
  });
}
