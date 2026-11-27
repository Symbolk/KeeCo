import { apiGet, apiRequest } from './client';
import { interfaceCopy as copy } from '../interfaceCopy';

export type CreatorReviewKind = 'agent' | 'skill' | 'plugin';
export interface CreatorReview {
  id: string;
  tenantId: string;
  tenantName: string;
  submittedBy: string;
  kind: CreatorReviewKind;
  workId: string;
  title: string;
  sourceVersion: string;
  decision: 'pending' | 'returned' | 'approved';
  delivery:
    | 'awaiting_publish'
    | 'published'
    | 'withdrawn'
    | 'superseded'
    | 'not_ready'
    | 'withdraw_pending'
    | null;
  reason: string;
  submittedAt: string;
  reviewedAt: string | null;
  targetId: string | null;
}
interface ReviewPage {
  reviews: CreatorReview[];
  nextCursor: string | null;
}
export interface EmployeeReviews extends ReviewPage {
  targets: { id: string; name: string }[];
  desktop?: boolean;
  unavailable?: string[];
}
export type CreatorReviewDetail = CreatorReview & {
  inspection:
    | {
        kind: 'agent';
        spec: unknown;
        issues: { severity: string; path: string; message: string }[];
        attachmentRequired: boolean;
      }
    | { kind: 'skill'; entry: string; manifest: unknown }
    | { kind: 'plugin'; digest: string; files: string[]; manifest: unknown; codeApproved: boolean };
};
export type CreatorReviewCommand =
  | { action: 'approve' | 'publish' }
  | { action: 'return' | 'withdraw'; reason: string }
  | { action: 'approve-code'; digest: string };

const employeePath = '/api/self/v1/creator-reviews';
const adminPath = '/api/v1/agent-center/creator-reviews';

export const creatorReviews = {
  employee: (
    query?: { kind: CreatorReviewKind; workId: string; beforeId?: string },
    signal?: AbortSignal
  ) => apiGet<EmployeeReviews>(employeePath, { query, signal, inheritTenantScope: false }),
  submit: (body: { kind: CreatorReviewKind; sourceId: string; tenantId: string }) =>
    apiRequest<CreatorReview>(employeePath, { body, inheritTenantScope: false }),
  inbox: (
    query: { kind: CreatorReviewKind; tenantId: string; beforeId?: string },
    signal: AbortSignal
  ) => apiGet<ReviewPage>(adminPath, { query, signal }),
  detail: (id: string, query: { kind: CreatorReviewKind; tenantId: string }, signal: AbortSignal) =>
    apiGet<CreatorReviewDetail>(adminPath + '/' + id, { query, signal }),
  file: (
    id: string,
    query: { kind: CreatorReviewKind; tenantId: string; path: string },
    signal: AbortSignal
  ) => apiGet<{ content: string }>(adminPath + '/' + id + '/file', { query, signal }),
  command: (
    id: string,
    query: { kind: CreatorReviewKind; tenantId: string },
    body: CreatorReviewCommand
  ) => apiRequest<CreatorReview>(adminPath + '/' + id, { query, body })
};

const statusLabels = {
  pending: '待企业审核',
  returned: '已退回修改',
  awaiting_publish: '审核通过，待发布',
  published: '企业已发布',
  withdrawn: '企业已下架',
  superseded: '已被新版本替代',
  not_ready: '发布尚未就绪',
  withdraw_pending: '下架尚未完成'
} as const;

export function creatorReviewStatus(review: CreatorReview) {
  return copy(
    statusLabels[
      review.decision === 'approved' ? (review.delivery ?? 'awaiting_publish') : review.decision
    ]
  );
}
