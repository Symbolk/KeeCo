import { LocalizedTextInput } from '@keeco/components/advanced/LocalizedTextInput';
import { assetDisplayView } from '@keeco/shared/assetLocalization';
import { assetLocalization, localizedAsset } from '@keeco/contracts';
import { SaveButton } from '@keeco/components/basic/Controls';
import {
  Alert,
  App,
  Button,
  Descriptions,
  Form,
  Grid,
  Radio,
  Select,
  Space,
  Spin,
  Steps,
  Switch,
  Tag
} from '@keeco/components/basic';
import { ProCard } from '@keeco/components/advanced/ProControls';
import { CheckCircle2, Code2, Play, Rocket, Save, Settings2, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAdminRouteQuery } from '../../../routing';
import {
  agentLifecycleApi,
  ApiError,
  createClientIdempotencyKey,
  selfModelsApi,
  type RuntimePackageImageRegistryCredentials,
  type SandboxPackageManifest,
  type SandboxRuntimePackageDraft,
  type SandboxRuntimePackageImageInspection
} from '@keeco/shared/api';
import type { AgentSpec } from '@keeco/shared/agent-lifecycle';
import {
  useAgent,
  useAgentPlugins,
  useAgentDraft,
  useAgentReleaseCatalog,
  useAgentReleases,
  useAgentRuntimePackageDraft,
  useCreateAgent,
  useCreateAgentGrant,
  useStartAgentConstruction,
  useSelfModelsAuthoring,
  useTenantAgentGrants,
  useTenantSkills,
  useUpdateAgentDraft,
  useUpdateAgentRuntimePackageDraft,
  useUsers,
  useValidateAgentRuntimePackageDraft
} from '@keeco/shared/hooks';
import { ProPageContainer } from '@keeco/components/advanced';
import { OciStudioStepLayout } from './components/OciStudioStepLayout';
import { agentLibraryPath } from './agentRoutes';
import {
  OciImageSelectionStep,
  type OciImageSelectionValues
} from './components/OciImageSelectionStep';
import {
  OciRuntimeDefinitionEditor,
  type OciRuntimeDefinitionEditorHandle
} from './components/OciRuntimeDefinitionEditor';
import { OciConfigInjectionWorkspace } from './components/OciConfigInjectionWorkspace';
import { SandboxInstallationConfigurationPanel } from './components/SandboxInstallationConfigurationPanel';
import { SandboxRuntimeWorkspacePanel } from './components/SandboxRuntimeWorkspacePanel';
import { VISIBILITY_SCOPE_OPTIONS } from './components/sandboxManifestConstants';
import { buildAgentKey } from '@keeco/shared/authoring/agentWorkflow/authoringIdentity';
import {
  applyRegisteredPackageBaseline,
  createDockerAgentSpec,
  createDockerImageSourceReference,
  createDockerPackageManifest,
  runtimePackageKeyFromInspection,
  validateDockerAgentImageReference,
  withArtifactRevisionDigest,
  withPrimaryArtifactService
} from '@keeco/shared/authoring/agentWorkflow/model/dockerAgentHubDraft';
import {
  isOciImageSourceKind,
  ociImageAcquisition,
  parseOciImageInputReference,
  restoreOciImageSourceKind,
  shouldInspectImageFromLocalDaemon,
  type OciImageSourceKind
} from '@keeco/shared/authoring/agentWorkflow/model/ociImageSource';
import { applyAllImageSuggestionsExceptEnv } from '@keeco/shared/authoring/agentWorkflow/model/sandboxManifestImageSuggestions';
import {
  buildPublishPluginProviderSelections,
  executeAgentPublishFlow
} from '@keeco/shared/authoring/agentWorkflow/model/agentPublishFlow';
import {
  applyOciConfigInjection,
  ociConfigInjectionIssues,
  readInjectedFiles,
  readModelEnvironmentNames
} from '@keeco/shared/authoring/agentWorkflow/model/ociConfigInjection';
import {
  applyOciDeploymentConfiguration,
  applyOciModelPin,
  buildOciModelPickerOptions,
  materializeOciResourceDependencies,
  ociConfigurationIssues,
  readOciDeploymentConfiguration,
  readOciModelDependency,
  type OciDeploymentConfiguration
} from '@keeco/shared/authoring/agentWorkflow/model/ociStudioConfiguration';
import './agentImportStudio.css';

type OciStudioStep = 'source' | 'configuration' | 'release' | 'operations';

interface PluginValues {
  modelCatalogId: string;
}

interface ReleaseValues {
  channel: 'stable' | 'beta' | 'canary';
  releaseNotes?: import('@keeco/contracts').AssetText;
}

interface AuthorizationValues {
  visibilityScope: 'tenant' | 'private' | 'users';
  userIds?: string[];
  pinned: boolean;
}

const journey: Array<{ key: OciStudioStep; title: string }> = [
  { key: 'source', title: '选择镜像' },
  { key: 'configuration', title: '配置' },
  { key: 'release', title: '发布' },
  { key: 'operations', title: '授权安装' }
];

const statusLabels: Record<string, string> = {
  accepted: '已接收',
  active: '已启用',
  blocked: '已阻断',
  building_artifacts: '生成中',
  cancelled: '已取消',
  cancelling: '取消中',
  candidate_ready: '已准备',
  converting: '处理中',
  dead_letter: '执行失败',
  failed: '失败',
  failed_permanent: '失败',
  fetching: '读取中',
  needs_resolution: '需要处理',
  parsing: '解析中',
  pending: '等待中',
  queued: '排队中',
  resolving_dependencies: '准备中',
  revoked: '已撤销',
  running: '运行中',
  succeeded: '已完成',
  suspended: '已暂停',
  validating: '校验中',
  waiting: '等待中'
};

const scopeLabels: Record<string, string> = {
  private: '仅自己',
  tenant: '全体成员',
  users: '指定成员'
};

function statusLabel(value?: string, fallback = '等待开始') {
  return value ? (statusLabels[value] ?? value) : fallback;
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiError && error.isConflict) {
    return '配置已更新，请重新确认';
  }
  if (error instanceof ApiError && error.code === 'server_error') {
    return `${fallback}（服务器错误）`;
  }
  if (
    error instanceof Error &&
    error.message === 'persistent storage requires atomic rename and POSIX owner/mode support'
  ) {
    return '持久化存储配置无效';
  }
  return error instanceof Error ? error.message : fallback;
}

export default function OciStudioPage() {
  const { tid: tenantId } = useAdminRouteQuery();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { message } = App.useApp();
  const screens = Grid.useBreakpoint();
  const [pluginForm] = Form.useForm<PluginValues>();
  const [releaseForm] = Form.useForm<ReleaseValues>();
  const [authorizationForm] = Form.useForm<AuthorizationValues>();
  const agentId = searchParams.get('id')?.trim() || undefined;
  const requestedStep = searchParams.get('step');
  const resolvedStep =
    requestedStep === 'deployment' || requestedStep === 'definition'
      ? 'configuration'
      : requestedStep;
  const step: OciStudioStep = journey.some((item) => item.key === resolvedStep)
    ? (resolvedStep as OciStudioStep)
    : agentId
      ? 'configuration'
      : 'source';

  const requestedSource = searchParams.get('source');
  const preferredSource = isOciImageSourceKind(requestedSource) ? requestedSource : undefined;
  const [inspection, setInspection] = useState<SandboxRuntimePackageImageInspection>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [activeReleaseId, setActiveReleaseId] = useState<string>();
  const [configurationSpec, setConfigurationSpec] = useState<AgentSpec>();
  const [configurationManifest, setConfigurationManifest] = useState<SandboxPackageManifest>();
  const [configurationDraftVersion, setConfigurationDraftVersion] = useState<number>();
  const [configurationRuntimeDraftVersion, setConfigurationRuntimeDraftVersion] =
    useState<number>();
  const [configurationDirty, setConfigurationDirty] = useState(false);
  const [definitionDirty, setDefinitionDirty] = useState(false);
  const [installationVerified, setInstallationVerified] = useState(false);
  const definitionEditorRef = useRef<OciRuntimeDefinitionEditorHandle>(null);

  const createAgent = useCreateAgent();
  const updateAgentDraft = useUpdateAgentDraft();
  const updateRuntimeDraft = useUpdateAgentRuntimePackageDraft();
  const validateRuntimeDraft = useValidateAgentRuntimePackageDraft();
  const startConstruction = useStartAgentConstruction();
  const createGrant = useCreateAgentGrant();

  const agentQuery = useAgent(agentId);
  const agentDraftQuery = useAgentDraft(agentId, { retry: 1 });
  const runtimeDraftQuery = useAgentRuntimePackageDraft(agentId, { retry: 1 });
  const releasesQuery = useAgentReleases(agentId, {
    enabled: Boolean(agentId) && (step === 'release' || step === 'operations')
  });
  const releaseCatalogQuery = useAgentReleaseCatalog(undefined, {
    enabled:
      Boolean(agentId) &&
      (step === 'release' || step === 'operations') &&
      Boolean(releasesQuery.data?.length || activeReleaseId)
  });
  const grantsQuery = useTenantAgentGrants(undefined, {
    enabled: Boolean(agentId) && (step === 'release' || step === 'operations')
  });
  const usersQuery = useUsers({ enabled: Boolean(agentId) && step === 'operations' });
  const modelsQuery = useSelfModelsAuthoring({
    scopeKey: `oci-studio:${tenantId}:${agentId ?? 'new'}`,
    enabled: Boolean(agentId) && step === 'configuration'
  });
  const pluginsQuery = useAgentPlugins({
    enabled: Boolean(agentId) && (step === 'configuration' || step === 'release')
  });
  const skillsQuery = useTenantSkills({
    enabled: Boolean(agentId) && (step === 'configuration' || step === 'release')
  });

  const savedReference = runtimeDraftQuery.data?.manifest.spec.image.ref ?? '';
  const savedInputReference = savedReference;
  const initialSource = restoreOciImageSourceKind(
    undefined,
    undefined,
    preferredSource,
    savedReference
  );
  const parsedInput = parseOciImageInputReference(savedInputReference);
  const sourceInitialValues = useMemo<Partial<OciImageSelectionValues>>(
    () => ({
      ...assetLocalization(agentDraftQuery.data?.spec.metadata),
      name:
        assetLocalization(agentDraftQuery.data?.spec.metadata).name ?? agentQuery.data?.name ?? '',
      description:
        assetLocalization(agentDraftQuery.data?.spec.metadata).description ??
        localizedAsset(agentDraftQuery.data?.spec.metadata ?? {}, 'zh-CN').description,
      imageRepository: parsedInput.repository,
      imageVersion: parsedInput.version,
      localImageRef: initialSource === 'local_image' ? savedInputReference : undefined
    }),
    [
      agentDraftQuery.data?.spec.metadata,
      agentQuery.data?.name,
      initialSource,
      parsedInput.repository,
      parsedInput.version,
      savedInputReference
    ]
  );

  const agentGrant = (grantsQuery.data ?? []).find((entry) => entry.grant.agentId === agentId);
  const latestRelease = releasesQuery.data?.at(0);
  const effectiveReleaseId = activeReleaseId ?? latestRelease?.id;
  const projectedRelease = (releaseCatalogQuery.data ?? []).find(
    (release) => release.releaseId === effectiveReleaseId
  );
  const authorizationScope = Form.useWatch('visibilityScope', authorizationForm) ?? 'tenant';
  const persistedConfiguration = readOciDeploymentConfiguration(agentDraftQuery.data?.spec);
  const persistedModel = readOciModelDependency(agentDraftQuery.data?.spec);
  const selectedModelCatalogId = Form.useWatch('modelCatalogId', pluginForm) ?? persistedModel?.id;

  useEffect(() => {
    const draft = agentDraftQuery.data;
    if (!draft) return;
    const runtimeVersion = runtimeDraftQuery.data?.version;
    if (
      draft.version === configurationDraftVersion &&
      runtimeVersion === configurationRuntimeDraftVersion
    ) {
      return;
    }
    if (configurationDirty) return;
    if (draft.version !== configurationDraftVersion) {
      setConfigurationSpec(structuredClone(draft.spec));
      setConfigurationDraftVersion(draft.version);
    }
    setConfigurationRuntimeDraftVersion(runtimeVersion);
    if (runtimeDraftQuery.data?.manifest) {
      setConfigurationManifest(structuredClone(runtimeDraftQuery.data.manifest));
    }
    setConfigurationDirty(false);
    pluginForm.setFieldsValue({
      modelCatalogId: readOciModelDependency(draft.spec)?.id
    });
  }, [
    agentDraftQuery.data,
    pluginForm,
    configurationDirty,
    configurationDraftVersion,
    configurationRuntimeDraftVersion,
    runtimeDraftQuery.data
  ]);

  const stepAvailable = (key: OciStudioStep) => {
    if (key === 'source') return true;
    if (key === 'configuration') {
      return Boolean(agentId && runtimeDraftQuery.data);
    }
    if (key === 'release') {
      return Boolean(
        agentId &&
        runtimeDraftQuery.data &&
        persistedConfiguration.deploymentTarget &&
        persistedModel?.id &&
        !configurationDirty &&
        !definitionDirty
      );
    }
    return Boolean(latestRelease);
  };

  function selectStep(nextStep: OciStudioStep, extra?: Record<string, string>) {
    setError(undefined);
    const next = new URLSearchParams(searchParams);
    next.set('step', nextStep);
    for (const [key, value] of Object.entries(extra ?? {})) next.set(key, value);
    setSearchParams(next, { replace: true });
  }

  useEffect(() => {
    if (
      !agentId ||
      !savedReference ||
      inspection?.resolvedImageRef === savedReference ||
      (step !== 'source' && step !== 'configuration')
    ) {
      return;
    }
    let cancelled = false;
    const request = shouldInspectImageFromLocalDaemon(initialSource, savedReference)
      ? agentLifecycleApi.inspectRuntimePackageLocalImage(savedReference)
      : agentLifecycleApi.inspectRuntimePackageImage(agentId, savedReference);
    void request
      .then((result) => {
        if (!cancelled) setInspection(result);
      })
      .catch(() => {
        // The saved manifest is still editable when registry metadata is no longer reachable.
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, initialSource, inspection?.resolvedImageRef, savedReference, step]);

  useEffect(() => {
    if (searchParams.get('step') !== 'deployment' && searchParams.get('step') !== 'definition') {
      return;
    }
    const next = new URLSearchParams(searchParams);
    next.set('step', 'configuration');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  async function resolveImage(
    values: OciImageSelectionValues,
    source: OciImageSourceKind,
    archive?: File
  ) {
    if (source === 'docker_archive') {
      if (!archive && savedReference) {
        return agentLifecycleApi.inspectRuntimePackageLocalImage(savedReference);
      }
      if (!archive) throw new Error('请选择 Docker 镜像压缩包');
      return agentLifecycleApi.inspectRuntimePackageImageArchive(archive);
    }
    if (source === 'local_image') {
      if (!values.localImageRef?.trim()) throw new Error('请选择本地 Docker 镜像');
      return agentLifecycleApi.inspectRuntimePackageLocalImage(values.localImageRef.trim());
    }
    const imageSource = createDockerImageSourceReference({
      repository: values.imageRepository,
      version: values.imageVersion
    });
    if (!imageSource.reference) throw new Error(imageSource.error || '镜像信息格式不正确');
    const savedRegistryReference = savedInputReference || savedReference;
    const savedRegistryInput = parseOciImageInputReference(savedRegistryReference);
    const canReuseSavedImage = Boolean(
      agentId &&
      savedReference &&
      source === initialSource &&
      (source === 'public_registry' || source === 'private_registry') &&
      (imageSource.reference === savedRegistryReference ||
        (!values.imageVersion?.trim() &&
          values.imageRepository.trim().toLowerCase() ===
            savedRegistryInput.repository.trim().toLowerCase()))
    );
    if (canReuseSavedImage) {
      return inspection ?? agentLifecycleApi.inspectRuntimePackageImage(agentId!, savedReference);
    }
    let credentials: RuntimePackageImageRegistryCredentials | undefined;
    if (source === 'private_registry') {
      if (!values.registryUsername?.trim() || !values.registryPassword) {
        throw new Error('私网镜像需要填写用户名与访问令牌');
      }
      credentials = {
        username: values.registryUsername.trim(),
        password: values.registryPassword
      };
    }
    return agentLifecycleApi.resolveRuntimePackageImageStream(
      imageSource.reference,
      () => undefined,
      credentials
    );
  }

  async function saveImage(
    values: OciImageSelectionValues,
    source: OciImageSourceKind,
    archive?: File
  ) {
    setPending(true);
    setError(undefined);
    try {
      const resolved = await resolveImage(values, source, archive);
      const invalid = validateDockerAgentImageReference(resolved.resolvedImageRef);
      if (invalid) throw new Error(`镜像仓库未返回有效摘要：${invalid}`);
      setInspection(resolved);
      const name = localizedAsset(values, 'zh-CN').name;
      if (!name) throw new Error('请至少填写一种语言的名称');
      const description = localizedAsset(values, 'zh-CN').description;

      if (!agentId) {
        const packageKey = runtimePackageKeyFromInspection(resolved);
        const input = {
          ...assetLocalization(values),
          key: packageKey || buildAgentKey(name),
          name: assetLocalization(values).name ?? { zh: name },
          description: assetLocalization(values).description ?? { zh: description },
          imageReference: resolved.resolvedImageRef
        };
        const agent = await createAgent.mutateAsync({
          name: input.name,
          spec: createDockerAgentSpec(input)
        });
        let registeredBaseline: SandboxRuntimePackageDraft | undefined;
        try {
          const candidate = await agentLifecycleApi.getRuntimePackageDraft(agent.id);
          if (candidate.source === 'package') registeredBaseline = candidate;
        } catch (loadError) {
          if (!(loadError instanceof ApiError) || ![400, 404].includes(loadError.status))
            throw loadError;
        }
        const base = registeredBaseline
          ? applyRegisteredPackageBaseline(registeredBaseline, input)
          : createDockerPackageManifest(input);
        const saved = await agentLifecycleApi.updateRuntimePackageDraft(agent.id, {
          expectedVersion: 0,
          manifest: base
        });
        const runtimeDraft = registeredBaseline
          ? saved
          : await agentLifecycleApi.updateRuntimePackageDraft(agent.id, {
              expectedVersion: saved.version,
              manifest: applyAllImageSuggestionsExceptEnv(saved.manifest, resolved)
            });
        let authoringDraft = await agentLifecycleApi.getDraft(agent.id);
        const aligned = withPrimaryArtifactService(
          withArtifactRevisionDigest(authoringDraft.spec, resolved.resolvedImageRef),
          runtimeDraft.manifest
        );
        authoringDraft = await agentLifecycleApi.updateDraft(agent.id, {
          expectedVersion: authoringDraft.version,
          spec: aligned
        });
        setSearchParams({ id: agent.id, step: 'configuration', source }, { replace: true });
      } else {
        if (!runtimeDraftQuery.data || !agentDraftQuery.data) throw new Error('运行定义尚未加载');
        const [freshRuntimeDraft, freshAuthoringDraft] = await Promise.all([
          agentLifecycleApi.getRuntimePackageDraft(agentId),
          agentLifecycleApi.getDraft(agentId)
        ]);
        const manifest = applyAllImageSuggestionsExceptEnv(freshRuntimeDraft.manifest, resolved);
        Object.assign(manifest.metadata, assetLocalization(values));
        delete manifest.metadata.displayName;
        manifest.metadata.name = assetLocalization(values).name ?? { zh: name };
        manifest.metadata.description = assetLocalization(values).description ?? {
          zh: description
        };
        const runtimeDraft = await updateRuntimeDraft.mutateAsync({
          agentId,
          expectedVersion: freshRuntimeDraft.version,
          manifest
        });
        const spec = withPrimaryArtifactService(
          withArtifactRevisionDigest(freshAuthoringDraft.spec, resolved.resolvedImageRef),
          runtimeDraft.manifest
        );
        Object.assign(spec.metadata, assetLocalization(values));
        spec.metadata.name = assetLocalization(values).name ?? { zh: name };
        spec.metadata.description = assetLocalization(values).description ?? { zh: description };
        await updateAgentDraft.mutateAsync({
          agentId,
          expectedVersion: freshAuthoringDraft.version,
          spec
        });
        selectStep('configuration', { source });
      }
      void message.success('镜像已解析并固定');
    } catch (saveError) {
      if (saveError instanceof ApiError && saveError.isConflict) {
        await Promise.all([agentDraftQuery.refetch(), runtimeDraftQuery.refetch()]);
      }
      setError(errorMessage(saveError, '镜像保存失败'));
    } finally {
      setPending(false);
    }
  }

  async function saveRuntimeDefinition(
    manifest: SandboxPackageManifest,
    deployment: OciDeploymentConfiguration
  ) {
    if (!agentId || !runtimeDraftQuery.data || !agentDraftQuery.data || !configurationSpec) return;
    setPending(true);
    setError(undefined);
    try {
      const modelCatalogId =
        pluginForm.getFieldValue('modelCatalogId')?.trim() || persistedModel?.id;
      if (!modelCatalogId) throw new Error('请选择要注入的模型');
      let spec = applyOciDeploymentConfiguration(
        withPrimaryArtifactService(
          withArtifactRevisionDigest(configurationSpec, manifest.spec.image.ref),
          manifest
        ),
        deployment
      );
      Object.assign(spec.metadata, assetLocalization(manifest.metadata));
      spec = await pinSelectedModel(spec, modelCatalogId);
      spec = materializeOciResourceDependencies(spec, {
        plugins: pluginsQuery.data ?? [],
        skills: skillsQuery.data ?? []
      });
      const merged = applyOciConfigInjection(manifest, {
        environmentNames: readModelEnvironmentNames(configurationManifest ?? manifest),
        files: readInjectedFiles(configurationManifest ?? manifest),
        includeTools: spec.pluginBindings.length > 0
      });
      const issues = [...ociConfigurationIssues(spec), ...ociConfigInjectionIssues(merged, spec)];
      if (issues.length) throw new Error(issues.join('；'));
      const validation = await validateRuntimeDraft.mutateAsync({ agentId, manifest: merged });
      if (!validation.valid) {
        throw new Error(validation.issues.map((issue) => issue.message).join('；'));
      }
      const [freshRuntimeDraft, freshAuthoringDraft] = await Promise.all([
        agentLifecycleApi.getRuntimePackageDraft(agentId),
        agentLifecycleApi.getDraft(agentId)
      ]);
      const runtimeDraft = await updateRuntimeDraft.mutateAsync({
        agentId,
        expectedVersion: freshRuntimeDraft.version,
        manifest: merged
      });
      const saved = await updateAgentDraft.mutateAsync({
        agentId,
        expectedVersion: freshAuthoringDraft.version,
        spec
      });
      setConfigurationSpec(structuredClone(saved.spec));
      setConfigurationManifest(structuredClone(runtimeDraft.manifest));
      setConfigurationDraftVersion(saved.version);
      setConfigurationDirty(false);
      setDefinitionDirty(false);
      selectStep('release');
      void message.success('配置已保存');
    } catch (saveError) {
      if (saveError instanceof ApiError && saveError.isConflict) {
        await Promise.all([agentDraftQuery.refetch(), runtimeDraftQuery.refetch()]);
      }
      setError(errorMessage(saveError, '配置保存失败'));
    } finally {
      setPending(false);
    }
  }

  function markConfigurationDirty() {
    setConfigurationDirty(true);
    setError(undefined);
  }

  function injectedRuntimeManifest(
    manifest: SandboxPackageManifest,
    spec: AgentSpec
  ): SandboxPackageManifest {
    return applyOciConfigInjection(manifest, {
      environmentNames: readModelEnvironmentNames(manifest),
      files: readInjectedFiles(manifest),
      includeTools: spec.pluginBindings.length > 0
    });
  }

  function editConfiguration(spec: AgentSpec) {
    setConfigurationSpec(spec);
    if (configurationManifest) {
      setConfigurationManifest(injectedRuntimeManifest(configurationManifest, spec));
    }
    markConfigurationDirty();
  }

  async function pinSelectedModel(spec: AgentSpec, modelCatalogId: string) {
    const selectedModel = (modelsQuery.data ?? []).find(
      (model) =>
        model.modelCatalogId === modelCatalogId ||
        model.modelCatalogId?.toLowerCase() === modelCatalogId.toLowerCase()
    );
    if (!selectedModel?.modelCatalogId) throw new Error('所选模型已不在当前授权范围内');
    const revisions = await selfModelsApi.listRevisions(selectedModel.modelCatalogId);
    const modelRevision = revisions.data.find(
      ({ ingressProtocol }) => ingressProtocol === 'openai.chat'
    );
    if (!modelRevision) throw new Error('该模型没有可注入的 OpenAI Chat 版本');
    return applyOciModelPin(spec, {
      modelCatalogId: selectedModel.modelCatalogId,
      revisionDigest: modelRevision.revisionDigest
    });
  }

  async function publish(values: ReleaseValues) {
    if (!agentId) return;
    setPending(true);
    setError(undefined);
    try {
      if (configurationDirty || definitionDirty) {
        throw new Error('请先保存配置');
      }
      const [authoringDraft, runtimeDraft] = await Promise.all([
        agentLifecycleApi.getDraft(agentId),
        agentLifecycleApi.getRuntimePackageDraft(agentId)
      ]);
      const issues = [
        ...ociConfigurationIssues(authoringDraft.spec),
        ...ociConfigInjectionIssues(runtimeDraft.manifest, authoringDraft.spec)
      ];
      if (issues.length) throw new Error(issues.join('；'));
      const { deploymentTarget, sandboxProvider } = readOciDeploymentConfiguration(
        authoringDraft.spec
      );
      const pluginProviderSelections = buildPublishPluginProviderSelections(authoringDraft.spec, {
        plugins: pluginsQuery.data ?? [],
        skills: skillsQuery.data ?? []
      });
      const release = await executeAgentPublishFlow({
        client: {
          listRevisions: agentLifecycleApi.listRevisions,
          startConstruction: (id, body) => startConstruction.mutateAsync({ agentId: id, body }),
          getConstruction: agentLifecycleApi.getConstruction,
          resolveCandidatePlugins: agentLifecycleApi.resolveCandidatePlugins,
          startValidation: agentLifecycleApi.startValidation,
          requestAdmission: agentLifecycleApi.requestAdmission,
          createRelease: agentLifecycleApi.createRelease
        },
        agentId,
        draftVersion: authoringDraft.version,
        digest: authoringDraft.digest,
        releaseNotes: values.releaseNotes ?? {},
        channel: values.channel,
        rolloutConstraints: [
          `deployment-target=${deploymentTarget}`,
          `sandbox-provider=${sandboxProvider}`
        ],
        source: {
          kind: 'oci',
          version: 'oci/v1',
          oci: {
            reference: runtimeDraft.manifest.spec.image.ref,
            inputReference: savedInputReference || runtimeDraft.manifest.spec.image.ref,
            acquisition: ociImageAcquisition(initialSource),
            registryAuthenticationRequired: initialSource === 'private_registry',
            manifest: authoringDraft.spec,
            manifestDraftDigest: runtimeDraft.digest
          }
        },
        pluginProviderSelections,
        idempotencyKey: () => createClientIdempotencyKey('oci-release')
      });
      setActiveReleaseId(release.id);
      await releasesQuery.refetch();
      void releaseCatalogQuery.refetch();
      selectStep('operations');
      void message.success('版本已发布');
    } catch (publishError) {
      setError(errorMessage(publishError, '发布失败'));
    } finally {
      setPending(false);
    }
  }

  async function authorize(values: AuthorizationValues) {
    if (values.visibilityScope === 'users' && !values.userIds?.length) {
      setError('指定成员可见时，至少选择一名成员');
      return;
    }
    setPending(true);
    setError(undefined);
    try {
      let releaseForGrant = projectedRelease;
      for (let attempt = 0; !releaseForGrant && attempt < 4; attempt += 1) {
        const result = await releaseCatalogQuery.refetch();
        releaseForGrant = (result.data ?? []).find(
          (release) => release.releaseId === effectiveReleaseId
        );
        if (!releaseForGrant && attempt < 3) {
          await new Promise((resolve) => window.setTimeout(resolve, 350 * (attempt + 1)));
        }
      }
      if (!releaseForGrant) {
        throw new Error('发布目录尚未同步，请稍后重试');
      }
      await createGrant.mutateAsync({
        releaseId: releaseForGrant.releaseId,
        body: {
          displayName: agentQuery.data ? assetDisplayView(agentQuery.data).name : undefined,
          visibility: {
            scope: values.visibilityScope,
            userIds: values.visibilityScope === 'users' ? (values.userIds ?? []) : []
          },
          pinned: values.pinned
        }
      });
      await grantsQuery.refetch();
      void message.success('授权与安装记录已创建，请完成安装参数并启动运行验证');
    } catch (authorizeError) {
      setError(errorMessage(authorizeError, '授权失败'));
    } finally {
      setPending(false);
    }
  }

  const modelOptions = buildOciModelPickerOptions(modelsQuery.data ?? [], selectedModelCatalogId);
  const runtimeDraft = runtimeDraftQuery.data;

  return (
    <ProPageContainer surface="admin" className="agent-import-studio-page oci-studio-page">
      <ProCard className="agent-import-studio-workspace agent-import-studio-workspace-expanded">
        <div className="agent-import-studio-shell">
          <Steps
            className="agent-import-studio-journey"
            type="navigation"
            size="small"
            responsive={false}
            current={journey.findIndex((item) => item.key === step)}
            onChange={(index) => {
              const target = journey[index];
              if (target && stepAvailable(target.key)) selectStep(target.key);
            }}
            items={journey.map((item) => ({
              title: item.title,
              disabled: !stepAvailable(item.key)
            }))}
          />

          {agentId && (agentDraftQuery.isError || runtimeDraftQuery.isError) ? (
            <Alert
              showIcon
              type={runtimeDraftQuery.data ? 'warning' : 'error'}
              title={errorMessage(runtimeDraftQuery.error ?? agentDraftQuery.error, '草稿加载失败')}
            />
          ) : null}

          <div className="agent-import-studio-step-slot">
            {step === 'source' ? (
              <OciImageSelectionStep
                agentExists={Boolean(agentId)}
                error={error}
                initialSource={initialSource}
                initialValues={sourceInitialValues}
                inspection={inspection}
                pending={pending}
                savedInputReference={savedInputReference}
                savedReference={savedReference}
                onBack={() => navigate(agentLibraryPath(tenantId))}
                onContinue={agentId ? () => selectStep('configuration') : undefined}
                onSubmit={saveImage}
              />
            ) : null}

            {step === 'configuration' ? (
              runtimeDraft && configurationSpec && configurationManifest ? (
                <OciStudioStepLayout
                  footer={
                    <div className="agent-import-studio-actions agent-import-studio-section-actions">
                      <div className="agent-import-studio-action-cluster">
                        <Button onClick={() => selectStep('source')}>上一步</Button>
                      </div>
                      <SaveButton
                        icon={
                          configurationDirty || definitionDirty ? (
                            <Save size={16} />
                          ) : (
                            <Code2 size={16} />
                          )
                        }
                        loading={pending}
                        onClick={() => void definitionEditorRef.current?.submit()}
                      >
                        {configurationDirty || definitionDirty ? '保存并继续' : '进入发布'}
                      </SaveButton>
                    </div>
                  }
                >
                  {error ? (
                    <Alert showIcon type="error" title={error} style={{ marginBottom: 12 }} />
                  ) : null}
                  <OciConfigInjectionWorkspace
                    spec={configurationSpec}
                    manifest={configurationManifest}
                    agentId={agentId}
                    tenantId={tenantId}
                    imageReference={savedReference}
                    imageSource={
                      shouldInspectImageFromLocalDaemon(initialSource, savedReference)
                        ? 'local'
                        : 'registry'
                    }
                    disabled={pending}
                    modelCatalogId={selectedModelCatalogId}
                    modelOptions={modelOptions}
                    modelsLoading={modelsQuery.isLoading}
                    plugins={pluginsQuery.data ?? []}
                    skills={skillsQuery.data ?? []}
                    pluginsLoading={pluginsQuery.isLoading}
                    skillsLoading={skillsQuery.isLoading}
                    onChange={(manifest) => {
                      setConfigurationManifest(manifest);
                      markConfigurationDirty();
                    }}
                    onSpecChange={editConfiguration}
                    onModelChange={(nextModelCatalogId) => {
                      pluginForm.setFieldsValue({ modelCatalogId: nextModelCatalogId });
                      markConfigurationDirty();
                    }}
                    onAddVariable={(variable) =>
                      definitionEditorRef.current?.addEnvironmentVariable(variable)
                    }
                    renderRuntimeDefinition={({ available, compact, onPickDefinition }) => (
                      <OciRuntimeDefinitionEditor
                        ref={compact ? undefined : definitionEditorRef}
                        embedded
                        hideValues={compact}
                        draft={runtimeDraft}
                        deployment={persistedConfiguration}
                        inspection={inspection}
                        pending={pending}
                        pickAvailable={available}
                        onPickDefinition={onPickDefinition}
                        onChange={
                          compact
                            ? undefined
                            : (_, __, dirty) => {
                                setDefinitionDirty(dirty);
                                if (dirty) markConfigurationDirty();
                              }
                        }
                        onSave={compact ? undefined : saveRuntimeDefinition}
                      />
                    )}
                  />
                </OciStudioStepLayout>
              ) : runtimeDraftQuery.isError || agentDraftQuery.isError ? (
                <OciStudioStepLayout
                  footer={
                    <div className="agent-import-studio-actions agent-import-studio-section-actions">
                      <Button onClick={() => selectStep('source')}>返回选择镜像</Button>
                      <Button
                        type="primary"
                        onClick={() => {
                          void agentDraftQuery.refetch();
                          void runtimeDraftQuery.refetch();
                        }}
                      >
                        重新加载
                      </Button>
                    </div>
                  }
                >
                  <Alert
                    showIcon
                    type="error"
                    title={errorMessage(
                      runtimeDraftQuery.error ?? agentDraftQuery.error,
                      '配置加载失败'
                    )}
                  />
                </OciStudioStepLayout>
              ) : (
                <Spin />
              )
            ) : null}

            {step === 'release' ? (
              <OciStudioStepLayout
                footer={
                  <div className="agent-import-studio-actions agent-import-studio-section-actions">
                    <Button onClick={() => selectStep('configuration')}>上一步</Button>
                    <Button
                      type="primary"
                      icon={<Rocket size={16} />}
                      loading={pending}
                      onClick={() => void releaseForm.submit()}
                    >
                      发布
                    </Button>
                  </div>
                }
              >
                <Space orientation="vertical" size="middle" className="agent-import-studio-section">
                  <ProCard
                    variant="outlined"
                    title={
                      <Space>
                        <Rocket size={18} />
                        发布版本
                      </Space>
                    }
                  >
                    <Form
                      form={releaseForm}
                      layout="vertical"
                      initialValues={{ channel: 'stable' }}
                      onFinish={(values) => void publish(values)}
                    >
                      <Form.Item name="channel" label="发布通道" rules={[{ required: true }]}>
                        <Radio.Group
                          options={[
                            { label: '稳定版', value: 'stable' },
                            { label: '测试版', value: 'beta' },
                            { label: '灰度版', value: 'canary' }
                          ]}
                        />
                      </Form.Item>
                      <Form.Item name="releaseNotes" label="版本说明">
                        <LocalizedTextInput label="版本说明" multiline />
                      </Form.Item>
                    </Form>
                  </ProCard>
                  {error ? <Alert showIcon type="error" title={error} /> : null}
                </Space>
              </OciStudioStepLayout>
            ) : null}

            {step === 'operations' ? (
              <OciStudioStepLayout
                footer={
                  <div className="agent-import-studio-actions agent-import-studio-section-actions">
                    <Button onClick={() => selectStep('release')}>上一步</Button>
                    <Button
                      disabled={Boolean(agentGrant) && !installationVerified}
                      onClick={() => navigate(agentLibraryPath(tenantId))}
                    >
                      {agentGrant && !installationVerified ? '请先完成运行验证' : '完成'}
                    </Button>
                  </div>
                }
              >
                <Space orientation="vertical" size="middle" className="agent-import-studio-section">
                  {agentGrant ? (
                    <>
                      <ProCard
                        variant="outlined"
                        title={
                          <Space>
                            <CheckCircle2 size={18} />
                            已创建授权与安装
                          </Space>
                        }
                        extra={<Tag color="success">已授权</Tag>}
                      >
                        <Descriptions
                          column={{ xs: 1, md: 3 }}
                          items={[
                            {
                              key: 'release',
                              label: '发布版本',
                              children: latestRelease?.revisionDigest.slice(0, 18)
                            },
                            {
                              key: 'scope',
                              label: '授权范围',
                              children:
                                scopeLabels[agentGrant.grant.visibility.scope] ??
                                agentGrant.grant.visibility.scope
                            },
                            {
                              key: 'status',
                              label: '授权状态',
                              children: statusLabel(agentGrant.grant.status, '未知')
                            }
                          ]}
                        />
                      </ProCard>
                      <ProCard
                        variant="outlined"
                        title={
                          <Space>
                            <Settings2 size={18} />
                            安装参数与 Secret（启动前必须完成）
                          </Space>
                        }
                      >
                        <SandboxInstallationConfigurationPanel
                          installationId={agentGrant.grant.grantId}
                        />
                      </ProCard>
                      <ProCard
                        variant="outlined"
                        title={
                          <Space>
                            <Play size={18} />
                            运行实例
                          </Space>
                        }
                      >
                        <SandboxRuntimeWorkspacePanel
                          grant={agentGrant}
                          onReadyChange={setInstallationVerified}
                        />
                      </ProCard>
                    </>
                  ) : (
                    <ProCard
                      variant="outlined"
                      title={
                        <Space>
                          <Users size={18} />
                          授权与安装范围
                        </Space>
                      }
                    >
                      <Form
                        form={authorizationForm}
                        layout="vertical"
                        initialValues={{ visibilityScope: 'tenant', pinned: true }}
                        onFinish={(values) => void authorize(values)}
                      >
                        <Form.Item
                          name="visibilityScope"
                          label="谁可以使用"
                          rules={[{ required: true }]}
                        >
                          <Radio.Group options={VISIBILITY_SCOPE_OPTIONS} />
                        </Form.Item>
                        {authorizationScope === 'users' ? (
                          <Form.Item
                            name="userIds"
                            label="指定成员"
                            rules={[{ required: true, message: '请选择成员' }]}
                          >
                            <Select
                              mode="multiple"
                              loading={usersQuery.isLoading}
                              options={(usersQuery.data ?? []).map((user) => ({
                                value: user.id,
                                label: user.displayName || user.email || user.id
                              }))}
                            />
                          </Form.Item>
                        ) : null}
                        <Form.Item name="pinned" label="应用置顶" valuePropName="checked">
                          <Switch />
                        </Form.Item>
                        <Button type="primary" htmlType="submit" loading={pending}>
                          创建授权并进入安装配置
                        </Button>
                      </Form>
                    </ProCard>
                  )}
                  {error ? <Alert showIcon type="error" title={error} /> : null}
                </Space>
              </OciStudioStepLayout>
            ) : null}
          </div>
        </div>
      </ProCard>

      {!screens.sm && pending ? (
        <div className="oci-studio-mobile-pending">
          <Spin size="small" />
        </div>
      ) : null}
    </ProPageContainer>
  );
}
