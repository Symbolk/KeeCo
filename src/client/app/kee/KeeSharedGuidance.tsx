import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@keeco/components/basic/Controls';
import type { KeeObservationMode, KeeSharedSession } from '@keeco/contracts';
export function SharedGuidance({
  data,
  send
}: {
  data: KeeSharedSession;
  send: (input: unknown) => Promise<void>;
}) {
  const [text, setText] = useState(data.memory?.text ?? '');
  const [saveRevision, setSaveRevision] = useState(data.memory?.revision);
  const [decision, setDecision] = useState(''),
    [guidance, setGuidance] = useState(''),
    [baseRevision, setBaseRevision] = useState<string | null>(null),
    [mode, setMode] = useState<KeeObservationMode>('represent-owner');
  const event = data.events.find((e) => e.id === decision && e.decisionSource);
  const attention = event?.attention;
  const changed = !!decision && (!attention || attention.revision !== baseRevision);
  const update = useMutation({ mutationFn: send });
  return (
    <div>
      {data.memory && (
        <details>
          <summary>编辑共享会话记忆</summary>
          <textarea
            aria-label="共享会话记忆"
            value={text}
            maxLength={8000}
            onChange={(e) => setText(e.target.value)}
          />
          <Button
            disabled={
              update.isPending || saveRevision !== data.memory.revision || text === data.memory.text
            }
            onClick={() =>
              update.mutate({ action: 'memory', expectedRevision: saveRevision, text })
            }
          >
            保存记忆
          </Button>
          {saveRevision !== data.memory.revision && (
            <Button
              onClick={() => {
                setText(data.memory!.text);
                setSaveRevision(data.memory!.revision);
              }}
            >
              载入最新版本
            </Button>
          )}
        </details>
      )}
      <details>
        <summary>请这个 Kee 继续关注</summary>
        <label>
          决定{' '}
          <select
            value={decision}
            disabled={update.isPending}
            onChange={(e) => {
              const item = data.events.find((row) => row.id === e.target.value);
              update.reset();
              setDecision(e.target.value);
              setBaseRevision(item?.attention?.revision ?? null);
              setGuidance(item?.attention?.guidance ?? '');
              setMode(item?.attention?.observationMode ?? 'represent-owner');
            }}
          >
            <option value="">选择决定</option>
            {data.events
              .filter((e) => e.decisionSource && e.attention)
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
          </select>
        </label>
        {decision && (
          <>
            <label>
              关注条件{' '}
              <textarea
                value={guidance}
                disabled={update.isPending}
                maxLength={300}
                onChange={(e) => setGuidance(e.target.value)}
              />
            </label>
            <label>
              观察身份{' '}
              <select
                value={mode}
                disabled={update.isPending}
                onChange={(e) => setMode(e.target.value as KeeObservationMode)}
              >
                <option value="represent-owner">代表来源设备的所有者</option>
                <option value="self" disabled={!attention?.selfAvailable}>
                  Kee 自己的会话成员身份
                </option>
              </select>
            </label>
            {changed && (
              <div role="status">
                {attention ? (
                  <>
                    <p>
                      关注设置已更新。
                      {attention.mode === 'active' ? '正在关注' : '当前未在关注'}。条件为「
                      {attention.guidance || '未设置'}」，观察身份为
                      {attention.observationMode === 'self' ? 'Kee 自己' : '代表来源设备的所有者'}。
                    </p>
                    <Button
                      onClick={() => {
                        setBaseRevision(attention.revision);
                        update.reset();
                      }}
                    >
                      已核对，保留我的草稿
                    </Button>
                    <Button
                      onClick={() => {
                        setGuidance(attention.guidance ?? '');
                        setMode(attention.observationMode);
                        setBaseRevision(attention.revision);
                        update.reset();
                      }}
                    >
                      采用最新设置
                    </Button>
                  </>
                ) : (
                  <p>这项决定当前不可编辑，草稿已保留。</p>
                )}
              </div>
            )}
            <Button
              disabled={
                changed ||
                update.isPending ||
                !guidance.trim() ||
                (mode === 'self' && !attention?.selfAvailable)
              }
              onClick={() =>
                update.mutate(
                  {
                    action: 'attention',
                    eventId: decision,
                    expectedRevision: baseRevision,
                    guidance,
                    mode
                  },
                  { onSuccess: () => setDecision('') }
                )
              }
            >
              保存关注
            </Button>
            {attention?.mode === 'active' && (
              <Button
                disabled={update.isPending || changed}
                onClick={() =>
                  update.mutate(
                    {
                      action: 'attention',
                      eventId: decision,
                      expectedRevision: baseRevision,
                      guidance: null,
                      mode
                    },
                    { onSuccess: () => setDecision('') }
                  )
                }
              >
                停止关注
              </Button>
            )}
          </>
        )}
      </details>
      {update.isError && <p role="alert">{update.error.message}</p>}
      {!changed && update.isSuccess && <p role="status">已保存到来源设备。</p>}
    </div>
  );
}
