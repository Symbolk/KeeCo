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
    [mode, setMode] = useState<KeeObservationMode>('represent-owner');
  const event = data.events.find((e) => e.id === decision && e.decisionSource);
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
            onChange={(e) => {
              const item = data.events.find((row) => row.id === e.target.value);
              setDecision(e.target.value);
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
        {event?.attention && (
          <>
            <label>
              关注条件{' '}
              <textarea
                value={guidance}
                maxLength={300}
                onChange={(e) => setGuidance(e.target.value)}
              />
            </label>
            <label>
              观察身份{' '}
              <select value={mode} onChange={(e) => setMode(e.target.value as KeeObservationMode)}>
                <option value="represent-owner">代表我</option>
                <option value="self" disabled={!event.attention.selfAvailable}>
                  Kee 自己的会话成员身份
                </option>
              </select>
            </label>
            <Button
              disabled={update.isPending || !guidance.trim()}
              onClick={() =>
                update.mutate({
                  action: 'attention',
                  eventId: event.id,
                  expectedRevision: event.attention!.revision,
                  guidance,
                  mode
                })
              }
            >
              保存关注
            </Button>
            {event.attention.mode === 'active' && (
              <Button
                disabled={update.isPending}
                onClick={() =>
                  update.mutate({
                    action: 'attention',
                    eventId: event.id,
                    expectedRevision: event.attention!.revision,
                    guidance: null,
                    mode
                  })
                }
              >
                停止关注
              </Button>
            )}
          </>
        )}
      </details>
      {update.isError && <p role="alert">{update.error.message}</p>}
      {update.isSuccess && <p role="status">已保存到来源设备。</p>}
    </div>
  );
}
