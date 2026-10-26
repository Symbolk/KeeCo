import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { useEffect, useRef, useState } from 'react';
import { Modal } from '@keeco/components/basic';
import { useQueryClient } from '@tanstack/react-query';
import {
  createConfirmedAutomation,
  automationApi,
  type AutomationTask as WireTask,
  type ConfirmedAutomationRequest
} from '@keeco/shared/api';
import { queryKeys } from '@keeco/shared/hooks';
import { AutomationEditorModal } from './AutomationEditorModal';
import { prepareAutomationDraft } from './collaborationAutomationDraft';
import { automationSubmissionPrefix } from './collaborationAutomationRecovery';
import { toAutomationTaskRequest, type AutomationTask } from './automationTaskModel';

interface Submission {
  version: 1;
  collaborationId: string;
  form: AutomationTask;
  request: ConfirmedAutomationRequest;
  task?: WireTask;
}

export function CollaborationAutomationCreateModal({
  candidate,
  collaborationId,
  idempotencyKey,
  tenantId,
  userId,
  onClose,
  onCreated
}: {
  candidate: string;
  collaborationId: string;
  idempotencyKey: string;
  tenantId: string;
  userId: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const queryClient = useQueryClient();
  const storageKey =
    automationSubmissionPrefix(tenantId, userId) + encodeURIComponent(idempotencyKey);
  const [loaded] = useState((): { submission?: Submission; error?: string } => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return {};
      const submission = JSON.parse(raw) as Submission;
      if (
        submission.version !== 1 ||
        submission.request?.idempotencyKey !== idempotencyKey ||
        !submission.form?.frequency
      ) {
        throw new Error('invalid confirmation record');
      }
      return { submission };
    } catch {
      return { error: '正在读取任务的实际创建结果…' };
    }
  });
  const [submission, setSubmission] = useState(loaded.submission);
  const [recoveryRequired, setRecoveryRequired] = useState(
    Boolean(loaded.error || loaded.submission?.task)
  );
  const [recoveredTask, setRecoveredTask] = useState<WireTask>();
  const [error, setError] = useState(loaded.error ?? '');
  const [pending, setPending] = useState(false);
  const busyRef = useRef(false);
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  async function submit(form: AutomationTask) {
    if (busyRef.current || recoveryRequired) return;
    busyRef.current = true;
    setPending(true);
    setError('');
    try {
      const frozen: Submission = submission ?? {
        version: 1,
        collaborationId,
        form,
        request: { ...toAutomationTaskRequest(form), idempotencyKey }
      };
      // Save BEFORE the first write. Refresh, lost responses and double clicks
      // all return to this same request, never to a new create operation.
      try {
        localStorage.setItem(storageKey, JSON.stringify(frozen));
      } catch {
        /* The server owns the durable write receipt. */
      }
      setSubmission(frozen);
      const task = await createConfirmedAutomation(frozen.request, {
        tenantId,
        assertActive: () => {
          if (!activeRef.current) throw new Error('请返回原工作空间核对任务。');
        }
      });
      if (!activeRef.current) return;
      const completed = { ...frozen, task };
      // If this persistence fails, the pending record still safely replays.
      try {
        localStorage.setItem(storageKey, JSON.stringify(completed));
      } catch {
        /* The server owns the durable write receipt. */
      }
      setSubmission(completed);
      void queryClient.invalidateQueries({ queryKey: queryKeys.automation.tasks() });
      onCreated();
    } catch (cause) {
      if (activeRef.current)
        setError(cause instanceof Error ? cause.message : '创建结果未能确认，请重试核对。');
    } finally {
      busyRef.current = false;
      if (activeRef.current) setPending(false);
    }
  }

  async function recover() {
    setPending(true);
    try {
      const result = await automationApi.findByIdempotencyKey(idempotencyKey);
      if (!activeRef.current) return;
      setRecoveredTask(result.task);
      setSubmission(undefined);
      try {
        localStorage.removeItem(storageKey);
      } catch {
        /* Current task data and the write receipt remain on the server. */
      }
      setRecoveryRequired(false);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法读取任务结果，请重试。');
    } finally {
      if (activeRef.current) setPending(false);
    }
  }
  useEffect(() => {
    if (recoveryRequired) void recover();
  }, []);

  if ((!recoveryRequired && submission?.task) || recoveredTask) {
    const task = (submission?.task ?? recoveredTask)!;
    return (
      <Modal
        open
        title={interfaceCopy('任务已创建')}
        onCancel={onClose}
        onOk={onClose}
        okText={interfaceCopy('完成')}
        cancelButtonProps={{ style: { display: 'none' } }}
      >
        <p>{task.name}</p>
        <p>{task.enabled ? interfaceCopy('当前已启用') : interfaceCopy('当前已暂停')}</p>
        {task.nextDueAt ? (
          <p>
            {interfaceCopy('首次执行时间：')}
            {new Date(task.nextDueAt).toLocaleString(interfaceLocale(), {
              timeZone: task.schedule.timezone
            })}
            （{task.schedule.timezone}）
          </p>
        ) : null}
        <a href={`/automations?id=${encodeURIComponent(task.id)}`}>
          {interfaceCopy('查看任务与当前状态')}
        </a>
      </Modal>
    );
  }
  return (
    <AutomationEditorModal
      open
      mode="create"
      title={interfaceCopy('确认定时任务')}
      initialValues={submission?.form ?? prepareAutomationDraft(candidate)}
      confirmText={submission ? '重试核对结果' : '确认创建'}
      pending={pending}
      locked={Boolean(submission) || recoveryRequired}
      submitError={error || (submission ? '已保留本次提交；重试会核对同一任务。' : undefined)}
      onCancel={() => {
        if (!busyRef.current) onClose();
      }}
      onSave={(form) => void submit(form)}
      onRetry={() => {
        if (recoveryRequired) void recover();
        else if (submission) void submit(submission.form);
      }}
    />
  );
}
