import { Alert, Button, Input, Modal } from '@keeco/components/basic';
import { useEffect, useRef, useState, type ReactNode, type ComponentPropsWithRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  WorkComponentBridgeContext,
  WorkComponentView,
  componentSelection,
  parseWorkComponent,
  workComponentDigest,
  type WorkComponentIntent,
  type WorkComponentReceipt
} from '@keeco/shared/agent';
import { mattersApi, type CaptureMatterRequest } from '@keeco/shared/api';
import { useCurrentUser } from '@keeco/shared/auth';
import { useCaptureMatter } from '@keeco/shared/hooks';

type CaptureRecord = { request: CaptureMatterRequest; receipt?: WorkComponentReceipt };
type Review = {
  intent: WorkComponentIntent;
  key: string;
  request?: CaptureMatterRequest;
  resolve: (receipt: WorkComponentReceipt) => void;
  reject: (error: Error) => void;
};

export async function verifyWorkComponentIntent(intent: WorkComponentIntent) {
  const component = parseWorkComponent(JSON.stringify(intent.component));
  if (
    !component ||
    !component.actions.includes(intent.action) ||
    (await workComponentDigest(component)) !== intent.componentDigest
  )
    throw new Error('组件内容已变化，请重新操作。');
  const entries = componentSelection(component, intent.selectedIds);
  if (component.kind !== 'matter' && intent.action !== 'open_matter' && !entries.length)
    throw new Error('请先选择需要处理的数据。');
  if (component.source.kind === 'matter') {
    await mattersApi.get(component.source.id);
  }
  return entries;
}

export function WorkComponentHost({
  collaborationId,
  onAnalyze,
  children,
  sectionRef,
  ...sectionProps
}: ComponentPropsWithRef<'section'> & {
  collaborationId?: string;
  onAnalyze: (prompt: string) => void;
  children: ReactNode;
  sectionRef?: ComponentPropsWithRef<'section'>['ref'];
}) {
  const user = useCurrentUser();
  const scope = user?.tenantId
    ? [user.tenantId, user.id, collaborationId ?? ''].map(encodeURIComponent).join(':')
    : '';
  // Keep the workspace mounted; only business action state is scoped and reset.
  return (
    <ScopedWorkComponentHost scope={scope} collaborationId={collaborationId} onAnalyze={onAnalyze}>
      <section ref={sectionRef} {...sectionProps}>
        {children}
      </section>
    </ScopedWorkComponentHost>
  );
}

function ScopedWorkComponentHost({
  scope,
  collaborationId,
  onAnalyze,
  children
}: {
  scope: string;
  collaborationId?: string;
  onAnalyze: (prompt: string) => void;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const capture = useCaptureMatter();
  const [review, setReview] = useState<Review>();
  const reviewRef = useRef<Review | undefined>(undefined);
  const alive = useRef(true);
  const currentScope = useRef(scope);
  useEffect(() => {
    alive.current = true;
    currentScope.current = scope;
    reviewRef.current = undefined;
    setReview(undefined);
    setTitle('');
    setDescription('');
    setError('');
    saving.current = false;
    return () => {
      alive.current = false;
      reviewRef.current?.reject(new Error('已离开当前会话。'));
    };
  }, [scope]);
  const scopeIsCurrent = () => alive.current && currentScope.current === scope;
  const requireCurrentScope = () => {
    if (!scopeIsCurrent()) throw new Error('已离开当前会话，请重新操作。');
  };
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const saving = useRef(false);

  async function dispatch(intent: WorkComponentIntent): Promise<WorkComponentReceipt> {
    if (!scope || !collaborationId) throw new Error('请登录并打开会话后再操作。');
    await verifyWorkComponentIntent(intent);
    requireCurrentScope();
    if (intent.action === 'open_matter' && intent.component.source.kind === 'matter') {
      navigate(`/matter?matterId=${encodeURIComponent(intent.component.source.id)}`);
      return { requestId: intent.requestId, status: 'prepared', message: '已打开最新事项。' };
    }
    // Recheck collaboration membership before consuming inline model-authored data.
    await mattersApi.collaborationContext(collaborationId);
    requireCurrentScope();
    if (intent.action === 'analyze') {
      const component = intent.component;
      const selected = new Set(intent.selectedIds);
      const cellText = (value: string | number | boolean | null) =>
        value === null ? '无' : typeof value === 'boolean' ? (value ? '是' : '否') : String(value);
      const data =
        component.kind === 'chart'
          ? component.points
              .filter((point) => selected.has(point.id))
              .map((point) => `- ${point.label}：${point.value}${component.unit ?? ''}`)
              .join('\n')
          : component.kind === 'table'
            ? component.rows
                .filter((row) => selected.has(row.id))
                .map(
                  (row) =>
                    `- ${row.cells.map((cell, index) => `${component.columns[index].label}：${cellText(cell)}`).join('；')}`
                )
                .join('\n')
            : component.summary;
      onAnalyze(
        `请分析「${component.title}」中所选的数据。\n来源：${component.source.label}\n\n${data}`
      );
      return {
        requestId: intent.requestId,
        status: 'prepared',
        message: '所选数据已放入输入框，核对后发送即可。'
      };
    }
    if (intent.action !== 'capture_matter') throw new Error('此操作不可用。');
    if (reviewRef.current) throw new Error('请先完成当前事项的核对。');
    const key = `work-component-capture:v1:${scope}:${intent.componentDigest}:${[...intent.selectedIds].sort().join(',')}`;
    let saved: CaptureRecord | undefined;
    const raw = sessionStorage.getItem(key);
    if (raw) {
      try {
        saved = JSON.parse(raw) as CaptureRecord;
      } catch {
        throw new Error('保存记录无法读取，请从事项列表核对之前的操作。');
      }
      if (saved?.request?.collaborationId !== collaborationId || !saved.request.requestKey)
        throw new Error('保存记录无效，请从事项列表核对之前的操作。');
    }
    if (saved?.receipt?.matterId) {
      await mattersApi.get(saved.receipt.matterId);
      return saved.receipt;
    }
    setTitle(saved?.request.title ?? intent.component.title);
    setDescription(saved?.request.description ?? '跟进所选数据，补充分析结果与完成标准。');
    setError('');
    return new Promise<WorkComponentReceipt>((resolve, reject) => {
      const next = { intent, key, request: saved?.request, resolve, reject };
      reviewRef.current = next;
      setReview(next);
    });
  }

  async function confirmCapture() {
    const current = reviewRef.current;
    if (!current || !collaborationId || saving.current) return;
    if (!title.trim()) {
      setError('请填写事项名称。');
      return;
    }
    saving.current = true;
    setError('');
    try {
      await verifyWorkComponentIntent(current.intent);
      requireCurrentScope();
      const request = current.request ?? {
        requestKey: current.intent.requestId,
        collaborationId,
        sourceMatter:
          current.intent.component.source.kind === 'matter'
            ? {
                matterId: current.intent.component.source.id,
                rowVersion: current.intent.component.source.rowVersion,
                factRevision: current.intent.component.source.factRevision
              }
            : undefined,
        title: title.trim(),
        description: description.trim(),
        memory: JSON.stringify({
          source: 'reviewed-work-component/v1',
          componentDigest: current.intent.componentDigest,
          component: current.intent.component,
          selectedIds: current.intent.selectedIds
        })
      };
      // Save exact reviewed bytes before a side effect. An uncertain response
      // can only replay these bytes and this key, including after navigation.
      sessionStorage.setItem(current.key, JSON.stringify({ request }));
      current.request = request;
      setReview({ ...current });
      const saved = await capture.mutateAsync(request);
      const receipt: WorkComponentReceipt = {
        requestId: request.requestKey,
        status: 'committed',
        matterId: saved.matter.matterId,
        message: '事项已保存，可在事项列表继续补充目标。'
      };
      sessionStorage.setItem(current.key, JSON.stringify({ request, receipt }));
      if (!scopeIsCurrent()) return;
      current.resolve(receipt);
      reviewRef.current = undefined;
      setReview(undefined);
    } catch (reason) {
      if (scopeIsCurrent())
        setError(reason instanceof Error ? reason.message : '保存结果尚未确认，请重试同一份内容。');
    } finally {
      if (scopeIsCurrent()) saving.current = false;
    }
  }
  const closeReview = () => {
    if (saving.current) return;
    reviewRef.current?.reject(new Error('已关闭核对窗口。'));
    reviewRef.current = undefined;
    setReview(undefined);
  };
  return (
    <WorkComponentBridgeContext.Provider
      value={
        scope && collaborationId
          ? { scopeKey: scope, actions: ['analyze', 'capture_matter', 'open_matter'], dispatch }
          : undefined
      }
    >
      {children}
      <Modal
        open={Boolean(review)}
        title="作为事项跟进"
        onCancel={closeReview}
        footer={
          <>
            <Button disabled={capture.isPending} onClick={closeReview}>
              关闭
            </Button>
            <Button
              type="primary"
              loading={capture.isPending}
              onClick={() => void confirmCapture()}
            >
              {review?.request ? '重试同一份内容' : '确认保存事项'}
            </Button>
          </>
        }
      >
        <p>核对事项名称和完成标准。所选数据与来源快照会一并保存。</p>
        {error ? (
          <Alert type="error" showIcon title="事项尚未确认保存" description={error} />
        ) : null}
        <label style={{ display: 'block', margin: '16px 0' }}>
          事项名称
          <Input
            value={title}
            disabled={Boolean(review?.request)}
            maxLength={160}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label style={{ display: 'block', margin: '16px 0' }}>
          背景与完成标准
          <Input.TextArea
            value={description}
            disabled={Boolean(review?.request)}
            maxLength={1000}
            rows={3}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        {review ? (
          <WorkComponentBridgeContext.Provider value={undefined}>
            <WorkComponentView
              component={
                review.intent.component.kind === 'chart'
                  ? {
                      ...review.intent.component,
                      points: review.intent.component.points.filter((point) =>
                        review.intent.selectedIds.includes(point.id)
                      )
                    }
                  : review.intent.component.kind === 'table'
                    ? {
                        ...review.intent.component,
                        rows: review.intent.component.rows.filter((row) =>
                          review.intent.selectedIds.includes(row.id)
                        )
                      }
                    : review.intent.component
              }
            />
          </WorkComponentBridgeContext.Provider>
        ) : null}
      </Modal>
    </WorkComponentBridgeContext.Provider>
  );
}
