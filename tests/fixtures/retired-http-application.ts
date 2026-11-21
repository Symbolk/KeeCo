import { appStoreManifestSchema } from '@keeco/contracts';
import { descriptionDigest, type AppStoreSourceInput } from '@keeco/plugin-platform/resources';

const HTTP_APP_SOURCE_KEY = 'http-service';
const HTTP_APP_REVISION = '2026.11.01.1';
const manifest = appStoreManifestSchema.parse({
  schemaVersion: 1,
  hosts: ['desktop'],
  capabilities: [
    {
      key: 'http',
      name: 'HTTP 请求',
      systemApp: null,
      role: 'external',
      operations: ['get', 'post']
    }
  ],
  permissions: ['connector.http-request.get', 'connector.http-request.post'],
  configuration: [{ key: 'credential', kind: 'secret-reference', required: true }],
  presentation: {
    summary: '访问已授权的 HTTPS 服务。',
    body: '选择本机已授权的服务后发送 GET 或 POST 请求。服务地址与令牌由原授权记录管理，应用配置只保存凭据引用。\n\n每次调用仍需对应操作授权。停用或卸载此安装会阻止后续调用，不会删除服务端内容或其他安装使用的原授权。'
  }
});
const item = {
  kind: 'external-app' as const,
  name: 'HTTP 服务',
  summary: '访问已授权的 HTTPS 服务。',
  publisherName: 'KeeCo',
  visibility: 'owner' as const
};
const artifact = JSON.stringify({
  format: 'keeco-native-description',
  schemaVersion: 1,
  sourceIdentity: 'keeco.native-descriptions',
  sourceKey: HTTP_APP_SOURCE_KEY,
  revision: HTTP_APP_REVISION,
  predecessor: null,
  contentKind: 'data-only',
  implementationCodeHashed: false,
  signature: false,
  runtimeHealth: false,
  permissionIntegration: 'pending',
  hostPreparation: 'pending',
  item,
  manifest,
  implementations: [
    {
      path: 'packages/plugins/src/builtin/connectors/http-request/connector.ts',
      symbol: 'httpRequestConnectorDefinition',
      operations: ['get', 'post'],
      authorization:
        'Current installation, explicit credential reference, original invocation authorization and final egress authority.'
    }
  ],
  gaps: ['Web and mobile installation consumers are not provided by this release.']
});
const encoded = JSON.stringify({
  sourceIdentity: 'keeco.native-descriptions',
  sourceKey: HTTP_APP_SOURCE_KEY,
  revision: HTTP_APP_REVISION,
  predecessor: null,
  item,
  version: { label: '1.0.0', artifactDigest: descriptionDigest(artifact), manifest },
  artifact
} satisfies AppStoreSourceInput);

/** Historical source bytes, used only to exercise upgrades from the retired release. */
export const httpAppDescription = (): AppStoreSourceInput => JSON.parse(encoded);
