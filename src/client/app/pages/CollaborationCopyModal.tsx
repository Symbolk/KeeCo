import { collaborationRequestFeedback } from './collaborationRequestFeedback';
import { Button, Checkbox, Modal } from 'antd';
import { Brain, UserRound } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { CollaboratorView } from '@tlaic/shared/api';
import { ApiError } from '@tlaic/shared/api';
import { useResponsiveModalWidth } from '@tlaic/shared/ui';
import { CollaborationAvatar } from './collaborationAvatar';
import {
  collaboratorCopyKey,
  copyCollaborationWorkspace,
  hasCopyableMemoryText,
  isLockedCopyCollaborator,
  loadCollaborationCopySnapshot,
  sourceCollaborationPreview,
  type CollaborationCopyResult,
  type CollaborationCopySource,
  type CollaborationCopySnapshot
} from './collaborationCopy';
import './CollaborationCopyModal.css';

export function CollaborationCopyModal({
  open,
  source,
  currentUserId,
  currentUserName,
  onCancel,
  onCopied
}: {
  open: boolean;
  source: CollaborationCopySource | null;
  currentUserId?: string;
  currentUserName?: string;
  onCancel: () => void;
  onCopied: (result: CollaborationCopyResult) => void;
}) {
  const modalWidth = useResponsiveModalWidth('28vw');
  const [snapshot, setSnapshot] = useState<CollaborationCopySnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [selectedCollaboratorKeys, setSelectedCollaboratorKeys] = useState<string[]>([]);
  const [includeMemory, setIncludeMemory] = useState(false);

  useEffect(() => {
    if (!open || !source?.collaborationId) {
      setSnapshot(null);
      setError('');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    void loadCollaborationCopySnapshot({
      collaborationId: source.collaborationId,
      title: source.title,
      purpose: source.purpose,
      latestRunId: source.latestRunId
    })
      .then((next) => {
        if (cancelled) return;
        setSnapshot(next);
        setSelectedCollaboratorKeys(next.collaborators.map(collaboratorCopyKey));
        setIncludeMemory(hasCopyableMemoryText(next.memoryText));
      })
      .catch((cause) => {
        if (cancelled) return;
        setSnapshot(null);
        setError(cause instanceof ApiError ? cause.message : '读取失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, source?.collaborationId, source?.latestRunId, source?.purpose, source?.title]);

  const collaboratorOptions = useMemo(
    () =>
      (snapshot?.collaborators ?? []).map((item) => ({
        key: collaboratorCopyKey(item),
        label: collaboratorCopyLabel(item, currentUserId, currentUserName),
        locked: isLockedCopyCollaborator(item, currentUserId),
        collaborator: item
      })),
    [currentUserId, currentUserName, snapshot?.collaborators]
  );
  const lockedCollaborators = collaboratorOptions.filter((item) => item.locked);
  const selectableCollaborators = collaboratorOptions.filter((item) => !item.locked);
  const selectableCollaboratorKeys = selectableCollaborators.map((item) => item.key);
  const memoryAvailable = hasCopyableMemoryText(snapshot?.memoryText ?? '');
  const selectedCollaboratorCount = selectedCollaboratorKeys.length;
  const copyTitle = source?.title
    ? `复制「${sourceCollaborationPreview(source.title)}」`
    : '复制协作';

  function toggleCollaborator(key: string, checked: boolean) {
    setSelectedCollaboratorKeys((current) =>
      checked ? [...new Set([...current, key])] : current.filter((item) => item !== key)
    );
  }

  function toggleAllCollaborators(checked: boolean) {
    const locked = lockedCollaborators.map((item) => item.key);
    setSelectedCollaboratorKeys(checked ? [...locked, ...selectableCollaboratorKeys] : locked);
  }

  async function handleCopy() {
    if (!source?.collaborationId || !snapshot || loading || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const selectedCollaborators = snapshot.collaborators.filter((item) =>
        selectedCollaboratorKeys.includes(collaboratorCopyKey(item))
      );
      const result = await copyCollaborationWorkspace({
        sourceCollaborationId: source.collaborationId,
        sourceTitle: source.title,
        purpose: source.purpose,
        currentUserId,
        selection: {
          collaborators: selectedCollaborators,
          plugins: { collaborationPluginIds: [], agentOverrides: [] },
          includeMemory
        }
      });
      onCopied(result);
    } catch (cause) {
      setError(collaborationRequestFeedback(cause, '复制结果尚未确认，请先核对协作列表。'));
    } finally {
      setSubmitting(false);
    }
  }

  const allCollaboratorsSelected =
    selectableCollaboratorKeys.length > 0 &&
    selectableCollaboratorKeys.every((key) => selectedCollaboratorKeys.includes(key));
  const someCollaboratorsSelected = selectableCollaboratorKeys.some((key) =>
    selectedCollaboratorKeys.includes(key)
  );

  return (
    <Modal
      className="collaboration-copy-modal"
      open={open}
      width={modalWidth}
      title={null}
      footer={null}
      destroyOnHidden
      aria-labelledby="collaboration-copy-modal-title"
      onCancel={onCancel}
    >
      <header className="collaboration-copy-modal-header">
        <strong id="collaboration-copy-modal-title">{copyTitle}</strong>
      </header>
      {error ? <p className="collaboration-copy-modal-error">{error}</p> : null}
      {loading ? (
        <p className="collaboration-copy-modal-status">读取中…</p>
      ) : (
        <div className="collaboration-copy-modal-sections">
          <CopyChoiceSection
            icon={<UserRound size={14} aria-hidden />}
            title="协作者"
            countLabel={
              collaboratorOptions.length > 1
                ? `${selectedCollaboratorCount}/${collaboratorOptions.length}`
                : undefined
            }
            selectAllLabel="全选协作者"
            allSelected={allCollaboratorsSelected}
            someSelected={someCollaboratorsSelected}
            canSelectAll={selectableCollaboratorKeys.length > 1}
            onToggleAll={toggleAllCollaborators}
          >
            {lockedCollaborators.map((item) => (
              <div key={item.key} className="collaboration-copy-item is-locked">
                <CollaborationAvatar seed={item.collaborator.principal.id} size={24} />
                <span>
                  <b>{item.label}</b>
                </span>
                <em>所有者</em>
              </div>
            ))}
            {selectableCollaborators.map((item) => (
              <CopyChoiceRow
                key={item.key}
                checked={selectedCollaboratorKeys.includes(item.key)}
                label={item.label}
                onChange={(checked) => toggleCollaborator(item.key, checked)}
              >
                <CollaborationAvatar seed={item.collaborator.principal.id} size={24} />
              </CopyChoiceRow>
            ))}
            {collaboratorOptions.length ? null : (
              <p className="collaboration-copy-modal-empty">无</p>
            )}
          </CopyChoiceSection>
          <section className="collaboration-copy-modal-section" aria-label="记忆">
            <header>
              <span>
                <Brain size={14} aria-hidden />
                记忆
              </span>
            </header>
            {memoryAvailable ? (
              <CopyChoiceRow checked={includeMemory} label="记忆" onChange={setIncludeMemory}>
                <span className="collaboration-copy-memory-mark" aria-hidden>
                  <Brain size={14} />
                </span>
              </CopyChoiceRow>
            ) : (
              <p className="collaboration-copy-modal-empty">无</p>
            )}
          </section>
        </div>
      )}
      <footer className="collaboration-copy-modal-footer">
        <Button aria-label="取消" onClick={onCancel}>
          取消
        </Button>
        <Button
          type="primary"
          aria-label="复制"
          loading={submitting}
          disabled={loading || !snapshot}
          onClick={() => void handleCopy()}
        >
          复制
        </Button>
      </footer>
    </Modal>
  );
}

function CopyChoiceSection({
  icon,
  title,
  countLabel,
  selectAllLabel,
  allSelected,
  someSelected,
  canSelectAll,
  onToggleAll,
  children
}: {
  icon: ReactNode;
  title: string;
  countLabel?: string;
  selectAllLabel: string;
  allSelected: boolean;
  someSelected: boolean;
  canSelectAll: boolean;
  onToggleAll: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <section className="collaboration-copy-modal-section" aria-label={title}>
      <header>
        <span>
          {icon}
          {title}
          {countLabel ? <small>{countLabel}</small> : null}
        </span>
        {canSelectAll ? (
          <button
            type="button"
            className={`collaboration-copy-select-all${allSelected ? ' is-on' : ''}${
              someSelected && !allSelected ? ' is-partial' : ''
            }`}
            aria-label={selectAllLabel}
            aria-pressed={allSelected}
            onClick={() => onToggleAll(!allSelected)}
          >
            {allSelected ? '取消全选' : '全选'}
          </button>
        ) : null}
      </header>
      <div className="collaboration-copy-modal-choices">{children}</div>
    </section>
  );
}

function CopyChoiceRow({
  checked,
  label,
  onChange,
  children
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div
      className={`collaboration-copy-item${checked ? ' is-checked' : ''}`}
      onClick={() => onChange(!checked)}
    >
      {children}
      <span>
        <b>{label}</b>
      </span>
      <Checkbox
        checked={checked}
        aria-label={label}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => onChange(event.target.checked)}
      />
    </div>
  );
}

function collaboratorCopyLabel(
  collaborator: CollaboratorView,
  currentUserId?: string,
  currentUserName?: string
): string {
  if (
    collaborator.principal.type === 'human' &&
    currentUserId &&
    collaborator.principal.id === currentUserId
  ) {
    return currentUserName || collaborator.displayName || '我';
  }
  if (!collaborator.displayName || collaborator.displayName === collaborator.principal.id) {
    return collaborator.principal.type === 'human' ? '协作者' : collaborator.principal.id;
  }
  return collaborator.displayName;
}
