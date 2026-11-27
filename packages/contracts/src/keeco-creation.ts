export const keecoCreationPlugin = {
  entryId: 'keeco-creation',
  packageName: '@keeco/plugins/authoring',
  uiKey: 'keeco.creation',
  version: '0.1.0'
} as const;

export const keecoCreationKinds = ['Skill', 'Agent', 'Plugin', 'Workflow'] as const;
export type KeeCoCreationKind = (typeof keecoCreationKinds)[number];

export interface KeeCoCreationFile {
  path: string;
  text: string;
}

export interface KeeCoCreationRelease {
  id: string;
  kind: KeeCoCreationKind;
  title: string;
  version: string;
  resourceId: string;
  revisionId: string;
}

export type KeeCoCreationSource = Omit<KeeCoCreationRelease, 'id' | 'version'>;

export type KeeCoCreationMemberTarget =
  | { mode: 'create'; parentKey: string; kind: KeeCoCreationKind }
  | { mode: 'optimize'; memberKey: string };

export interface KeeCoCreationFileChange {
  path: string;
  before: string | null;
  after: string | null;
}

export interface KeeCoCreationCandidate {
  id: string;
  createdAt: string;
  brief?: string;
  digest: string;
  kind: KeeCoCreationKind;
  title: string;
  version: string;
  baseId: string | null;
  files: KeeCoCreationFile[];
  changes: KeeCoCreationFileChange[];
  memberChange?: {
    mode: KeeCoCreationMemberTarget['mode'];
    memberKey: string;
    changes: KeeCoCreationFileChange[];
  };
  members: { key: string; owner: string | null; title: string; kind: string; uses: string[] }[];
  operations: string[];
  dependencies: string[];
  permissions: string[];
  release: KeeCoCreationRelease | null;
}
