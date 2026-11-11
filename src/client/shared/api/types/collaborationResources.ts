export type ResourceKind = 'artifact' | 'material';

export type ResourceStatus = 'draft' | 'in_progress' | 'reviewing' | 'completed' | 'archived';

export interface ResourceSource {
  kind: 'document' | 'attachment';
  id: string;
  version: number;
  digest: string;
  name: string;
  mediaType?: string;
  sizeBytes?: number;
}

export interface CollaborationResource {
  id: string;
  collaborationId: string;
  kind: ResourceKind;
  type:
    | 'document'
    | 'design'
    | 'spreadsheet'
    | 'code'
    | 'dataset'
    | 'presentation'
    | 'report'
    | 'other';
  title: string;
  summary: string;
  status: ResourceStatus;
  folderPath: string;
  tags: string[];
  matterId?: string;
  derivedFromId?: string;
  source: ResourceSource;
  sourceOwnerId: string;
  runId?: string;
  activityId?: string;
  revision: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export type SaveResourceRequest = Pick<
  CollaborationResource,
  | 'collaborationId'
  | 'kind'
  | 'type'
  | 'title'
  | 'summary'
  | 'status'
  | 'folderPath'
  | 'tags'
  | 'matterId'
  | 'derivedFromId'
  | 'source'
> & { requestId: string; expectedRevision: number };
