import { getRunApprovalMode, changeRunApprovalMode, type RunApprovalModeView } from './sessionApi';
import { useUserDefaultModel } from '../../shared/hooks/useUserDefaultModel';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useSessionPlugins } from '../../shared/hooks/useSessionPlugins';
import { BEFORE_WORK_CONTEXT_CHANGE } from '../../shared/auth/workContextNavigation';
import type { SessionDocumentReference } from '@keeco/contracts';
import { sameOfficeSelection } from '../../shared/api/office';
import { useOfficePreview, OfficeConversationReview } from '../../shared/agent/OfficePreview';
import { useDocumentCollaborationSync } from './DocumentCollaborationSync';
import { OfficeRequestPreparationError } from '../../shared/agent/officeRequestPreparation';
import { OfficeReferenceSource } from '../../shared/agent/OfficeReferenceSource';
import { useOfficeReferenceSessions } from '../../shared/agent/OfficeSessionsProvider';
/**
 * 统一 Session — adapter for the existing AgentInputComposer.
 *
 * One instance per page (no second composer anywhere in the session flow).
 * Unsent text persists per (user, scope); uploads settle through the real
 * agent attachment endpoint before submission; the single control toggles
 * between 发送 and 停止 by execution state. Submit goes through the view
 * hook's one-shot admission (server-issued submission token) — nothing here
 * invents ids or completion state.
 */

import type { JSX, ReactNode } from 'react';
import { Modal } from '@keeco/components/basic';
import type { ProjectView } from '@keeco/contracts';
import { ProjectPicker, projectMessage } from './ProjectControls';
import {
  captureSessionDraft,
  sessionDraftHasContent,
  transferSessionDraft,
  sessionDraftSnapshotFrom,
  saveSessionDraftSnapshot,
  hasPreviousSessionDraft,
  restorePreviousSessionDraft,
  type SessionDraftSnapshot
} from './sessionDraft';
import type { SessionExecutionOptions } from '@keeco/contracts';
import { BookOpen, FileText, Sparkles, X } from 'lucide-react';
import { KnowledgeSourcePicker } from '../pages/knowledge/KnowledgeSourcePicker';

import SubmissionRecovery from './SubmissionRecovery';
import SessionStart from './SessionStart';
import SessionComposerInput from './SessionComposerInput';
import { SessionResourceName } from './SessionResourceName';
import { SessionAttachmentPreview } from './SessionAttachment';
import type { AgentAttachmentView } from '../../shared/api/types';
import {
  applySessionRecoveryDraft,
  loadSessionDocumentReferences,
  saveSessionDocumentReferences,
  loadSessionDraft,
  saveSessionDraft,
  loadSessionReferences,
  saveSessionReferences,
  loadSessionSkillSelections,
  saveSessionSkillSelections,
  loadSessionCapabilities,
  saveSessionCapabilities,
  loadSessionAttachmentRefs,
  saveSessionAttachmentRefs,
  type SessionDraftScope,
  type SessionSkillSelection,
  type SessionRuntimeModeSelection
} from './sessionDraft';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveModelParameterProfile } from '@keeco/shared/modelParameters';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import {
  useAgentCatalog,
  useRuntimeModes,
  useSelfExecutionModels,
  useSelfSkills
} from '@keeco/shared/hooks';
import { selectedRuntimeMode } from '@keeco/shared/api';
import {
  type AgentInputComposerAgent,
  type AgentInputComposerCapabilityGroup
} from '@keeco/components/advanced';
import type { SessionPluginSelection } from './types';
import type { UseSessionViewResult } from './useSessionView';
import { useSessionAttachments } from './useSessionAttachments';
import { useMessageAppendMode } from '../../shared/systemAppearance/messageAppendMode';

interface SessionComposerAdapterProps {
  commands?: readonly import('@keeco/contracts').SessionCreatorCommand[];
  onCreatorHumanInput?: (text: string) => Promise<boolean>;
  onNavigationGuard?: (guard: (() => boolean) | undefined) => void;
  showStart?: boolean;
  focusRequest?: string;
  projectContext?: {
    projectId: string | null;
    onChange: (projectId: string | null) => void;
    onRestore: () => void;
  };
  scope: SessionDraftScope;
  session: UseSessionViewResult;
  onSubmitted?: () => void;
  /** Session archived: input disabled (the server also refuses). */
  locked?: boolean;
  agentId?: string;
  agentName?: string;
  onAgentChange?: (agent: AgentInputComposerAgent | undefined) => void;
  /**
   * External reference request (产物「继续修改」): fills the composer with a
   * pending question. Appends when a draft exists — never overwrites it.
   */
  prefill?: {
    plugins?: SessionPluginSelection[];
    text: string;
    key: string | number;
    clearSkillSelections?: boolean;
    resourceReference?: { resourceId: string; versionRef: string };
    /** Skill Hub「使用」: selects the installed skill for the next turn. */
    skillReference?: { skillId: string; revisionId: string; name: string };
  };
  /** Waiting approvals/questions, joined to the top edge of the input box. */
  attachedTop?: ReactNode;
}

export default function SessionComposerAdapter({
  scope,
  session,
  onSubmitted,
  locked,
  agentId,
  agentName,
  onAgentChange,
  prefill,
  showStart,
  focusRequest,
  attachedTop,
  projectContext,
  onNavigationGuard,
  commands,
  onCreatorHumanInput
}: SessionComposerAdapterProps): JSX.Element {
  const {
    officeAgentRequest,
    clearOfficeAgentRequest,
    snapshotOfficeReviewAnnotations,
    rollbackOfficeReviewAnnotations,
    captureOfficeRequest
  } = useOfficePreview();
  const documentSync = useDocumentCollaborationSync();
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const signedIn = status === 'authenticated';
  const defaultModel = useUserDefaultModel();
  const userId = user?.id;
  const operationScope = (userId ?? 'guest') + ':' + scope;
  // The parent remounts on the server-issued recovery ID. The local marker
  // prevents a later reload from overwriting edits to this recovered draft.
  const [recoveryApplied] = useState(() =>
    applySessionRecoveryDraft(userId, scope, session.state.session?.recovery)
  );
  const [value, setValue] = useState('');
  const valueRef = useRef(value);
  valueRef.current = value;
  const [creatorDeciding, setCreatorDeciding] = useState(false);
  const [preparingScope, setPreparingScope] = useState<string>();
  const [referenceSource, setReferenceSource] = useState<{
    key: string;
    reference: SessionDocumentReference;
  }>();
  const preparationLock = useRef(false);
  const [previewAttachment, setPreviewAttachment] = useState<AgentAttachmentView>();
  // Capability selections load once per (user, scope) and persist as one
  // draft — refresh recovery for everything admission re-verifies anyway.
  const [initialCapabilities] = useState(() => ({
    ...loadSessionCapabilities(userId, scope),
    ...(recoveryApplied
      ? { runtimeMode: session.state.session?.recovery?.draft.runtimeMode ?? null }
      : {})
  }));
  const [capabilitiesScope, setCapabilitiesScope] = useState(operationScope);
  // T8 统一附件组件: the shared upload/restore machine (also the agent debug
  // conversation's). Refs restore asynchronously (server views re-fetched in
  // the hook); until that restore settles for THIS scope the in-memory list
  // is NOT authoritative — persisting it would drop stored refs. State inside
  // the hook: the settle flip re-runs the save effect below so the restored
  // draft converges.
  const attachmentsApi = useSessionAttachments({
    scope,
    userId,
    scopeKey: operationScope,
    restoreRefs: () =>
      recoveryApplied && session.state.session?.recovery
        ? session.state.session.recovery.draft.attachmentVersionIds.map((fileId) => ({
            fileId,
            name: '正在恢复附件',
            mimeType: 'application/octet-stream',
            sizeBytes: 0
          }))
        : loadSessionAttachmentRefs(userId, scope)
  });
  const { attachments, restoreSettled: attachmentRestoreSettled } = attachmentsApi;
  const [modelId, setModelId] = useState(initialCapabilities.modelId);
  const [knowledgeBaseIds, setKnowledgeBaseIds] = useState<string[]>(
    initialCapabilities.knowledgeBaseIds
  );
  const [runtimeModeSelection, setRuntimeModeSelection] =
    useState<SessionRuntimeModeSelection | null>(initialCapabilities.runtimeMode);
  type References = { resourceId: string; versionRef: string }[];
  const [referenceDraft, setReferenceDraft] = useState(() => ({
    key: operationScope,
    values: loadSessionReferences(userId, scope)
  }));
  const resourceReferences = referenceDraft.key === operationScope ? referenceDraft.values : [];
  const setResourceReferences = useCallback(
    (update: References | ((prior: References) => References)) => {
      setReferenceDraft((prior) => ({
        key: operationScope,
        values:
          typeof update === 'function'
            ? update(prior.key === operationScope ? prior.values : [])
            : update
      }));
    },
    [operationScope]
  );
  const [documentReferenceDraft, setDocumentReferenceDraft] = useState(() => ({
    key: operationScope,
    values: loadSessionDocumentReferences(userId, scope)
  }));
  const explicitDocumentReferences =
    documentReferenceDraft.key === operationScope ? documentReferenceDraft.values : [];
  const referenceSources = useMemo(
    () =>
      explicitDocumentReferences.map((reference) => ({
        documentId: reference.selection.documentId,
        name: reference.selection.name
      })),
    [explicitDocumentReferences]
  );
  useOfficeReferenceSessions(referenceSources);
  const setDocumentReferences = useCallback(
    (
      update:
        | SessionDocumentReference[]
        | ((prior: SessionDocumentReference[]) => SessionDocumentReference[])
    ) => {
      setDocumentReferenceDraft((prior) => ({
        key: operationScope,
        values:
          typeof update === 'function'
            ? update(prior.key === operationScope ? prior.values : [])
            : update
      }));
    },
    [operationScope]
  );
  // Viewing, focusing or editing a file does not authorize its contents as
  // model input. Only a deliberate reference action joins this conversation.
  const documentReferences = explicitDocumentReferences;
  useEffect(() => {
    if (documentReferenceDraft.key !== operationScope) {
      setDocumentReferences(loadSessionDocumentReferences(userId, scope));
    }
  }, [operationScope, userId, scope, setDocumentReferences, documentReferenceDraft.key]);
  useEffect(() => {
    if (documentReferenceDraft.key === operationScope)
      saveSessionDocumentReferences(userId, scope, explicitDocumentReferences);
  }, [explicitDocumentReferences, userId, scope, operationScope, documentReferenceDraft.key]);
  const lastOfficeRequest = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!officeAgentRequest || lastOfficeRequest.current === officeAgentRequest.id) return;
    lastOfficeRequest.current = officeAgentRequest.id;
    setDocumentReferences((prior) => {
      const next = [...prior];
      for (const reference of officeAgentRequest.references) {
        const index = next.findIndex((entry) =>
          sameOfficeSelection(entry.selection, reference.selection)
        );
        if (index >= 0) next[index] = reference;
        else next.push(reference);
      }
      return next.slice(-16);
    });
    if (officeAgentRequest.references.some((reference) => reference.annotations.length)) {
      setValue((current) => {
        if (current.trim()) return current;
        const text = '请根据批注修改选中内容。';
        saveSessionDraft(userId, scope, text);
        return text;
      });
    }
    clearOfficeAgentRequest();
    composerInput.current?.focus();
  }, [officeAgentRequest, clearOfficeAgentRequest, userId, scope, setDocumentReferences]);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  // Skill and tool catalogs load once the user browses `+` or `/`, or a
  // restored selection needs checking — never on every page view.
  const [catalogsWanted, setCatalogsWanted] = useState(false);
  const [skillsSelectionDraft, setSkillsSelectionDraft] = useState(() => ({
    key: operationScope,
    values: loadSessionSkillSelections(userId, scope)
  }));
  const selectedSkills =
    skillsSelectionDraft.key === operationScope ? skillsSelectionDraft.values : [];
  const setSelectedSkills = useCallback(
    (
      update:
        SessionSkillSelection[] | ((prior: SessionSkillSelection[]) => SessionSkillSelection[])
    ) => {
      setSkillsSelectionDraft((prior) => ({
        key: operationScope,
        values:
          typeof update === 'function'
            ? update(prior.key === operationScope ? prior.values : [])
            : update
      }));
    },
    [operationScope]
  );
  const [appendMode] = useMessageAppendMode(userId);
  const leadingCommand = /^\/([a-z][a-z0-9-]*)(?:\s|$)/.exec(value.trim())?.[1];
  const isSessionCommand = commands?.some((command) => command.id === leadingCommand) ?? false;
  const sendMode =
    !isSessionCommand &&
    session.state.liveRun &&
    !session.state.session?.dispatchPaused &&
    appendMode === 'immediate'
      ? 'steer'
      : 'advance';
  const [executionOptions, setExecutionOptions] = useState<SessionExecutionOptions>({
    approvalMode: initialCapabilities.executionOptions.approvalMode ?? 'on_demand',
    thinkingEffort: initialCapabilities.executionOptions.thinkingEffort ?? 'standard',
    speedPreference: initialCapabilities.executionOptions.speedPreference ?? 'balanced',
    modelParameters: initialCapabilities.executionOptions.modelParameters ?? {}
  });
  const activeScope = useRef(operationScope);
  activeScope.current = operationScope;
  const [notice, setNotice] = useState<string>();
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const handledFocusRequest = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (focusRequest && !locked && handledFocusRequest.current !== focusRequest) {
      handledFocusRequest.current = focusRequest;
      composerInput.current?.focus();
    }
  }, [focusRequest, locked]);
  const models = useSelfExecutionModels({
    enabled: signedIn,
    includePersonalProviders: true,
    selectedModelId:
      modelId === 'auto' ? (defaultModel.data?.effectiveModelId ?? undefined) : modelId,
    scopeKey: user?.accountId
  });
  const agents = useAgentCatalog(undefined, { enabled: signedIn });
  const userIdRef = useRef<string | undefined>(userId);
  userIdRef.current = userId;

  // Load once per user+scope; save on every change (best-effort).
  useEffect(() => {
    const restoredText =
      recoveryApplied && session.state.session?.recovery
        ? session.state.session.recovery.draft.text
        : loadSessionDraft(userIdRef.current, scope);
    // Prefill runs in this same effect flush, before React commits setValue.
    valueRef.current = restoredText;
    setValue(restoredText);
    // Attachment state resets inside the shared hook's restore effect.
    setPreviewAttachment(undefined);
    const restored = loadSessionCapabilities(userId, scope);
    if (recoveryApplied)
      restored.runtimeMode = session.state.session?.recovery?.draft.runtimeMode ?? null;
    setCapabilitiesScope(operationScope);
    setModelId(restored.modelId);
    setKnowledgeBaseIds(restored.knowledgeBaseIds);
    setSelectedPlugins(restored.plugins);
    setRuntimeModeSelection(restored.runtimeMode);
    setExecutionOptions({
      approvalMode: restored.executionOptions.approvalMode ?? 'on_demand',
      thinkingEffort: restored.executionOptions.thinkingEffort ?? 'standard',
      speedPreference: restored.executionOptions.speedPreference ?? 'balanced',
      modelParameters: restored.executionOptions.modelParameters ?? {}
    });
    setSelectedSkills(loadSessionSkillSelections(userId, scope));
    setResourceReferences(loadSessionReferences(userId, scope));
    setNotice(undefined);
  }, [scope, userId, setResourceReferences, setSelectedSkills]);
  // Each adapter is keyed by Session; a scope change cannot overwrite another draft.
  useEffect(() => {
    if (referenceDraft.key === operationScope)
      saveSessionReferences(userId, scope, referenceDraft.values);
  }, [userId, scope, referenceDraft, operationScope]);
  useEffect(() => {
    if (skillsSelectionDraft.key === operationScope)
      saveSessionSkillSelections(userId, scope, skillsSelectionDraft.values);
  }, [userId, scope, skillsSelectionDraft, operationScope]);

  const persist = useCallback(
    (text: string) => {
      saveSessionDraft(userIdRef.current, scope, text);
    },
    [scope]
  );

  // External reference request: append to the existing draft, never replace.
  const lastPrefillKey = useRef<string | number | undefined>(undefined);
  useEffect(() => {
    if (!prefill || prefill.key === lastPrefillKey.current) return;
    lastPrefillKey.current = prefill.key;
    if (prefill.plugins) setSelectedPlugins(prefill.plugins);
    if (prefill.clearSkillSelections) setSelectedSkills([]);
    if (prefill.resourceReference) {
      const reference = prefill.resourceReference;
      setResourceReferences((prior) =>
        prior.some(
          (entry) =>
            entry.resourceId === reference.resourceId && entry.versionRef === reference.versionRef
        )
          ? prior
          : [...prior, reference].slice(-16)
      );
    }
    if (prefill.skillReference) {
      const skill = prefill.skillReference;
      // Same skill re-launched switches to that revision; the count stays ≤ 8.
      setSelectedSkills((prior) =>
        [
          ...prior.filter((entry) => entry.skillId !== skill.skillId),
          { skillId: skill.skillId, revisionId: skill.revisionId }
        ].slice(-8)
      );
    }
    if (!prefill.text.trim()) {
      composerInput.current?.focus();
      return;
    }
    const current = valueRef.current;
    const next = current.trim() ? `${current}\n${prefill.text}` : prefill.text;
    valueRef.current = next;
    setValue(next);
    persist(next);
    composerInput.current?.focus();
  }, [prefill, persist, setSelectedSkills]);

  const { handleFiles, removeAttachment, removeMany, submitRefs, uploadedRefs } = attachmentsApi;

  const [selectedPlugins, setSelectedPlugins] = useState<SessionPluginSelection[]>(
    initialCapabilities.plugins
  );
  const sessionPlugins = useSessionPlugins(
    selectedPlugins,
    setSelectedPlugins,
    documentReferences.length ? '按每个文档引用的意图处理，不调用额外插件。' : undefined
  );
  const { current: currentPlugins, drift: toolDrift } = sessionPlugins;

  const skillsCatalog = useSelfSkills({
    enabled: signedIn && (catalogsWanted || selectedSkills.length > 0)
  });
  // Only revisions admission can actually seal: active skill, ready
  // non-revoked revision. The server re-verifies regardless.
  const skillChoices = (skillsCatalog.data ?? []).filter(
    (skill) =>
      skill.status === 'active' &&
      skill.latestRevisionId &&
      !skill.latestRevisionRevoked &&
      (skill.latestRevisionStatus ?? 'ready') === 'ready'
  );
  const toggleSkill = (skillId: string, selected: boolean) => {
    if (!selected) {
      setSelectedSkills((prior) => prior.filter((entry) => entry.skillId !== skillId));
      return;
    }
    const revisionId = skillChoices.find((skill) => skill.id === skillId)?.latestRevisionId;
    if (!revisionId) return;
    setSelectedSkills((prior) =>
      prior.length >= 8
        ? prior
        : [...prior.filter((entry) => entry.skillId !== skillId), { skillId, revisionId }]
    );
  };
  const skillDrift =
    !skillsCatalog.isLoading &&
    !skillsCatalog.error &&
    selectedSkills.some((selection) => {
      const skill = skillsCatalog.data?.find((entry) => entry.id === selection.skillId);
      return (
        !skill ||
        skill.status !== 'active' ||
        (skill.latestRevisionId === selection.revisionId &&
          (skill.latestRevisionRevoked || (skill.latestRevisionStatus ?? 'ready') !== 'ready'))
      );
    });
  const skillVersionUpdated =
    !skillsCatalog.isLoading &&
    !skillsCatalog.error &&
    selectedSkills.some((selection) => {
      const skill = skillsCatalog.data?.find((entry) => entry.id === selection.skillId);
      return (
        skill?.status === 'active' &&
        Boolean(skill.latestRevisionId) &&
        skill.latestRevisionId !== selection.revisionId
      );
    });
  const openCatalogs = useCallback(() => setCatalogsWanted(true), []);
  const selectedSkillById = new Map(selectedSkills.map((entry) => [entry.skillId, entry]));
  const skillGroup: AgentInputComposerCapabilityGroup = {
    id: 'skill',
    label: '技能',
    description: '为本轮任务启用已安装的技能',
    icon: Sparkles,
    limit: 8,
    loading: skillsCatalog.isLoading,
    error: skillsCatalog.error ? '技能目录读取失败' : undefined,
    emptyText: '还没有可用的技能，可先在技能中心安装',
    disabledReason: !signedIn
      ? '登录后可选择技能'
      : agentId
        ? '智能体发布自带技能，不能追加技能选择。'
        : undefined,
    onOpen: openCatalogs,
    onReload: () => void skillsCatalog.refetch(),
    onToggle: (item, selected) => toggleSkill(item.id, selected),
    items: [
      ...skillChoices.map((skill) => {
        const selection = selectedSkillById.get(skill.id);
        return {
          id: skill.id,
          name: skill.name,
          description:
            selection && selection.revisionId !== skill.latestRevisionId
              ? '有新版本；取消后重新选择即可改用'
              : skill.description || undefined,
          selected: Boolean(selection),
          warning: selection && agentId ? '智能体发布自带技能，发送前请移除' : undefined
        };
      }),
      ...selectedSkills
        .filter((selection) => !skillChoices.some((skill) => skill.id === selection.skillId))
        .map((selection) => ({
          id: selection.skillId,
          name:
            skillsCatalog.data?.find((skill) => skill.id === selection.skillId)?.name ??
            (prefill?.skillReference?.skillId === selection.skillId
              ? prefill.skillReference.name
              : '已选择技能'),
          selected: true,
          warning: skillsCatalog.data ? '该技能已不可用，请移除' : undefined
        }))
    ]
  };
  // In-session runtime mode (2026-10-01 handoff G1): same catalog and exact
  // pin discipline as the desktop one-shot — the saved {id, revision} rides
  // the submit and the server re-verifies it at admission.
  const runtimeModeCatalog = useRuntimeModes(Boolean(signedIn));
  const effectiveRuntimeMode = selectedRuntimeMode(
    runtimeModeCatalog.data,
    runtimeModeSelection ?? undefined
  );
  const runtimeModeDrift =
    Boolean(runtimeModeSelection) &&
    !runtimeModeCatalog.isLoading &&
    !runtimeModeCatalog.error &&
    !effectiveRuntimeMode;

  // Capability drafts save only after the restore for THIS scope applied —
  // a stale pre-restore render never writes another scope's values here.
  useEffect(() => {
    if (capabilitiesScope !== operationScope) return;
    saveSessionCapabilities(userIdRef.current, scope, {
      modelId,
      knowledgeBaseIds,
      plugins: selectedPlugins,
      executionOptions,
      runtimeMode: runtimeModeSelection
    });
  }, [
    capabilitiesScope,
    operationScope,
    scope,
    modelId,
    knowledgeBaseIds,
    selectedPlugins,
    executionOptions,
    runtimeModeSelection
  ]);
  // Uploaded attachment drafts: the server holds the bytes; a reload re-fetches
  // the real views (never reconstructed ones) until they settle again. Never
  // persist before the restore settled — an empty pre-restore draft would
  // delete the stored refs and lose the upload across the reload.
  useEffect(() => {
    if (capabilitiesScope !== operationScope) return;
    if (!attachmentRestoreSettled) return;
    saveSessionAttachmentRefs(userIdRef.current, scope, uploadedRefs);
  }, [capabilitiesScope, operationScope, scope, uploadedRefs, attachmentRestoreSettled]);

  const [projectConflict, setProjectConflict] = useState<{
    project: ProjectView | null;
    target: SessionDraftScope;
    snapshot: SessionDraftSnapshot;
    expected: SessionDraftSnapshot;
  }>();
  const projectSwitchBlocked =
    session.submitting ||
    !attachmentRestoreSettled ||
    attachments.some((item) => item.state === 'uploading' || !item.attachment);
  const projectSwitchReason = session.submitting
    ? '请等待发送结果后切换项目。'
    : '请等待附件上传或恢复完成；失败的附件请先重试或移除。';
  const currentSnapshot = () =>
    sessionDraftSnapshotFrom({
      text: value,
      attachments: uploadedRefs,
      capabilities: {
        modelId,
        knowledgeBaseIds,
        plugins: selectedPlugins,
        executionOptions,
        runtimeMode: runtimeModeSelection
      },
      skills: selectedSkills,
      references: resourceReferences,
      documents: documentReferences,
      agent: agentId ? { id: agentId, name: agentName ?? '已选择智能体' } : undefined
    });
  const navigationGuardRef = useRef<() => boolean>(() => true);
  navigationGuardRef.current = () => {
    if (!userId) return true;
    if (projectSwitchBlocked) {
      setNotice(projectSwitchReason);
      return false;
    }
    try {
      saveSessionDraftSnapshot(userId, scope, currentSnapshot());
      return true;
    } catch {
      setNotice('草稿未能保存，尚未离开当前项目。请恢复浏览器存储后重试。');
      return false;
    }
  };
  useEffect(() => {
    onNavigationGuard?.(() => navigationGuardRef.current());
    return () => onNavigationGuard?.(undefined);
  }, [onNavigationGuard]);
  useEffect(() => {
    const beforeChange = (event: Event) => {
      if (!navigationGuardRef.current()) event.preventDefault();
    };
    window.addEventListener(BEFORE_WORK_CONTEXT_CHANGE, beforeChange);
    return () => window.removeEventListener(BEFORE_WORK_CONTEXT_CHANGE, beforeChange);
  }, []);
  function changeProject(project: ProjectView | null) {
    if (
      !projectContext ||
      !userId ||
      projectSwitchBlocked ||
      (project?.id ?? null) === projectContext.projectId
    )
      return;
    try {
      const snapshot = currentSnapshot();
      saveSessionDraftSnapshot(userId, scope, snapshot);
      const target: SessionDraftScope = project ? `project:${project.id}` : 'new';
      const expected = captureSessionDraft(userId, target);
      if (sessionDraftHasContent(expected) && sessionDraftHasContent(snapshot)) {
        setProjectConflict({ project, target, snapshot, expected });
      } else {
        if (sessionDraftHasContent(snapshot))
          transferSessionDraft(userId, target, snapshot, expected);
        projectContext.onChange(project?.id ?? null);
      }
    } catch (cause) {
      setNotice(projectMessage(cause));
    }
  }
  function resolveProjectConflict(useCurrent: boolean) {
    if (!projectConflict || !projectContext || !userId || projectSwitchBlocked) return;
    try {
      if (useCurrent)
        transferSessionDraft(
          userId,
          projectConflict.target,
          projectConflict.snapshot,
          projectConflict.expected
        );
      setProjectConflict(undefined);
      projectContext.onChange(projectConflict.project?.id ?? null);
    } catch (cause) {
      setProjectConflict(undefined);
      setNotice(projectMessage(cause));
    }
  }
  const projectChrome =
    projectContext && signedIn ? (
      <div className="sess-project-context">
        <ProjectPicker
          projectId={projectContext.projectId}
          disabled={projectSwitchBlocked}
          disabledReason={projectSwitchBlocked ? projectSwitchReason : undefined}
          onSelect={changeProject}
        />
        {projectSwitchBlocked ? <small role="status">{projectSwitchReason}</small> : null}
        {hasPreviousSessionDraft(userId, scope) ? (
          <ControlButton
            htmlType="button"
            className="sess-text-button"
            disabled={projectSwitchBlocked}
            onClick={() => {
              if (!userId) return;
              try {
                saveSessionDraftSnapshot(userId, scope, currentSnapshot());
                restorePreviousSessionDraft(userId, scope);
                projectContext.onRestore();
              } catch (cause) {
                setNotice(projectMessage(cause));
              }
            }}
          >
            恢复切换前的草稿
          </ControlButton>
        ) : null}
      </div>
    ) : null;

  const handleSubmit = useCallback(async () => {
    if (!signedIn) {
      requestLogin('manual');
      return;
    }
    const text =
      value.trim() ||
      (selectedSkills.length && submitRefs.length ? '请根据所选技能处理这些材料。' : '');
    if (!text || session.submitting || creatorDeciding || preparationLock.current) return;
    if (attachments.some((item) => item.state !== 'ready')) {
      setNotice('请先处理未就绪的附件。');
      return;
    }
    if (
      sendMode === 'steer' &&
      (submitRefs.length || resourceReferences.length || documentReferences.length)
    ) {
      setNotice('带附件或文件引用的内容请排入下一轮。');
      return;
    }
    const submittedAgentId = isSessionCommand ? undefined : agentId;
    if (documentReferences.length && (!documentSync.ready || submittedAgentId)) {
      setNotice(
        submittedAgentId
          ? '文档选区修改请使用默认助手，移除当前智能体后重试。'
          : '请先恢复文档修改记录。'
      );
      return;
    }
    if (sendMode === 'advance' && !documentReferences.length && toolDrift) {
      return;
    }
    if (sendMode === 'advance' && submittedAgentId && selectedSkills.length) {
      setNotice('智能体发布自带技能，不能追加技能选择。');
      return;
    }
    setNotice(undefined);
    if (
      onCreatorHumanInput &&
      !attachments.length &&
      !resourceReferences.length &&
      !documentReferences.length &&
      sendMode === 'advance'
    ) {
      setCreatorDeciding(true);
      try {
        if (await onCreatorHumanInput(text)) {
          if (activeScope.current === operationScope && valueRef.current === value) {
            setValue('');
            persist('');
          }
          onSubmitted?.();
          return;
        }
      } catch (error) {
        if (activeScope.current === operationScope)
          setNotice(error instanceof Error ? error.message : '决定未完成，请重试。');
        return;
      } finally {
        setCreatorDeciding(false);
      }
    }
    const selectedModel = models.data?.find(
      (model) =>
        (model.modelCatalogId || model.modelId) ===
        (modelId === 'auto' ? defaultModel.data?.effectiveModelId : modelId)
    );
    const controls = new Set(
      resolveModelParameterProfile(
        selectedModel?.protocolCapabilities,
        selectedModel?.nativeProtocols
      )?.controls.map((control) => control.id) ?? []
    );
    // Display defaults are not portable provider parameters. Submit only
    // controls advertised by the currently selected model, including after
    // restoring a draft or switching away from another provider.
    const submittedExecutionOptions: SessionExecutionOptions = {
      approvalMode: executionOptions.approvalMode,
      ...(controls.has('reasoning.effort')
        ? { thinkingEffort: executionOptions.thinkingEffort }
        : {}),
      ...(controls.has('execution.speed')
        ? { speedPreference: executionOptions.speedPreference }
        : {}),
      modelParameters: Object.fromEntries(
        Object.entries(executionOptions.modelParameters ?? {}).filter(([id]) => controls.has(id))
      )
    };
    let submittedDocumentReferences = documentReferences;
    if (documentReferences.length) {
      preparationLock.current = true;
      setPreparingScope(operationScope);
      try {
        if (!captureOfficeRequest) throw new Error('文档编辑会话未恢复，引用与要求已保留。');
        const captured = captureOfficeRequest(documentReferences);
        submittedDocumentReferences = await captured.prepare();
        if (activeScope.current !== operationScope) return;
        // If admission fails, retry against the actual prepared receipts.
        // New references collected during preparation belong to the next draft.
        setDocumentReferences((current) =>
          current.map((entry) => {
            const index = documentReferences.indexOf(entry);
            return index < 0 ? entry : submittedDocumentReferences[index]!;
          })
        );
        snapshotOfficeReviewAnnotations(submittedDocumentReferences);
        await documentSync.saveNow();
        if (activeScope.current !== operationScope) return;
      } catch (cause) {
        rollbackOfficeReviewAnnotations(submittedDocumentReferences);
        if (activeScope.current === operationScope) {
          if (cause instanceof OfficeRequestPreparationError)
            setDocumentReferences((current) =>
              current.map((entry) => {
                const index = documentReferences.indexOf(entry);
                return index < 0 ? entry : cause.preparedReferences[index]!;
              })
            );
          setNotice(
            cause instanceof Error ? cause.message : '文档准备未完成，修改要求仍保留，请重试。'
          );
        }
        return;
      } finally {
        preparationLock.current = false;
        setPreparingScope(undefined);
      }
    }
    const result = await session.submit({
      text,
      attachments: submitRefs,
      kind: sendMode,
      ...(sendMode === 'advance'
        ? {
            plugins: documentReferences.length ? [] : currentPlugins,
            executionOptions: submittedAgentId
              ? { approvalMode: executionOptions.approvalMode }
              : submittedExecutionOptions
          }
        : {}),
      ...(sendMode === 'advance' && selectedSkills.length ? { skills: selectedSkills } : {}),
      ...(sendMode === 'advance' && submittedAgentId ? { agentId: submittedAgentId } : {}),
      ...(sendMode === 'advance' && knowledgeBaseIds.length ? { knowledgeBaseIds } : {}),
      ...(sendMode === 'advance' && submittedDocumentReferences.length
        ? { documentReferences: submittedDocumentReferences }
        : {}),
      ...(sendMode === 'advance' && resourceReferences.length ? { resourceReferences } : {}),
      ...(sendMode === 'advance' && !submittedAgentId && modelId !== 'auto' ? { modelId } : {}),
      ...(sendMode === 'advance' && runtimeModeSelection
        ? { runtimeMode: runtimeModeSelection }
        : {})
    });
    if (activeScope.current !== operationScope) return;
    if (result.ok) {
      if (isSessionCommand && agentId) onAgentChange?.(undefined);
      onSubmitted?.();
      if (valueRef.current === value) {
        setValue('');
        persist('');
      }
      const sent = new Set(attachments.map((item) => item.localId));
      removeMany([...sent]);
      setResourceReferences((current) =>
        current.filter(
          (entry) =>
            !resourceReferences.some(
              (sent) => sent.resourceId === entry.resourceId && sent.versionRef === entry.versionRef
            )
        )
      );
      setDocumentReferences((current) =>
        current.filter(
          (entry) =>
            !documentReferences.includes(entry) && !submittedDocumentReferences.includes(entry)
        )
      );
      if (result.disposition === 'queued')
        setNotice(
          session.state.session?.dispatchPaused
            ? '已加入队列，继续后处理。'
            : '已加入队列，当前执行结束后处理。'
        );
      return;
    }
    if (!result.recoverySessionId && documentReferences.length) {
      rollbackOfficeReviewAnnotations(submittedDocumentReferences);
      void documentSync.saveNow().catch(() => {});
    }
    if (result.error && !result.recoverySessionId) setNotice(result.error);
    // Refused/failed admission keeps the content for editing and retry.
  }, [
    creatorDeciding,
    onCreatorHumanInput,
    signedIn,
    requestLogin,
    value,
    session,
    submitRefs,
    onSubmitted,
    modelId,
    models.data,
    defaultModel.data?.effectiveModelId,
    persist,
    selectedPlugins,
    selectedSkills,
    attachments,
    executionOptions,
    operationScope,
    agentId,
    knowledgeBaseIds,
    resourceReferences,
    documentReferences,
    documentSync,
    snapshotOfficeReviewAnnotations,
    rollbackOfficeReviewAnnotations,
    captureOfficeRequest,
    setDocumentReferences,
    userId,
    scope,
    runtimeModeSelection,
    sendMode
  ]);

  const livePermissionRun = session.state.liveRun as { runId?: string; id?: string } | null;
  const permissionRunId = livePermissionRun?.runId ?? livePermissionRun?.id;
  const permissionRunRef = useRef(permissionRunId);
  permissionRunRef.current = permissionRunId;
  const permissionLock = useRef(false);
  const permissionReadVersion = useRef(0);
  const [permissionPending, setPermissionPending] = useState(false);
  const [runPermission, setRunPermission] = useState<(RunApprovalModeView & { runId: string }) | null>(null);
  useEffect(() => {
    let stale = false;
    const readVersion = ++permissionReadVersion.current;
    setRunPermission(null);
    if (!permissionRunId) return;
    void getRunApprovalMode(permissionRunId).then((value) => {
      if (stale || readVersion !== permissionReadVersion.current) return;
      setRunPermission({ ...value, runId: permissionRunId });
      setExecutionOptions((current) => ({ ...current, approvalMode: value.mode }));
    }).catch(() => {
      if (!stale && readVersion === permissionReadVersion.current) setNotice('当前任务权限读取失败，切换时将重新核验。');
    });
    return () => { stale = true; };
  }, [permissionRunId]);
  const changePermission = async (mode: RunApprovalModeView['mode']) => {
    if (permissionLock.current) return;
    if (!permissionRunId) {
      setExecutionOptions((current) => ({ ...current, approvalMode: mode }));
      return;
    }
    const runId = permissionRunId;
    permissionReadVersion.current += 1;
    permissionLock.current = true;
    setPermissionPending(true);
    try {
      const current = runPermission?.runId === runId ? runPermission : await getRunApprovalMode(runId);
      const updated = await changeRunApprovalMode(runId, mode, current.revision);
      if (permissionRunRef.current !== runId) return;
      setRunPermission({ ...updated, runId });
      setExecutionOptions((prior) => ({ ...prior, approvalMode: updated.mode }));
      setNotice(updated.mode === 'full_access' ? '当前任务已切换为完全访问，普通工具调用将继续执行。' : '当前任务权限已更新。');
      void Promise.resolve(session.refresh?.()).catch(() => undefined);
    } catch {
      if (permissionRunRef.current !== runId) return;
      setNotice('权限切换未确认，请重试；当前任务继续使用服务端已保存的权限。');
      // An ambiguous response may have committed. Read authority before retrying.
      try {
        const current = await getRunApprovalMode(runId);
        if (permissionRunRef.current === runId) {
          setRunPermission({ ...current, runId });
          setExecutionOptions((prior) => ({ ...prior, approvalMode: current.mode }));
        }
      } catch { if (permissionRunRef.current === runId) setRunPermission(null); }
    } finally {
      permissionLock.current = false;
      setPermissionPending(false);
    }
  };

  const busy = session.state.liveRun != null;
  const hasQueuedInput = session.state.inputs.some((input) => input.status === 'queued');
  useEffect(() => {
    if (busy && !hasQueuedInput && notice?.startsWith('已加入队列，')) setNotice('');
  }, [busy, hasQueuedInput, notice]);

  return (
    <div className="sess-composer-wrap">
      {referenceSource?.key === operationScope ? (
        <OfficeReferenceSource
          key={JSON.stringify(referenceSource.reference)}
          reference={referenceSource.reference}
          onClose={() => setReferenceSource(undefined)}
        />
      ) : null}
      <OfficeConversationReview />
      <div className="sess-composer">
        {preparingScope === operationScope ? (
          <p role="status">正在固定引用范围和内容，整批请求尚未发送。</p>
        ) : null}
        {showStart ? (
          <SessionStart
            disabled={!signedIn || Boolean(locked) || session.submitting}
            projectId={projectContext?.projectId ?? undefined}
            sessionId={session.state.session?.id}
            identityKey={userId}
            onSelect={(text) => {
              setValue(text);
              composerInput.current?.focus();
            }}
          />
        ) : null}
        {documentReferences.length ? (
          <section className="sess-document-references" aria-label="引用的文档范围">
            <p>分别选择每个范围的处理方式；直接修改会保存，修改建议需采纳。</p>
            {documentReferences.map((reference, index) => (
              <div key={`${reference.selection.documentId}:${index}`}>
                <ControlButton
                  htmlType="button"
                  className="sess-chip-button"
                  onClick={() => setReferenceSource({ key: operationScope, reference })}
                >
                  {reference.selection.name} · {reference.selection.label}
                </ControlButton>
                {reference.snapshotId ? <small>草稿快照 · 尚未保存</small> : null}
                <span role="group" aria-label={`${reference.selection.label}的处理方式`}>
                  {(
                    [
                      ['analysis', '只分析'],
                      ['direct', '直接修改'],
                      ['preview', '修改建议']
                    ] as const
                  ).map(([intent, label]) => (
                    <ControlButton
                      key={intent}
                      htmlType="button"
                      aria-pressed={(reference.intent ?? 'preview') === intent}
                      disabled={
                        session.submitting ||
                        (reference.selection.format === 'pdf' && intent !== 'analysis')
                      }
                      onClick={() =>
                        setDocumentReferences((current) =>
                          current.map((entry) =>
                            entry === reference ? { ...entry, intent } : entry
                          )
                        )
                      }
                    >
                      {label}
                    </ControlButton>
                  ))}
                </span>
                {
                  <ControlButton
                    htmlType="button"
                    aria-label={`移除文档引用 ${reference.selection.label}`}
                    disabled={session.submitting}
                    onClick={() =>
                      setDocumentReferences((current) =>
                        current.filter((entry) => entry !== reference)
                      )
                    }
                  >
                    ×
                  </ControlButton>
                }
                {reference.annotations.map((annotation) => (
                  <p key={annotation.id}>{annotation.text}</p>
                ))}
              </div>
            ))}
            {agentId ? (
              <ControlButton htmlType="button" onClick={() => onAgentChange?.(undefined)}>
                使用默认助手修改文档
              </ControlButton>
            ) : null}
          </section>
        ) : null}
        <SubmissionRecovery
          submissionKey={signedIn && userId ? operationScope : null}
          busy={session.submitting}
          onAccepted={(_sessionId, originalText) => {
            if (valueRef.current.trim() === originalText.trim()) {
              setValue('');
              persist('');
              setDocumentReferences([]);
              saveSessionDocumentReferences(userId, scope, []);
            }
            void session.refresh();
          }}
        />
        {resourceReferences.length ? (
          <div className="sess-reference-list" aria-label="引用的文件">
            {resourceReferences.map((reference) => (
              <span
                className="sess-reference-chip"
                key={`${reference.resourceId}@${reference.versionRef}`}
              >
                <FileText size={13} aria-hidden />
                <span>
                  <SessionResourceName
                    sessionId={scope.startsWith('session:') ? scope.slice(8) : ''}
                    resourceId={reference.resourceId}
                    versionRef={reference.versionRef}
                  />
                </span>
                <ControlButton
                  htmlType="button"
                  disabled={session.submitting}
                  aria-label="移除文件引用"
                  onClick={() =>
                    setResourceReferences((prior) => prior.filter((entry) => entry !== reference))
                  }
                >
                  <X size={12} aria-hidden />
                </ControlButton>
              </span>
            ))}
          </div>
        ) : null}
        {notice ||
        (skillDrift && selectedSkills.length) ||
        skillVersionUpdated ||
        runtimeModeDrift ||
        toolDrift ||
        agents.error ? (
          <div className="sess-composer-notices">
            {notice ? (
              <p className="sess-notice" role="alert">
                {notice}
              </p>
            ) : null}
            {skillDrift && selectedSkills.length ? (
              <p className="sess-notice" role="alert">
                所选技能已变更，请重新选择
              </p>
            ) : null}
            {!skillDrift && skillVersionUpdated ? (
              <p className="sess-notice" data-tone="info">
                技能有新版本；本轮保留已选版本，发送时检查是否可用。
              </p>
            ) : null}
            {runtimeModeDrift ? (
              <p className="sess-notice" role="alert">
                所选执行机制已变更，请重新选择
              </p>
            ) : null}
            {toolDrift ? (
              <p className="sess-notice" role="alert">
                所选工具或操作当前不可用，请检查是否已启用
              </p>
            ) : null}
            {agents.error ? (
              <p className="sess-notice" role="alert">
                智能体目录加载失败。
                <ControlButton
                  htmlType="button"
                  className="sess-text-button"
                  onClick={() => void agents.refetch()}
                >
                  重试
                </ControlButton>
              </p>
            ) : null}
          </div>
        ) : null}
        <Modal
          title="目标项目已有草稿"
          open={!!projectConflict}
          onCancel={() => setProjectConflict(undefined)}
          footer={[
            <ControlButton
              key="cancel"
              htmlType="button"
              className="sess-text-button"
              onClick={() => setProjectConflict(undefined)}
            >
              取消
            </ControlButton>,
            <ControlButton
              key="target"
              htmlType="button"
              className="sess-text-button"
              onClick={() => resolveProjectConflict(false)}
            >
              打开目标草稿
            </ControlButton>,
            <ControlButton
              key="current"
              htmlType="button"
              className="sess-project-primary"
              onClick={() => resolveProjectConflict(true)}
            >
              使用当前草稿
            </ControlButton>
          ]}
        >
          <p>
            使用当前草稿后，可以恢复目标项目原来的草稿。当前项目也会保留一份副本，正文、附件和已选能力均会保留。
          </p>
        </Modal>
        <SessionComposerInput
          attachedTop={
            projectChrome || attachedTop ? (
              <>
                {projectChrome}
                {attachedTop}
              </>
            ) : undefined
          }
          agents={agents.data ?? []}
          agentsLoading={agents.isLoading}
          selectedParticipants={
            agentId
              ? [
                  {
                    id: agentId,
                    kind: 'agent',
                    name:
                      agentName ??
                      agents.data?.find((agent) => agent.id === agentId)?.name ??
                      '已选择智能体'
                  }
                ]
              : []
          }
          onSelectedParticipantsChange={(participants) => {
            // One published agent owns a run's sealed configuration. Choosing
            // another replaces the next-turn selection, never fans out a run.
            const agent = participants.filter((item) => item.kind === 'agent').at(-1);
            onAgentChange?.(agent);
          }}
          leadingChrome={
            knowledgeOpen || knowledgeBaseIds.length ? (
              <KnowledgeSourcePicker
                value={knowledgeBaseIds}
                onChange={setKnowledgeBaseIds}
                open={knowledgeOpen}
                onOpenChange={setKnowledgeOpen}
                disabled={!signedIn || Boolean(locked)}
              />
            ) : undefined
          }
          extensionActions={[
            {
              id: 'knowledge',
              label: '知识库',
              description: '使用指定知识来源的检索结果',
              icon: BookOpen,
              onSelect: () => (signedIn ? setKnowledgeOpen(true) : requestLogin('manual'))
            }
          ]}
          capabilities={[skillGroup]}
          pluginControl={{
            ...sessionPlugins.control,
            disabled: Boolean(locked) || sessionPlugins.control.disabled
          }}
          inputRef={composerInput}
          value={value}
          onValueChange={(next) => {
            setValue(next);
            persist(next);
          }}
          onSubmit={handleSubmit}
          onFilesSelected={handleFiles}
          attachments={attachments}
          onAttachmentPreview={setPreviewAttachment}
          onAttachmentRemove={removeAttachment}
          inputDisabled={Boolean(locked) || !signedIn}
          placeholder={
            locked
              ? '当前会话不可发送'
              : sendMode === 'steer'
                ? '补充当前任务…'
                : '输入消息或任务，/ 选择快捷指令、技能与工具，+ 添加文件…'
          }
          submitLabel={busy ? (sendMode === 'steer' ? '立即执行' : '排队') : '发送'}
          commands={commands?.map((command) => ({
            ...command,
            placement: 'leading' as const
          }))}
          submitPending={session.submitting || creatorDeciding || preparingScope === operationScope}
          submitDisabled={Boolean(locked)}
          models={models.data ?? []}
          modelsLoading={models.isLoading}
          modelsError={
            models.error
              ? '模型目录读取失败'
              : modelId === 'auto'
                ? defaultModel.errorMessage
                : undefined
          }
          onModelsReload={() => {
            void models.refetch();
            void defaultModel.refetch();
          }}
          modelProviders={models.providers}
          modelProvidersError={models.providersError}
          onModelProvidersReload={models.reloadProviders}
          onModelProviderSelect={models.loadProviderModels}
          defaultModelLabel={defaultModel.label}
          defaultModelId={defaultModel.data?.effectiveModelId ?? undefined}
          modelId={modelId}
          onModelChange={setModelId}
          permission={executionOptions.approvalMode}
          permissionPending={permissionPending}
          onPermissionChange={(approvalMode) => void changePermission(approvalMode)}
          thinking={executionOptions.thinkingEffort}
          onThinkingChange={(thinkingEffort) =>
            setExecutionOptions((current) => ({ ...current, thinkingEffort }))
          }
          speed={executionOptions.speedPreference}
          onSpeedChange={(speedPreference) =>
            setExecutionOptions((current) => ({ ...current, speedPreference }))
          }
          modelParameters={executionOptions.modelParameters}
          onModelParameterChange={(id, value) =>
            setExecutionOptions((current) => ({
              ...current,
              modelParameters: { ...current.modelParameters, [id]: value }
            }))
          }
          runtimeModes={{
            catalog: runtimeModeCatalog.data,
            selected: effectiveRuntimeMode,
            loading: runtimeModeCatalog.isLoading,
            error: !signedIn
              ? '登录后可选择执行机制'
              : runtimeModeCatalog.error
                ? '执行机制加载失败，请重试'
                : undefined,
            onSelect: (mode) => setRuntimeModeSelection({ id: mode.id, revision: mode.revision }),
            onReset: () => setRuntimeModeSelection(null),
            onReload: () => void runtimeModeCatalog.refetch()
          }}
          execution={{
            busy,
            stop: {
              visible: true,
              disabled: !busy && session.state.liveRun == null,
              label: '停止',
              onAction: () => {
                void session.stop();
              }
            }
          }}
        />
        {previewAttachment ? (
          <SessionAttachmentPreview
            attachment={previewAttachment}
            onClose={() => setPreviewAttachment(undefined)}
          />
        ) : null}
      </div>
    </div>
  );
}
