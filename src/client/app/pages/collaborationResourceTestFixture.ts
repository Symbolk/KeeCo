import type { CollaborationResource } from '@keeco/shared/api/types/collaborationResources';
export const savedResource: CollaborationResource = {
  id: 'resource-1',
  collaborationId: 'collab-1',
  kind: 'artifact',
  type: 'presentation',
  title: '发布演示',
  summary: '已审核的项目介绍',
  status: 'reviewing',
  folderPath: '交付/演示',
  tags: ['交付'],
  source: {
    kind: 'document',
    id: 'doc-1',
    version: 3,
    digest: `sha256:${'a'.repeat(64)}`,
    name: 'deck.pptx'
  },
  sourceOwnerId: 'owner',
  revision: 7,
  createdBy: 'owner',
  updatedBy: 'reviewer',
  createdAt: '2026-09-01T00:00:00Z',
  updatedAt: '2026-09-12T00:00:00Z',
  runId: 'run-1'
};
