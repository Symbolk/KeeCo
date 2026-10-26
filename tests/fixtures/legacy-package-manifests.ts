/**
 * Embedded baseline runtime package manifests (P12c batch 6 b-3a), copied
 * verbatim from the legacy backend packagedata directory
 * (agent/integration/migration/packagedata/<key>/package.v1alpha1.yaml).
 * These are product data assets: the draft read surface falls back to them
 * when an agent has no draft row yet (source='package', version=0).
 */

const BASELINE_PACKAGE_YAMLS: Readonly<Record<string, string>> = {
  artifacttrace: `
apiVersion: sandbox.tlaic.io/v1alpha1
kind: AgentRuntimePackage
metadata:
  key: artifacttrace
  version: 0.8.6+tlaic.1
  displayName: ArtifactTrace Workspace
  description: Immutable install profile for the KeeCo ArtifactTrace runtime overlay
  # MigrationBlocked: spec.image.ref is still a placeholder digest. See
  # deploy/agents/artifacttrace/migration-blocked.json and deploy/runtime/artifacttrace/SOURCE.lock.
spec:
  image:
    ref: registry.invalid/tlaic/artifacttrace@sha256:0000000000000000000000000000000000000000000000000000000000000000
  process:
    useImageDefaults: false
    entrypoint: [/usr/local/bin/artifacttrace-entrypoint]
    arguments: [serve, --host, 0.0.0.0, --port, '8080']
    workingDirectory: /workspace
    environment:
      - name: TLAIC_MANAGED_MODE
        source: literal
        value: 'true'
      - name: TLAIC_PUBLIC_PREFIX
        source: literal
        value: ./
      - name: TLAIC_CREDENTIAL_REF
        source: managedProjection
        binding: runtime-credential
      - name: TLAIC_RUNTIME_GENERATION
        source: managedProjection
        binding: runtime-generation
      - name: TLAIC_RUNTIME_SPEC_HASH
        source: managedProjection
        binding: runtime-spec-hash
      - name: TLAIC_CREDENTIAL_EXCHANGE_URL
        source: systemService
        binding: credential-exchange
      - name: TLAIC_CREDENTIAL_CONFIRM_URL
        source: systemService
        binding: credential-confirm
      - name: TLAIC_MODEL_EGRESS
        source: systemService
        binding: model-egress
  services:
    - name: ui
      protocol: http
      containerPort: 8080
      primary: true
      required: true
      webSocket: true
      readiness: { kind: http, path: /health, timeoutSeconds: 5 }
      liveness: { kind: http, path: /health, timeoutSeconds: 5 }
      transport: { kind: websocket, path: /ws, timeoutSeconds: 5 }
  storage:
    - slot: workspace
      class: persistent
      mountPath: /workspace
      owner: { uid: 10001, gid: 10001 }
      mode: 448
      writer: workload
      capacityMB: 4096
      atomicWriteRequired: true
  initialization:
    - id: artifacttrace-workspace-v1
      kind: ensureDirectories
      targetPaths: [/workspace]
      revision: '1'
  modelEgress:
    protocols: [openai, anthropic]
    bindingProfile: standard-env
  configuration:
    strategy: replace
    atomicWrite: true
    changeImpact: restart
    sensitiveFields: [apiKey, token, accessToken, clientSecret]
  operatorConfig:
    - name: TLAIC_OPERATOR_LOG_LEVEL
      type: string
      required: false
      default: info
      sensitive: false
      changeImpact: reload
    - name: TLAIC_OPERATOR_MAX_CONCURRENT
      type: number
      required: false
      default: '4'
      sensitive: false
      changeImpact: restart
    - name: TLAIC_OPERATOR_WORKSPACE_LABEL
      type: string
      required: false
      default: ''
      sensitive: false
      changeImpact: reload
  configProjection:
    - targetPath: /workspace/.at/settings.json
      format: json
      strategy: merge
      mappings:
        - source: literal.managedMode
          pointer: /managedMode
          merge: replace
        - source: exchange.modelsProvider
          pointer: /modelProviders/tlaic
          merge: replace
        - source: exchange.defaultModel
          pointer: /defaultModel
          merge: replace
        - source: exchange.plugins
          pointer: /mcpServers
          merge: append-by-key
  lifecycle:
    stopSignal: SIGTERM
    startupGraceSeconds: 45
    stopDeadlineSeconds: 30
    preserveDataOnRestart: true
    preserveDataOnReplace: true
    preserveDataOnRollback: true
  resources:
    cpuUnits: 2
    memoryMB: 2048
    pidsLimit: 256
    ephemeralStorageMB: 1024
  security:
    runAs: { uid: 10001, gid: 10001 }
    dropBeforeWorkload: true
    noNewPrivileges: true
    readOnlyRootFS: true
    capabilityDrop: [ALL]
    seccompProfile: runtime/default
    userNamespace: true
    additionalGroups: [10001]
  compatibility:
    minPlatformVersion: 1.0.0
    maxPlatformVersion: 1.x
    dataSchemaVersion: '1'
  environments:
    - key: linux-amd64
      os: linux
      architecture: amd64
      runtimeAPI: docker>=1.44
      cgroupMode: any
      dnsRequired: true
      locale: C.UTF-8
      filesystemFeatures: [atomic-rename, posix-owner-mode, read-only-rootfs]
    - key: linux-arm64
      os: linux
      architecture: arm64
      runtimeAPI: docker>=1.44
      cgroupMode: any
      dnsRequired: true
      locale: C.UTF-8
      filesystemFeatures: [atomic-rename, posix-owner-mode, read-only-rootfs]
`,
  'tl-claw': `
apiVersion: sandbox.tlaic.io/v1alpha1
kind: AgentRuntimePackage
metadata:
  key: tl-claw
  version: 2026.5.27
  displayName: TL-Claw Workspace
  description: Immutable install profile for the current TL-Claw/OpenClaw runtime line
  # MigrationBlocked: spec.image.ref is still a placeholder digest. See
  # deploy/agents/tl-claw/migration-blocked.json and deploy/runtime/tl-claw/SOURCE.lock.
spec:
  image:
    ref: registry.invalid/tlaic/tl-claw@sha256:0000000000000000000000000000000000000000000000000000000000000000
  process:
    useImageDefaults: false
    entrypoint: [/opt/tlaic/tl-claw-entrypoint]
    arguments: [node, /app/openclaw.mjs, gateway, --allow-unconfigured, --bind, lan, --port, '18789']
    workingDirectory: /app
    environment:
      - name: TLAIC_MANAGED_MODE
        source: literal
        value: 'true'
      - name: TLAIC_CREDENTIAL_REF
        source: managedProjection
        binding: runtime-credential
      - name: TLAIC_RUNTIME_GENERATION
        source: managedProjection
        binding: runtime-generation
      - name: TLAIC_RUNTIME_SPEC_HASH
        source: managedProjection
        binding: runtime-spec-hash
      - name: TLAIC_CREDENTIAL_EXCHANGE_URL
        source: systemService
        binding: credential-exchange
      - name: TLAIC_CREDENTIAL_CONFIRM_URL
        source: systemService
        binding: credential-confirm
      - name: TLAIC_MODEL_EGRESS
        source: systemService
        binding: model-egress
  services:
    - name: ui
      protocol: http
      containerPort: 14200
      primary: true
      required: true
      webSocket: true
      readiness: { kind: http, path: /healthz, timeoutSeconds: 5 }
      liveness: { kind: http, path: /healthz, timeoutSeconds: 5 }
      transport: { kind: websocket, path: /api/gateway, timeoutSeconds: 5 }
    - name: control-gateway
      protocol: http
      containerPort: 18789
      required: true
      readiness: { kind: http, path: /healthz, timeoutSeconds: 5 }
      liveness: { kind: http, path: /healthz, timeoutSeconds: 5 }
  storage:
    - slot: home
      class: persistent
      mountPath: /home/node
      owner: { uid: 1000, gid: 1000 }
      mode: 448
      writer: workload
      capacityMB: 4096
      atomicWriteRequired: true
  initialization:
    - id: openclaw-home-v1
      kind: ensureDirectories
      targetPaths: [/home/node]
      revision: '1'
  modelEgress:
    protocols: [openai, anthropic]
    bindingProfile: standard-env
  configuration:
    strategy: merge
    atomicWrite: true
    changeImpact: restart
    sensitiveFields: [apiKey, token, password]
  operatorConfig:
    - name: TLAIC_OPERATOR_LOG_LEVEL
      type: string
      required: false
      default: info
      sensitive: false
      changeImpact: reload
    - name: TLAIC_OPERATOR_MAX_CONCURRENT
      type: number
      required: false
      default: '4'
      sensitive: false
      changeImpact: restart
    - name: TLAIC_OPERATOR_WORKSPACE_LABEL
      type: string
      required: false
      default: ''
      sensitive: false
      changeImpact: reload
  configProjection:
    - targetPath: /home/node/.openclaw/openclaw.json
      format: json
      strategy: merge
      mappings:
        - source: literal.emptyObject
          pointer: /models/providers
          merge: replace
        - source: exchange.modelsProvider
          pointer: /models/providers/tlaic
          merge: replace
        - source: exchange.providerDefaultModel
          pointer: /agents/defaults/model/primary
          merge: replace
        - source: exchange.runtimeControlToken
          pointer: /gateway/auth
          merge: replace
  lifecycle:
    stopSignal: SIGTERM
    startupGraceSeconds: 45
    stopDeadlineSeconds: 30
    preserveDataOnRestart: true
    preserveDataOnReplace: true
    preserveDataOnRollback: true
  resources:
    cpuUnits: 2
    memoryMB: 2048
    pidsLimit: 512
    ephemeralStorageMB: 1024
  security:
    runAs: { uid: 1000, gid: 1000 }
    dropBeforeWorkload: true
    noNewPrivileges: true
    readOnlyRootFS: true
    capabilityDrop: [ALL]
    seccompProfile: runtime/default
    userNamespace: true
  compatibility:
    minPlatformVersion: 1.0.0
    maxPlatformVersion: 1.x
    dataSchemaVersion: '2026.05'
  environments:
    - key: linux-amd64
      os: linux
      architecture: amd64
      runtimeAPI: docker>=1.44
      cgroupMode: any
      dnsRequired: true
      locale: C.UTF-8
      filesystemFeatures: [atomic-rename, posix-owner-mode, read-only-rootfs]
    - key: linux-arm64
      os: linux
      architecture: arm64
      runtimeAPI: docker>=1.44
      cgroupMode: any
      dnsRequired: true
      locale: C.UTF-8
      filesystemFeatures: [atomic-rename, posix-owner-mode, read-only-rootfs]
`
};

/** Legacy PackageManifestCatalog.ManifestYAML: trimmed key, unknown → null. */
export function baselinePackageManifestYaml(packageKey: string): string | null {
  const key = packageKey.trim();
  if (key === '') return null;
  return BASELINE_PACKAGE_YAMLS[key] ?? null;
}

export const BASELINE_PACKAGE_KEYS: readonly string[] = Object.keys(BASELINE_PACKAGE_YAMLS);
