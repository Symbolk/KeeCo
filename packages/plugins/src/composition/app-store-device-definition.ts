import { appStoreManifestSchema } from '@keeco/contracts';
import { descriptionDigest, type AppStoreSourceInput } from '@keeco/app-store/portable';

export const LEGACY_DEVICE_APPLICATION_REVISION = '2026.11.02.1';
export const DEVICE_APPLICATION_REVISION = '2026.11.02.2';
export const DEVICE_APPLICATION_PERMISSIONS = [
  'computer.open',
  'computer.observe',
  'computer.act',
  'computer.close'
] as const;
/** Immutable description of the KeeCo device-operation domain, not an OS permission or native readiness claim. */
export function legacyDeviceApplicationDescription(): AppStoreSourceInput {
  const manifest = appStoreManifestSchema.parse({
    schemaVersion: 1 as const,
    hosts: ['mobile' as const],
    systemEssential: true,
    capabilities: [
      {
        key: 'computer',
        name: '设备操作',
        systemApp: 'computer',
        role: 'native' as const,
        operations: [...DEVICE_APPLICATION_PERMISSIONS]
      }
    ],
    permissions: [...DEVICE_APPLICATION_PERMISSIONS]
  });
  const artifact = JSON.stringify({
    format: 'keeco-native-description',
    schemaVersion: 1,
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'computer',
    revision: LEGACY_DEVICE_APPLICATION_REVISION,
    predecessor: null,
    manifest,
    implementation: 'apps/mobile/host/trusted-device-execution-entries.ts',
    abi: 'keeco-device-execution-v1',
    runtimeHealth: false
  });
  return {
    sourceIdentity: 'keeco.native-descriptions',
    sourceKey: 'computer',
    revision: LEGACY_DEVICE_APPLICATION_REVISION,
    predecessor: null,
    item: {
      kind: 'system-app',
      name: '设备操作',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner'
    },
    version: {
      label: LEGACY_DEVICE_APPLICATION_REVISION,
      artifactDigest: descriptionDigest(artifact),
      manifest
    },
    artifact
  };
}

/** Forward revision; the shipped .1 artifact/digest remains immutable. */
export function deviceApplicationDescription(): AppStoreSourceInput {
  const legacy = legacyDeviceApplicationDescription();
  const manifest = appStoreManifestSchema.parse({
    ...legacy.version.manifest,
    permissions: [...DEVICE_APPLICATION_PERMISSIONS, 'computer.query'],
    capabilities: legacy.version.manifest.capabilities.map((cap) => ({
      ...cap,
      operations: [...DEVICE_APPLICATION_PERMISSIONS, 'computer.query']
    }))
  });
  const artifact = JSON.stringify({
    ...JSON.parse(legacy.artifact),
    revision: DEVICE_APPLICATION_REVISION,
    predecessor: LEGACY_DEVICE_APPLICATION_REVISION,
    manifest
  });
  return {
    ...legacy,
    revision: DEVICE_APPLICATION_REVISION,
    predecessor: LEGACY_DEVICE_APPLICATION_REVISION,
    version: {
      ...legacy.version,
      label: DEVICE_APPLICATION_REVISION,
      manifest,
      artifactDigest: descriptionDigest(artifact)
    },
    artifact
  };
}
