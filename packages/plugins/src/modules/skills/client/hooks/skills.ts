import { useAssetDisplay } from '@keeco/shared/assetLocalization';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationOptions
} from '@tanstack/react-query';
import type {
  ApiError,
  CreateTenantSkillRequest,
  CreateTenantSkillRevisionRequest,
  OpenSkillMarketView,
  RevokeTenantSkillRevisionRequest,
  SearchSkillImportsRequest,
  SkillAssetMetadataView,
  SkillImportListingView,
  SkillImportPreviewView,
  SkillImportRequest,
  SkillImportResultView,
  StandardPackageSkillView,
  TenantSkillRevisionRevocationView,
  TenantSkillRevisionView,
  TenantSkillView
} from '@keeco/shared/api';
import { selfSkillsApi, tenantSkillsApi } from '@keeco/plugins/skills/client/api/endpoints';
import { installedSkillCatalogKey, queryKeys } from '@keeco/shared/hooks/queryKeys';
import { unwrap, type QueryOpts } from '@keeco/shared/hooks/querySupport';

export function useTenantSkills(options?: QueryOpts<TenantSkillView[]>) {
  const displayAsset = useAssetDisplay();
  return useQuery<TenantSkillView[], ApiError>({
    queryKey: queryKeys.tenantSkills.skills,
    queryFn: async () => unwrap(await tenantSkillsApi.listSkills()),
    select: (data) => data.map(displayAsset),
    ...options
  });
}

export function useSelfSkills(options?: QueryOpts<TenantSkillView[]>) {
  const displayAsset = useAssetDisplay();
  return useQuery<TenantSkillView[], ApiError>({
    queryKey: queryKeys.selfSkills.skills,
    queryFn: async () => unwrap(await selfSkillsApi.listSkills()),
    select: (data) => data.map(displayAsset),
    ...options
  });
}

export function useStandardPackageSkills(options?: QueryOpts<StandardPackageSkillView[]>) {
  const displayAsset = useAssetDisplay();
  return useQuery<StandardPackageSkillView[], ApiError>({
    queryKey: queryKeys.selfSkills.standardPackages,
    queryFn: async () => unwrap(await selfSkillsApi.listStandardPackageSkills()),
    select: (data) => data.map(displayAsset),
    ...options
  });
}

export function useSelfSkill(id: string | undefined, options?: QueryOpts<TenantSkillView>) {
  const displayAsset = useAssetDisplay();
  return useQuery<TenantSkillView, ApiError>({
    queryKey: queryKeys.selfSkills.skill(id ?? 'none'),
    queryFn: () => selfSkillsApi.getSkill(id ?? ''),
    select: (data) => displayAsset(data),
    ...options,
    enabled: (options?.enabled ?? true) && Boolean(id)
  });
}

export function useSelfSkillRevision(
  revisionId: string | undefined,
  options?: QueryOpts<TenantSkillRevisionView>
) {
  return useQuery<TenantSkillRevisionView, ApiError>({
    queryKey: queryKeys.selfSkills.skillRevisions(revisionId ?? 'none'),
    queryFn: () => selfSkillsApi.getSkillRevision(revisionId ?? ''),
    ...options,
    enabled: (options?.enabled ?? true) && Boolean(revisionId)
  });
}

export function useSelfSkillAsset(digest: string | undefined, options?: QueryOpts<string>) {
  return useQuery<string, ApiError>({
    queryKey: queryKeys.selfSkills.skillAsset(digest ?? 'none'),
    queryFn: () => selfSkillsApi.readSkillAsset(digest ?? ''),
    ...options,
    enabled: (options?.enabled ?? true) && Boolean(digest)
  });
}

export function useTenantSkillRevision(
  revisionId: string | undefined,
  options?: QueryOpts<TenantSkillRevisionView>
) {
  return useQuery<TenantSkillRevisionView, ApiError>({
    queryKey: queryKeys.tenantSkills.skillRevisions(revisionId ?? 'none'),
    queryFn: () => tenantSkillsApi.getSkillRevision(revisionId ?? ''),
    enabled: (options?.enabled ?? true) && Boolean(revisionId),
    ...options
  });
}

export function useUpdateTenantSkillProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: Partial<CreateTenantSkillRequest> & { id: string }) =>
      tenantSkillsApi.updateSkillProfile(id, body),
    onSuccess: (_, input) => {
      void qc.invalidateQueries({ queryKey: installedSkillCatalogKey });
      void qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
      void qc.invalidateQueries({ queryKey: queryKeys.selfSkills.skills });
      void qc.invalidateQueries({ queryKey: queryKeys.selfSkills.skill(input.id) });
    }
  });
}

export function useCreateTenantSkill(
  options?: UseMutationOptions<TenantSkillView, ApiError, CreateTenantSkillRequest>
) {
  const qc = useQueryClient();
  return useMutation<TenantSkillView, ApiError, CreateTenantSkillRequest>({
    mutationFn: (body) => tenantSkillsApi.createSkill(body),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
      qc.invalidateQueries({ queryKey: queryKeys.selfSkills.skills });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useDeleteTenantSkill(
  options?: UseMutationOptions<void, ApiError, { skillId: string }>
) {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { skillId: string }>({
    ...options,
    mutationFn: ({ skillId }) => tenantSkillsApi.deleteSkill(skillId),
    onSuccess: (...args) => {
      void qc.invalidateQueries({ queryKey: installedSkillCatalogKey });
      qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
      qc.invalidateQueries({ queryKey: queryKeys.selfSkills.skills });
      options?.onSuccess?.(...args);
    }
  });
}

export function useCreateTenantSkillRevision(
  options?: UseMutationOptions<
    TenantSkillRevisionView,
    ApiError,
    { skillId: string; enterpriseId?: string } & CreateTenantSkillRevisionRequest
  >
) {
  const qc = useQueryClient();
  return useMutation<
    TenantSkillRevisionView,
    ApiError,
    { skillId: string; enterpriseId?: string } & CreateTenantSkillRevisionRequest
  >({
    mutationFn: ({ skillId, enterpriseId, ...body }) =>
      tenantSkillsApi.createSkillRevision(skillId, body, enterpriseId),
    onSuccess: (...args) => {
      qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
      options?.onSuccess?.(...args);
    },
    ...options
  });
}

export function useRevokeTenantSkillRevision(
  options?: UseMutationOptions<
    TenantSkillRevisionRevocationView,
    ApiError,
    { revisionId: string } & RevokeTenantSkillRevisionRequest
  >
) {
  const qc = useQueryClient();
  return useMutation<
    TenantSkillRevisionRevocationView,
    ApiError,
    { revisionId: string } & RevokeTenantSkillRevisionRequest
  >({
    ...options,
    mutationFn: ({ revisionId, reasonCode }) =>
      tenantSkillsApi.revokeSkillRevision(revisionId, { reasonCode }),
    onSuccess: (...args) => {
      void qc.invalidateQueries({ queryKey: installedSkillCatalogKey });
      qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
      qc.invalidateQueries({
        queryKey: queryKeys.tenantSkills.skillRevisions(args[1].revisionId)
      });
      options?.onSuccess?.(...args);
    }
  });
}

export function useUploadTenantSkillAsset(
  options?: UseMutationOptions<
    SkillAssetMetadataView,
    ApiError,
    { content: string; mediaType: string; enterpriseId?: string }
  >
) {
  return useMutation<
    SkillAssetMetadataView,
    ApiError,
    { content: string; mediaType: string; enterpriseId?: string }
  >({
    mutationFn: ({ content, mediaType, ...scope }) =>
      tenantSkillsApi.uploadSkillAsset(content, mediaType, scope),
    ...options
  });
}

export function useSearchSkillImports(
  options?: UseMutationOptions<SkillImportListingView[], ApiError, SearchSkillImportsRequest>
) {
  return useMutation<SkillImportListingView[], ApiError, SearchSkillImportsRequest>({
    mutationFn: async (body) => {
      const response = await tenantSkillsApi.searchSkillImports(body);
      return response.data ?? [];
    },
    ...options
  });
}

export function useOpenSkillMarkets(options?: QueryOpts<OpenSkillMarketView[]>) {
  return useQuery<OpenSkillMarketView[], ApiError>({
    queryKey: [...queryKeys.tenantSkills.skills, 'open-skill-markets'],
    queryFn: async () => {
      const response = await tenantSkillsApi.listSkillImportMarkets();
      return response.data ?? [];
    },
    ...options
  });
}

export function usePreviewSkillImport(
  options?: UseMutationOptions<SkillImportPreviewView, ApiError, SkillImportRequest>
) {
  return useMutation<SkillImportPreviewView, ApiError, SkillImportRequest>({
    mutationFn: (body) => tenantSkillsApi.previewSkillImport(body),
    ...options
  });
}

export function useImportOpenSkill(
  options?: UseMutationOptions<SkillImportResultView, ApiError, SkillImportRequest>
) {
  const qc = useQueryClient();
  return useMutation<SkillImportResultView, ApiError, SkillImportRequest>({
    ...options,
    mutationFn: (body) => tenantSkillsApi.importSkill(body),
    onSuccess: (...args) => {
      void qc.invalidateQueries({ queryKey: installedSkillCatalogKey });
      qc.invalidateQueries({ queryKey: queryKeys.tenantSkills.skills });
      qc.invalidateQueries({ queryKey: queryKeys.selfSkills.skills });
      options?.onSuccess?.(...args);
    }
  });
}
