import type { SessionDocumentReference } from '@keeco/contracts';
import { sameOfficeSelection } from '../../shared/api/office';
import { useOfficePreview, OfficeConversationReview } from '../../shared/agent/OfficePreview';
import { useDocumentCollaborationSync } from './DocumentCollaborationSync';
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

import type { JSX } from 'react';
import type { SessionExecutionOptions } from '@keeco/contracts';
import { BookOpen, MessageSquarePlus, Plug, Sparkles } from 'lucide-react';
import { KnowledgeSourcePicker } from '../pages/knowledge/KnowledgeSourcePicker';

import SubmissionRecovery from './SubmissionRecovery';
import { SessionResourceName } from './SessionResourceName';
import { SessionAttachmentPreview } from './SessionAttachment';
import type { AgentAttachmentView } from '../../shared/api/types';
import { Select, Modal } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@tlaic/shared/api/client';
import { queryKeys } from '@tlaic/shared/hooks/queryKeys';
import type { ExecutionPluginCatalogItemView } from '@tlaic/shared/api/types';
import {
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
import { resolveModelParameterProfile } from '@tlaic/shared/modelParameters';
import { useAuth, useAuthChallenge } from '@tlaic/shared/auth';
import {
  useAaasAgents,
  useRuntimeModes,
  useSelfExecutionModels,
  useSelfSkills
} from '@tlaic/shared/hooks';
import { getAgentAttachment, uploadAgentAttachment, selectedRuntimeMode } from '@tlaic/shared/api';
import {
  AgentInputComposer,
  type AgentInputComposerAgent,
  type AgentInputComposerAttachment
} from '@tlaic/shared/ui';
import type { SessionAttachmentRef, SessionPluginSelection } from './types';
import type { UseSessionViewResult } from './useSessionView';

interface SessionComposerAdapterProps {
  scope: SessionDraftScope;
  session: UseSessionViewResult;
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
    text: string;
    key: string | number;
    resourceReference?: { resourceId: string; versionRef: string };
    /** Skill Hub「使用」: selects the installed skill for the next turn. */
    skillReference?: { skillId: string; revisionId: string; name: string };
  };
}

let localSequence = 0;

export default function SessionComposerAdapter({
  scope,
  session,
  locked,
  agentId,
  agentName,
  onAgentChange,
  prefill
}: SessionComposerAdapterProps): JSX.Element {
  const {
    officeAgentRequest,
    clearOfficeAgentRequest,
    snapshotOfficeReviewAnnotations,
    rollbackOfficeReviewAnnotations,
    focusOfficeSelection,
    officeSelection,
    officeFile,
    officePreviewOpen,
    officeModificationAnnotations
  } = useOfficePreview();
  const documentSync = useDocumentCollaborationSync();
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const signedIn = status === 'authenticated';
  const userId = user?.id;
  const operationScope = `${userId ?? 'guest'}:${scope}`;
  const [value, setValue] = useState('');
  const [attachments, setAttachments] = useState<AgentInputComposerAttachment[]>([]);
  const [previewAttachment, setPreviewAttachment] = useState<AgentAttachmentView>();
  // Capability selections load once per (user, scope) and persist as one
  // draft — refresh recovery for everything admission re-verifies anyway.
  const [initialCapabilities] = useState(() => loadSessionCapabilities(userId, scope));
  const [capabilitiesScope, setCapabilitiesScope] = useState(operationScope);
  // Attachment refs restore asynchronously (server views re-fetched below).
  // Until that restore settles for THIS scope, the in-memory attachment list
  // is NOT authoritative — persisting it would drop stored refs (data loss on
  // every reload) before the restore effect ever read them. State, not a ref:
  // the settle flip re-runs the save effect so the restored draft converges.
  const [attachmentRestoreSettled, setAttachmentRestoreSettled] = useState(false);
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
  const [explicitDocumentReferences, setDocumentReferences] = useState<SessionDocumentReference[]>(
    () => loadSessionDocumentReferences(userId, scope)
  );
  const documentReferences = useMemo(
    () =>
      explicitDocumentReferences.length
        ? explicitDocumentReferences
        : officePreviewOpen && officeSelection
          ? [
              {
                selection: officeSelection,
                annotations: officeModificationAnnotations.filter(
                  (annotation) =>
                    annotation.status === 'open' &&
                    sameOfficeSelection(annotation.selection, officeSelection)
                )
              }
            ]
          : [],
    [explicitDocumentReferences, officePreviewOpen, officeSelection, officeModificationAnnotations]
  );
  const documentDraftScope = useRef(operationScope);
  useEffect(() => {
    if (documentDraftScope.current !== operationScope) {
      documentDraftScope.current = operationScope;
      setDocumentReferences(loadSessionDocumentReferences(userId, scope));
    }
  }, [operationScope, userId, scope]);
  useEffect(() => {
    if (documentDraftScope.current === operationScope)
      saveSessionDocumentReferences(userId, scope, explicitDocumentReferences);
  }, [explicitDocumentReferences, userId, scope, operationScope]);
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
    setSendMode('advance');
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
  }, [officeAgentRequest, clearOfficeAgentRequest, userId, scope]);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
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
  const [sendMode, setSendMode] = useState<'advance' | 'steer'>('advance');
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
  const models = useSelfExecutionModels({ enabled: signedIn, includePersonalProviders: true });
  const agents = useAaasAgents(undefined, { enabled: signedIn });
  const userIdRef = useRef<string | undefined>(userId);
  userIdRef.current = userId;

  // Load once per user+scope; save on every change (best-effort).
  useEffect(() => {
    setValue(loadSessionDraft(userIdRef.current, scope));
    setAttachments([]);
    setPreviewAttachment(undefined);
    const restored = loadSessionCapabilities(userId, scope);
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
    setPluginsOpen(false);
    setSkillsOpen(false);
    setSendMode('advance');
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
  const valueRef = useRef(value);
  valueRef.current = value;
  useEffect(() => {
    if (!prefill || prefill.key === lastPrefillKey.current) return;
    lastPrefillKey.current = prefill.key;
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
      setSkillsOpen(false);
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

  const handleFiles = useCallback(async (files: File[]) => {
    const uploadScope = activeScope.current;
    for (const file of files) {
      if (activeScope.current !== uploadScope) return;
      localSequence += 1;
      const localId = `sess-attachment-${localSequence}`;
      setAttachments((current) => [
        ...current,
        {
          localId,
          name: file.name,
          mediaType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          state: 'uploading'
        }
      ]);
      try {
        const uploaded = await uploadAgentAttachment(file);
        if (activeScope.current !== uploadScope) return;
        // Persist the server-issued identity as soon as upload succeeds.
        // Parsing may outlive a reload; pending files still cannot be sent.
        setAttachments((current) =>
          current.map((item) =>
            item.localId === localId ? { ...item, attachment: uploaded } : item
          )
        );
        let view = uploaded;
        // Text parsing may still be running — settle before enabling send.
        for (let attempt = 0; view.status === 'pending' && attempt < 12; attempt += 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 1500));
          view = await getAgentAttachment(uploaded.id);
        }
        if (activeScope.current !== uploadScope) return;
        setAttachments((current) =>
          current.map((item) =>
            item.localId === localId
              ? {
                  ...item,
                  state: view.status === 'ready' ? 'ready' : 'error',
                  attachment: view,
                  error:
                    view.status === 'ready'
                      ? undefined
                      : view.status === 'failed'
                        ? '附件解析失败'
                        : '附件尚未解析完成，请稍后重试'
                }
              : item
          )
        );
      } catch {
        if (activeScope.current !== uploadScope) return;
        setAttachments((current) =>
          current.map((item) =>
            item.localId === localId ? { ...item, state: 'error', error: '上传失败' } : item
          )
        );
      }
    }
  }, []);

  const removeAttachment = useCallback((localId: string) => {
    setAttachments((current) => current.filter((item) => item.localId !== localId));
  }, []);

  const submitRefs = useMemo(
    (): SessionAttachmentRef[] =>
      attachments
        .filter(
          (item) => item.state === 'ready' && item.attachment && item.attachment.status !== 'failed'
        )
        .map((item) => ({
          fileId: item.attachment!.id,
          name: item.attachment!.name,
          mimeType: item.attachment!.mediaType,
          sizeBytes: item.attachment!.sizeBytes
        })),
    [attachments]
  );
  const uploadedRefs = useMemo(
    (): SessionAttachmentRef[] =>
      attachments.flatMap((item) =>
        item.attachment
          ? [
              {
                fileId: item.attachment.id,
                name: item.attachment.name,
                mimeType: item.attachment.mediaType,
                sizeBytes: item.attachment.sizeBytes
              }
            ]
          : []
      ),
    [attachments]
  );

  const [selectedPlugins, setSelectedPlugins] = useState<SessionPluginSelection[]>(
    initialCapabilities.plugins
  );
  const pluginCatalog = useQuery({
    queryKey: [...queryKeys.sessionPluginCatalog.current, user?.tenantId, userId],
    enabled: signedIn && (pluginsOpen || selectedPlugins.length > 0),
    queryFn: () => apiGet<{ items: ExecutionPluginCatalogItemView[] }>('/api/v1/session-plugins')
  });
  const choices = (pluginCatalog.data?.items ?? []).filter(
    (p) => p.selectable && p.installationHandle && p.installationControlVersion
  );
  const selectedOperations = selectedPlugins.flatMap((p) =>
    p.operations.map((op) => `${p.installationId}|${op}`)
  );
  const selectOperations = (values: string[]) => {
    const groups = new Map<string, SessionPluginSelection>();
    for (const value of values) {
      const [id, ...parts] = value.split('|');
      if (!id) continue;
      const item = choices.find((p) => p.installationHandle === id);
      if (!item) continue;
      const old = selectedPlugins.find((p) => p.installationId === id);
      const group = groups.get(id) ?? {
        installationId: id,
        controlVersion: old?.controlVersion ?? item.installationControlVersion!,
        operations: []
      };
      group.operations.push(parts.join('|'));
      groups.set(id, group);
    }
    setSelectedPlugins([...groups.values()]);
  };

  const skillsCatalog = useSelfSkills({
    enabled: signedIn && (skillsOpen || selectedSkills.length > 0)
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
  const selectSkills = (skillIds: string[]) => {
    const byId = new Map(skillChoices.map((skill) => [skill.id, skill]));
    setSelectedSkills(
      skillIds.flatMap((id) => {
        const revisionId = byId.get(id)?.latestRevisionId;
        return revisionId ? [{ skillId: id, revisionId }] : [];
      })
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
  useEffect(() => {
    const restoreScope = operationScope;
    setAttachmentRestoreSettled(false);
    const refs = loadSessionAttachmentRefs(userId, scope);
    if (!refs.length) {
      setAttachmentRestoreSettled(true);
      return;
    }
    const placeholders = refs.map((ref) => {
      localSequence += 1;
      return {
        localId: `sess-attachment-${localSequence}`,
        name: ref.name,
        mediaType: ref.mimeType,
        sizeBytes: ref.sizeBytes,
        state: 'uploading' as const
      };
    });
    setAttachments(placeholders);
    void (async () => {
      for (let index = 0; index < refs.length; index += 1) {
        const ref = refs[index]!;
        const placeholder = placeholders[index]!;
        try {
          let view = await getAgentAttachment(ref.fileId);
          for (let attempt = 0; view.status === 'pending' && attempt < 12; attempt += 1) {
            await new Promise((resolve) => window.setTimeout(resolve, 1500));
            view = await getAgentAttachment(ref.fileId);
          }
          if (activeScope.current !== restoreScope) return;
          setAttachments((current) =>
            current.map((item) =>
              item.localId === placeholder.localId
                ? {
                    ...item,
                    state: view.status === 'ready' ? 'ready' : 'error',
                    attachment: view,
                    error:
                      view.status === 'ready' ? undefined : '附件尚未解析完成，恢复后请重试发送'
                  }
                : item
            )
          );
        } catch {
          if (activeScope.current !== restoreScope) return;
          setAttachments((current) =>
            current.map((item) =>
              item.localId === placeholder.localId
                ? { ...item, state: 'error', error: '附件恢复失败' }
                : item
            )
          );
        }
      }
      // Every stored ref was re-fetched (or failed honestly): the draft is
      // authoritative again and later changes may persist.
      if (activeScope.current === restoreScope) setAttachmentRestoreSettled(true);
    })();
  }, [scope, userId, operationScope]);

  const handleSubmit = useCallback(async () => {
    if (!signedIn) {
      requestLogin('manual');
      return;
    }
    const text = value.trim();
    if (!text || session.submitting) return;
    if (attachments.some((item) => item.state !== 'ready')) {
      setNotice('请先处理未就绪的附件。');
      return;
    }
    if (
      sendMode === 'steer' &&
      (submitRefs.length || resourceReferences.length || documentReferences.length)
    ) {
      setNotice('带附件或产物引用的内容请排入下一轮。');
      return;
    }
    if (officePreviewOpen && officeFile && !documentReferences.length) {
      setNotice('请先保存当前修改，再选择文档中需要 AI 修改的内容。');
      return;
    }
    if (documentReferences.length && (!documentSync.ready || agentId)) {
      setNotice(
        agentId ? '文档选区修改请使用默认助手，移除当前智能体后重试。' : '请先恢复文档协作记录。'
      );
      return;
    }
    if (sendMode === 'advance' && agentId && selectedSkills.length) {
      setNotice('智能体发布自带技能，不能追加技能选择。');
      return;
    }
    setNotice(undefined);
    const selectedModel = models.data?.find(
      (model) => (model.modelCatalogId || model.modelId) === modelId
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
    if (documentReferences.length) {
      snapshotOfficeReviewAnnotations(documentReferences);
      try {
        await documentSync.saveNow();
      } catch {
        rollbackOfficeReviewAnnotations(documentReferences);
        setNotice('文档协作记录未保存，修改要求仍保留，请重试。');
        return;
      }
    }
    const result = await session.submit({
      text,
      attachments: submitRefs,
      kind: sendMode,
      ...(sendMode === 'advance'
        ? {
            plugins: documentReferences.length ? [] : selectedPlugins,
            executionOptions: agentId
              ? { approvalMode: executionOptions.approvalMode }
              : submittedExecutionOptions
          }
        : {}),
      ...(sendMode === 'advance' && selectedSkills.length ? { skills: selectedSkills } : {}),
      ...(sendMode === 'advance' && agentId ? { agentId } : {}),
      ...(sendMode === 'advance' && knowledgeBaseIds.length ? { knowledgeBaseIds } : {}),
      ...(sendMode === 'advance' && documentReferences.length ? { documentReferences } : {}),
      ...(sendMode === 'advance' && resourceReferences.length ? { resourceReferences } : {}),
      ...(sendMode === 'advance' && !agentId && modelId !== 'auto' ? { modelId } : {}),
      ...(sendMode === 'advance' && runtimeModeSelection
        ? { runtimeMode: runtimeModeSelection }
        : {})
    });
    if (activeScope.current !== operationScope) return;
    if (result.ok) {
      if (valueRef.current === value) {
        setValue('');
        persist('');
      }
      const sent = new Set(attachments.map((item) => item.localId));
      setAttachments((current) => current.filter((item) => !sent.has(item.localId)));
      setResourceReferences((current) =>
        current.filter(
          (entry) =>
            !resourceReferences.some(
              (sent) => sent.resourceId === entry.resourceId && sent.versionRef === entry.versionRef
            )
        )
      );
      setDocumentReferences((current) =>
        current.filter((entry) => !documentReferences.includes(entry))
      );
      saveSessionDocumentReferences(userId, scope, []);
      setSendMode('advance');
      if (result.disposition === 'queued')
        setNotice(
          session.state.session?.dispatchPaused
            ? '已加入队列，继续后处理。'
            : '已加入队列，当前执行结束后处理。'
        );
      return;
    }
    if (!result.recoverySessionId && documentReferences.length) {
      rollbackOfficeReviewAnnotations(documentReferences);
      void documentSync.saveNow().catch(() => {});
    }
    if (result.error && !result.recoverySessionId) setNotice(result.error);
    // Refused/failed admission keeps the content for editing and retry.
  }, [
    signedIn,
    requestLogin,
    value,
    session,
    submitRefs,
    modelId,
    models.data,
    persist,
    selectedPlugins,
    selectedSkills,
    attachments,
    executionOptions,
    operationScope,
    agentId,
    knowledgeBaseIds,
    resourceReferences,
    officePreviewOpen,
    officeFile,
    documentReferences,
    documentSync,
    snapshotOfficeReviewAnnotations,
    rollbackOfficeReviewAnnotations,
    userId,
    scope,
    runtimeModeSelection,
    sendMode
  ]);

  const busy = session.state.liveRun != null;
  const hasQueuedInput = session.state.inputs.some((input) => input.status === 'queued');
  useEffect(() => {
    if (busy && !hasQueuedInput && notice?.startsWith('已加入队列，')) setNotice('');
  }, [busy, hasQueuedInput, notice]);
  useEffect(() => {
    if (!busy) setSendMode('advance');
  }, [busy]);

  return (
    <div className="sess-composer-wrap">
      <OfficeConversationReview />
      <div className="sess-composer">
        {documentReferences.length ? (
          <section className="sess-document-references" aria-label="引用的文档范围">
            <p>
              选区修改将生成提案，采纳后才写入文档。
              {explicitDocumentReferences.length ? '' : ' 当前对话使用所显示的文档范围。'}
            </p>
            {documentReferences.map((reference, index) => (
              <div key={`${reference.selection.documentId}:${index}`}>
                <button
                  type="button"
                  className="sess-chip-button"
                  onClick={() => focusOfficeSelection(reference.selection)}
                >
                  {reference.selection.name} · {reference.selection.label} · v
                  {reference.selection.version}
                </button>
                {explicitDocumentReferences.length ? (
                  <button
                    type="button"
                    aria-label={`移除文档引用 ${reference.selection.label}`}
                    disabled={session.submitting}
                    onClick={() =>
                      setDocumentReferences((current) =>
                        current.filter((entry) => entry !== reference)
                      )
                    }
                  >
                    ×
                  </button>
                ) : null}
                {reference.annotations.map((annotation) => (
                  <p key={annotation.id}>{annotation.text}</p>
                ))}
              </div>
            ))}
            {agentId ? (
              <button type="button" onClick={() => onAgentChange?.(undefined)}>
                使用默认助手修改文档
              </button>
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
        {notice ? (
          <p className="sess-notice" role="alert" style={{ marginBottom: 8 }}>
            {notice}
          </p>
        ) : null}
        {resourceReferences.length ? (
          <div className="sess-reference-list" aria-label="引用的产物版本">
            {resourceReferences.map((reference) => (
              <button
                type="button"
                className="sess-chip-button"
                key={`${reference.resourceId}@${reference.versionRef}`}
                disabled={session.submitting}
                aria-label="移除产物引用"
                onClick={() =>
                  setResourceReferences((prior) => prior.filter((entry) => entry !== reference))
                }
              >
                <SessionResourceName
                  sessionId={scope.startsWith('session:') ? scope.slice(8) : ''}
                  resourceId={reference.resourceId}
                  versionRef={reference.versionRef}
                />{' '}
                ×
              </button>
            ))}
          </div>
        ) : null}
        {selectedSkills.length ? (
          <div className="sess-reference-list" aria-label="本轮选择的技能">
            {selectedSkills.map((selection) => {
              const name =
                skillsCatalog.data?.find((skill) => skill.id === selection.skillId)?.name ??
                (prefill?.skillReference?.skillId === selection.skillId
                  ? prefill.skillReference.name
                  : '已选择技能');
              return (
                <button
                  type="button"
                  className="sess-chip-button"
                  key={selection.skillId}
                  disabled={Boolean(locked) || session.submitting}
                  aria-label={`移除所选技能 ${name}`}
                  onClick={() =>
                    setSelectedSkills((prior) =>
                      prior.filter((entry) => entry.skillId !== selection.skillId)
                    )
                  }
                >
                  {name} ×
                </button>
              );
            })}
          </div>
        ) : null}
        <Modal
          open={pluginsOpen}
          title="本轮工具"
          footer={null}
          width={480}
          onCancel={() => setPluginsOpen(false)}
        >
          <Select
            mode="multiple"
            aria-label="选择本轮工具"
            placeholder="选择可用工具"
            style={{ width: '100%', marginBottom: 8 }}
            value={selectedOperations}
            onChange={selectOperations}
            disabled={Boolean(locked) || !signedIn || session.submitting}
            loading={pluginCatalog.isLoading}
            options={choices.flatMap((p) =>
              p.abilities.map((a, index) => ({
                value: `${p.installationHandle}|${a.id}`,
                label: `${p.name} · ${a.pendingTitle || `操作 ${index + 1}`}`
              }))
            )}
          />
          {pluginCatalog.error ? (
            <p role="alert">
              工具目录读取失败
              <button
                type="button"
                className="sess-text-button"
                onClick={() => void pluginCatalog.refetch()}
              >
                重试
              </button>
            </p>
          ) : null}
        </Modal>
        <Modal
          open={skillsOpen}
          title="本轮技能"
          footer={null}
          width={480}
          onCancel={() => setSkillsOpen(false)}
        >
          {agentId ? (
            <p className="sess-notice" role="alert">
              智能体发布自带技能，不能追加技能选择。
            </p>
          ) : null}
          <Select
            mode="multiple"
            aria-label="选择本轮技能"
            placeholder="选择可用技能（最多 8 项）"
            style={{ width: '100%', marginBottom: 8 }}
            value={selectedSkills.map((selection) => selection.skillId)}
            onChange={selectSkills}
            disabled={Boolean(locked) || !signedIn || session.submitting || Boolean(agentId)}
            loading={skillsCatalog.isLoading}
            maxCount={8}
            options={skillChoices.map((skill) => ({
              value: skill.id,
              label: skill.name
            }))}
          />
          {skillsCatalog.error ? (
            <p role="alert">
              技能目录读取失败
              <button
                type="button"
                className="sess-text-button"
                onClick={() => void skillsCatalog.refetch()}
              >
                重试
              </button>
            </p>
          ) : null}
        </Modal>
        {skillDrift && selectedSkills.length ? (
          <p className="sess-notice" role="alert">
            所选技能已变更，请重新选择
            <button type="button" className="sess-text-button" onClick={() => setSkillsOpen(true)}>
              查看
            </button>
          </p>
        ) : null}
        {!skillDrift && skillVersionUpdated ? (
          <p className="sess-notice">
            技能有新版本；本轮保留已选版本，发送时检查是否可用。
            <button type="button" className="sess-text-button" onClick={() => setSkillsOpen(true)}>
              查看
            </button>
          </p>
        ) : null}
        {runtimeModeDrift ? (
          <p className="sess-notice" role="alert">
            所选执行机制已变更，请重新选择
          </p>
        ) : null}
        {!pluginCatalog.isLoading &&
        !pluginCatalog.error &&
        selectedPlugins.some(
          (p) =>
            choices.find((c) => c.installationHandle === p.installationId)
              ?.installationControlVersion !== p.controlVersion
        ) ? (
          <p className="sess-notice" role="alert">
            所选工具已变更，请重新选择
            <button type="button" className="sess-text-button" onClick={() => setPluginsOpen(true)}>
              查看
            </button>
          </p>
        ) : null}
        {agents.error ? (
          <p className="sess-notice" role="alert">
            智能体目录加载失败。
            <button
              type="button"
              className="sess-text-button"
              onClick={() => void agents.refetch()}
            >
              重试
            </button>
          </p>
        ) : null}
        <AgentInputComposer
          features={{ quickCommands: false }}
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
            ...(busy && !session.state.session?.dispatchPaused
              ? [
                  {
                    id: 'send-mode',
                    label: sendMode === 'steer' ? '改为下一轮' : '补充当前任务',
                    description:
                      sendMode === 'steer'
                        ? '当前任务结束后处理新消息'
                        : '向当前任务追加文字，沿用当前任务配置',
                    icon: MessageSquarePlus,
                    disabled: Boolean(locked) || !signedIn || session.submitting,
                    onSelect: () => {
                      setSendMode((current) => (current === 'advance' ? 'steer' : 'advance'));
                      setNotice(undefined);
                    }
                  }
                ]
              : []),
            {
              id: 'knowledge',
              label: '知识库',
              description: '使用指定知识来源的检索结果',
              icon: BookOpen,
              onSelect: () => (signedIn ? setKnowledgeOpen(true) : requestLogin('manual'))
            },
            {
              id: 'plugins',
              label: '工具',
              description: '选择本轮可用工具',
              icon: Plug,
              onSelect: () => (signedIn ? setPluginsOpen(true) : requestLogin('manual'))
            },
            {
              id: 'skills',
              label: '技能',
              description: '为本轮任务选择已安装技能',
              icon: Sparkles,
              onSelect: () => {
                if (!signedIn) {
                  requestLogin('manual');
                  return;
                }
                if (agentId) {
                  setNotice('智能体发布自带技能，不能追加技能选择。');
                  return;
                }
                setSkillsOpen(true);
              }
            }
          ]}
          actionLayout="single"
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
            locked ? '当前会话不可发送' : sendMode === 'steer' ? '补充当前任务…' : '输入消息或任务…'
          }
          submitLabel="发送"
          submitPending={session.submitting}
          submitDisabled={Boolean(locked)}
          models={models.data ?? []}
          modelsLoading={models.isLoading}
          modelsError={models.error ? '模型目录读取失败' : undefined}
          onModelsReload={() => void models.refetch()}
          modelId={modelId}
          onModelChange={setModelId}
          permission={executionOptions.approvalMode}
          onPermissionChange={(approvalMode) =>
            setExecutionOptions((current) => ({ ...current, approvalMode }))
          }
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
