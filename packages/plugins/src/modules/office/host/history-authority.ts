import type { InvocationContext } from '@keeco/agent-runtime';
import type { ReviewScope } from '@keeco/plugins/documents';

export type OfficeHistoryAuthority = (invocation: {
  runId: string;
  principal: Pick<
    InvocationContext['principal'],
    'tenantId' | 'workspaceId' | 'subjectId' | 'subjectKind'
  >;
}) => Promise<ReviewScope[] | null>;
