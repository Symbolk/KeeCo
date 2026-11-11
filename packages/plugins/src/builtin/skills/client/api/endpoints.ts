import { apiCommand, apiQuery, apiRemove, apiRequest } from '@keeco/shared/api/client';
import type {
  CreateTenantSkillRequest,
  CreateTenantSkillRevisionRequest,
  ListResponse,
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
} from '@keeco/shared/api/types';

export const tenantSkillsApi = {
  listSkills: () => apiQuery<ListResponse<TenantSkillView>>('/api/v1/skill'),
  getSkill: (id: string) =>
    apiQuery<TenantSkillView>('/api/v1/skill/detail', {
      query: { id }
    }),
  updateSkillProfile: (id: string, body: Partial<CreateTenantSkillRequest>) =>
    apiCommand<TenantSkillView>('/api/v1/skill/profile', body, { query: { id } }),
  createSkill: (body: CreateTenantSkillRequest) =>
    apiCommand<TenantSkillView>('/api/v1/skill', body),
  deleteSkill: (id: string) =>
    apiRemove<void>('/api/v1/skill/delete', {
      query: { id }
    }),
  listSkillRevisions: (id: string) =>
    apiQuery<ListResponse<Pick<TenantSkillRevisionView, 'id' | 'revisionNumber'>>>(
      '/api/v1/skill/revisions',
      { query: { id } }
    ),
  createSkillRevision: (
    id: string,
    body: CreateTenantSkillRevisionRequest,
    enterpriseId?: string
  ) =>
    apiCommand<TenantSkillRevisionView>('/api/v1/skill/revisions', body, {
      query: { id, enterpriseId }
    }),
  getSkillRevision: (revisionId: string) =>
    apiQuery<TenantSkillRevisionView>('/api/v1/skill/revisions/detail', {
      query: { id: revisionId }
    }),
  revokeSkillRevision: (revisionId: string, body: RevokeTenantSkillRevisionRequest) =>
    apiCommand<TenantSkillRevisionRevocationView>('/api/v1/skill/revisions/revocations', body, {
      query: { id: revisionId }
    }),
  uploadSkillAsset: (
    content: string | Blob,
    mediaType: string,
    options?: { expectedDigest?: string; enterpriseId?: string }
  ) =>
    apiRequest<SkillAssetMetadataView>('/api/v1/skill/assets', {
      rawBody: typeof content === 'string' ? new TextEncoder().encode(content) : content,
      headers: { 'Content-Type': 'application/octet-stream' },
      query: { mediaType, ...options }
    }),
  readSkillAsset: (digest: string, revisionId?: string, editorScope?: string) =>
    apiQuery<{ content: string }>('/api/v1/skill/assets/detail', {
      query: {
        digest,
        revisionId,
        enterpriseId: editorScope,
        format: editorScope ? 'edit' : 'content'
      }
    }).then(({ content }) => content),
  searchSkillImports: (body: SearchSkillImportsRequest) =>
    apiCommand<{ data: SkillImportListingView[] }>('/api/v1/skill-imports/search', body),
  listSkillImportMarkets: () =>
    apiQuery<{ data: OpenSkillMarketView[] }>('/api/v1/skill-imports/markets'),
  previewSkillImport: (body: SkillImportRequest) =>
    apiCommand<SkillImportPreviewView>('/api/v1/skill-imports/preview', body),
  importSkill: (body: SkillImportRequest) =>
    apiCommand<SkillImportResultView>('/api/v1/skill-imports', body)
};

export const selfSkillsApi = {
  listSkills: () => apiQuery<ListResponse<TenantSkillView>>('/api/self/v1/skill'),
  listStandardPackageSkills: () =>
    apiQuery<ListResponse<StandardPackageSkillView>>('/api/v1/skill/standard-packages'),
  getSkill: (id: string) =>
    apiQuery<TenantSkillView>('/api/self/v1/skill/detail', {
      query: { id }
    }),
  getSkillRevision: (revisionId: string) =>
    apiQuery<TenantSkillRevisionView>('/api/self/v1/skill/revisions/detail', {
      query: { id: revisionId }
    }),
  readSkillAsset: (digest: string) =>
    apiQuery<{ content: string }>('/api/self/v1/skill/assets/detail', {
      query: { digest, format: 'content' }
    }).then(({ content }) => content)
};
