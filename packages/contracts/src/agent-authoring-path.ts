const agentAuthoringPaths = new Set(
  [
    '',
    '/detail',
    '/draft',
    '/draft/update',
    '/draft/conversations',
    '/draft/conversations/apply',
    '/draft/editor-document',
    '/draft/editor-document/update',
    '/draft/validation',
    '/revisions',
    '/revisions/detail',
    '/revisions/pin',
    '/candidates',
    '/candidates/build',
    '/candidates/admission',
    '/candidates/admission-decisions',
    '/candidates/admission-decisions/revocations',
    '/releases',
    '/releases/revocations'
  ].map((path) => `/api/v1/agents${path}`)
);
/** Only explicit authoring/publication targets; execution and personal-use are never management selectors. */
export const agentManagementOperation = (path: string): boolean => agentAuthoringPaths.has(path);

const workflowAuthoringPaths = new Set(
  [
    '',
    '/detail',
    '/rename',
    '/draft',
    '/draft/save',
    '/draft/validation',
    '/editor-document',
    '/editor-document/save',
    '/approvers'
  ].map((path) => `/api/v1/workflows${path}`)
);

export const workflowManagementOperation = (path: string): boolean =>
  workflowAuthoringPaths.has(path);
export const enterpriseAuthoringOperation = (path: string): boolean =>
  agentManagementOperation(path) || workflowManagementOperation(path);
