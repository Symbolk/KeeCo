import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Disclosure, Select } from '@keeco/components/basic';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { KeeSnapshotRef, KeeSharedSession } from '@keeco/contracts';
import { Button } from '@keeco/components/basic/Controls';
import { Observations, ConversationActivity } from './KeeActivityRecords';

interface Props {
  snapshots: KeeSnapshotRef[];
  scope: string;
  load: (ref: KeeSnapshotRef, part: number, signal: AbortSignal) => Promise<{ data: string }>;
}
export function KeeSharedMemory({ snapshots, scope, load }: Props) {
  const [chosen, select] = useState('');
  const current = snapshots.find((s) => s.stream === chosen);
  const query = useQuery({
    queryKey: ['kee-private-copy', scope, current?.stream, current?.revision, current?.digest],
    enabled: !!current,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const snap = current!;
      if (snap.parts < 1 || snap.parts > 1024) throw new Error('同步分片数量无效。');
      const ordered: Uint8Array<ArrayBuffer>[] = [];
      for (let i = 0; i < snap.parts; i++) {
        const { data } = await load(snap, i, signal);
        if (data.length > 12000) throw new Error('同步分片过大。');
        ordered.push(
          Uint8Array.from(atob(data.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
            c.charCodeAt(0)
          )
        );
      }
      const compressed = new Blob(ordered);
      const digest = Array.from(
        new Uint8Array(await crypto.subtle.digest('SHA-256', await compressed.arrayBuffer())),
        (b) => b.toString(16).padStart(2, '0')
      ).join('');
      if (digest !== snap.digest) throw new Error('记录在读取期间已变化。');
      const reader = compressed.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
      const result: Uint8Array<ArrayBuffer>[] = [];
      let size = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 16 * 1024 * 1024) throw new Error('记录过大。');
          result.push(new Uint8Array(part.value));
        }
      } finally {
        await reader.cancel();
      }
      const session = JSON.parse(await new Blob(result).text()) as KeeSharedSession;
      if (
        session.subjectId !== snap.subjectId ||
        session.sessionId !== snap.sourceSession ||
        !Array.isArray(session.events) ||
        !Array.isArray(session.activity)
      )
        throw new Error('同步来源无法核实。');
      return session;
    }
  });
  if (!snapshots.length) return null;
  return (
    <section>
      <h2>从我的设备同步的会话</h2>
      <label>
        来源会话{' '}
        <Select
          value={current?.stream ?? ''}
          onChange={(value) => select(value)}
          aria-label="来源会话"
          options={[
            { value: '', label: '选择会话' },
            ...snapshots.map((s) => ({ value: s.stream, label: s.title || s.sourceSession }))
          ]}
        />
      </label>
      {current &&
        (query.isError ? (
          <StatusNotice as="p" tone="warning" role="alert">
            暂时无法读取这份记录。<Button onClick={() => void query.refetch()}>重试</Button>
          </StatusNotice>
        ) : query.isPending ? (
          <ContentState busy title={'正在读取…'} />
        ) : (
          <>
            <p>
              Kee {current.subjectId} · 同步于 {new Date(current.updatedAt).toLocaleString()}
            </p>
            {query.data.memory?.text && (
              <Disclosure>
                <Disclosure.Summary>
                  会话记忆 · 版本 {query.data.memory.revision}
                </Disclosure.Summary>
                <p className="kee-memory-text">{query.data.memory.text}</p>
              </Disclosure>
            )}
            {query.data.events
              .filter((e) => e.summary || e.methods?.length)
              .map((e) => (
                <Disclosure key={e.id}>
                  <Disclosure.Summary>{e.title}</Disclosure.Summary>
                  <p>{e.summary}</p>
                  {e.methods?.map((m) => (
                    <p key={m.revision}>
                      {m.active ? '采用的做法' : '曾用的做法'} · {m.guidance}
                    </p>
                  ))}
                </Disclosure>
              ))}
            <Observations rows={query.data.activity} sourceUser="来源用户" />
            <ConversationActivity rows={query.data.runtime ?? []} sourceUser="来源用户" />
          </>
        ))}
    </section>
  );
}
