import type {
  AppDetail,
  AppInstallation,
  AppInstallationDetail,
  ResolvedAppCapability
} from '@keeco/contracts';

export const applicationFixtureId = (n: number) =>
  `019f0000-0000-7000-8000-${n.toString().padStart(12, '0')}`;
export const applicationFixture: AppDetail = {
  app: {
    id: applicationFixtureId(1),
    key: 'example.notes',
    kind: 'external',
    meta: {
      name: '知识库',
      summary: '搜索工作资料',
      tags: ['智能体'],
      categories: ['creation'],
      publisher: { name: 'Example' }
    },
    owner: { kind: 'local-owner', id: applicationFixtureId(2) },
    visibility: 'owner',
    publication: { versionId: applicationFixtureId(3), revision: 1 },
    createdAt: '2026-11-12T00:00:00.000Z'
  },
  version: {
    id: applicationFixtureId(3),
    appId: applicationFixtureId(1),
    artifactDigest: `sha256:${'a'.repeat(64)}`,
    appYaml: 'schemaVersion: 1\n',
    createdAt: '2026-11-12T00:00:00.000Z',
    revokedAt: null,
    definition: {
      schemaVersion: 1,
      key: 'example.notes',
      version: '1.0.0',
      kind: 'external',
      meta: {
        name: '知识库',
        summary: '搜索工作资料',
        tags: ['智能体'],
        categories: ['creation'],
        publisher: { name: 'Example' }
      },
      components: [{ key: 'remote', driver: 'mcp', connection: 'notes' }],
      capabilities: [
        {
          key: 'search',
          title: '搜索资料',
          description: '搜索已连接的知识库内容',
          kind: 'action',
          implementation: { component: 'remote', export: 'search' },
          permissionKeys: []
        }
      ],
      entrypoints: [
        { key: 'use', title: '在会话中使用', action: 'use-in-session', capabilityKeys: ['search'] }
      ],
      requirements: {
        hosts: ['desktop'],
        connections: [
          {
            key: 'notes',
            adapter: 'mcp',
            required: true,
            configurationSchema: { type: 'object', additionalProperties: false }
          }
        ],
        configurationSchema: { type: 'object', additionalProperties: false }
      },
      permissions: [],
      dependencies: []
    }
  }
};
export const applicationInstallationFixture: AppInstallation = {
  id: applicationFixtureId(4),
  appId: applicationFixture.app.id,
  owner: applicationFixture.app.owner,
  target: { kind: 'local-device', host: 'desktop', hostId: applicationFixtureId(5) },
  requestedVersionId: applicationFixture.version.id,
  effective: { versionId: applicationFixture.version.id, revisionId: applicationFixtureId(6) },
  configuration: {},
  connectionIds: [],
  grantIds: [],
  desiredState: 'enabled',
  observedState: 'ready',
  failure: null,
  controlRevision: 1,
  createdAt: '2026-11-12T00:00:00.000Z',
  updatedAt: '2026-11-12T00:00:00.000Z'
};
export const applicationInstallationDetailFixture: AppInstallationDetail = {
  ...applicationFixture,
  installation: applicationInstallationFixture
};
export const applicationCapabilityFixture: ResolvedAppCapability = {
  id: applicationFixtureId(7),
  appId: applicationFixture.app.id,
  versionId: applicationFixture.version.id,
  installationId: applicationInstallationFixture.id,
  installationRevisionId: applicationFixtureId(6),
  controlRevision: 1,
  key: 'search',
  title: '搜索资料',
  description: '搜索已连接的知识库内容',
  kind: 'action',
  inputSchema: { type: 'object' },
  availability: { state: 'authorization-required', reason: '使用时检查授权' }
};

export const applicationSessionSelectionFixture = {
  installationId: applicationInstallationFixture.id,
  revisionId: applicationInstallationFixture.effective!.revisionId,
  capabilityIds: [applicationCapabilityFixture.id]
};
