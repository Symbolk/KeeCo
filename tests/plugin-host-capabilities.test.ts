import { describe, it, expect, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  createPluginHostCapabilities,
  pluginModelRequest
} from '../apps/api/src/plugin-host-capabilities.js';
import type { PluginEngineCall } from '../apps/api/src/plugin-engine-host.js';
import type { SafeWebTransport } from '@keeco/websearch';

function fixture(allowProgress = false, allowDelivery = false) {
  const assertCurrent = vi.fn(async () => {});
  const model = vi.fn(async () => ({ content: 'verified', toolCalls: [] }));
  const publish = vi.fn(async () => ({
    id: newEntityId(),
    mime: 'text/markdown'
  }));
  const request = vi.fn(async () => ({
    finalUrl: 'https://example.org/a',
    statusCode: 200,
    contentType: 'text/html',
    body: Buffer.from('page'),
    revalidate: async () => {}
  }));
  const guarded = vi.fn();
  const progress = vi.fn(async () => {});
  const deliver = vi.fn<NonNullable<Parameters<typeof createPluginHostCapabilities>[0]['deliver']>>(
    async () => {}
  );
  const operation = vi.fn();
  const guard = async <T>(work: () => Promise<T>): Promise<T> => {
    guarded();
    return work();
  };
  const input = {
    invocation: { principal: { tenantId: 'test' } },
    signal: new AbortController().signal,
    assertCurrent
  } as unknown as PluginEngineCall;
  const host = createPluginHostCapabilities({
    input,
    guard,
    model,
    publish,
    progress,
    deliver,
    onOperation: operation,
    network: { request } as unknown as SafeWebTransport,
    registration: {
      entry: '',
      sha256: '',
      configuration: {},
      resources: 'host',
      capabilities: [
        'model.chat',
        'network.request',
        'artifacts.write',
        ...(allowProgress ? ['progress.report'] : []),
        ...(allowDelivery ? ['artifacts.deliver'] : [])
      ],
      networkHosts: ['example.org']
    }
  });
  return {
    host,
    assertCurrent,
    model,
    publish,
    request,
    progress,
    deliver,
    operation,
    guard: guarded
  };
}
describe('plugin host ports', () => {
  it('delivers a published MP4 as a typed playable result without interpreting its bytes as text', async () => {
    const f = fixture(false, true);
    const artifact = (await f.host.call('artifacts.write', {
      name: 'brief.mp4',
      mime: 'video/mp4',
      body: Buffer.from('\0\0\0\x18ftypmp42').toString('base64')
    })) as { id: string };
    await f.host.call('artifacts.deliver', { artifactId: artifact.id, title: '简报视频' });
    expect(f.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ mediaType: 'video/mp4', text: expect.stringContaining('下载视频') })
    );
  });
  it('delivers only Markdown published by this call and preserves its bytes and owned links', async () => {
    const f = fixture(false, true);
    const deliver = (artifactId: string) =>
      f.host.call('artifacts.deliver', { artifactId, title: '简报' });
    await expect(deliver(newEntityId())).rejects.toThrow('app_host_delivery_invalid');
    const markdown =
      '# 简报\n\n![配图](/api/v1/agent-attachments/download?attachmentId=' + newEntityId() + ')';
    const artifact = (await f.host.call('artifacts.write', {
      name: 'brief.md',
      mime: 'text/markdown',
      body: Buffer.from(markdown).toString('base64')
    })) as { id: string };
    expect(await deliver(artifact.id)).toEqual({ delivered: true });
    expect(f.deliver).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        artifactId: artifact.id,
        text:
          markdown +
          `\n\n[下载简报](/api/v1/agent-attachments/download?attachmentId=${artifact.id})`,
        partial: false
      })
    );
    await expect(deliver(artifact.id)).rejects.toThrow('app_host_delivery_invalid');
  });
  it.each([
    ['audio/mpeg', 'brief.mp3', 'ID3audio'],
    ['image/png', 'cover.png', 'image'],
    ['application/pdf', 'brief.pdf', '%PDF-1.7'],
    ['text/plain', 'observations.txt', 'notes']
  ])('delivers the exact published name, type and size for %s', async (mime, name, content) => {
    const f = fixture(false, true);
    const body = Buffer.from(content);
    const artifact = (await f.host.call('artifacts.write', {
      name,
      mime,
      body: body.toString('base64')
    })) as { id: string };
    await f.host.call('artifacts.deliver', { artifactId: artifact.id, title: '观测记录' });
    expect(f.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ fileName: name, mediaType: mime, sizeBytes: body.length })
    );
  });

  it('accepts only a poster image published in the video invocation', async () => {
    const f = fixture(false, true);
    const write = async (name: string, mime: string, data: string) =>
      (await f.host.call('artifacts.write', {
        name,
        mime,
        body: Buffer.from(data).toString('base64')
      })) as { id: string };
    const video = await write('brief.mp4', 'video/mp4', '0000ftypmp42');
    const deliver = (posterId: string) =>
      f.host.call('artifacts.deliver', { artifactId: video.id, title: '观测记录', posterId });
    await expect(deliver(newEntityId())).rejects.toThrow('app_host_delivery_invalid');
    await expect(deliver(video.id)).rejects.toThrow('app_host_delivery_invalid');
    const image = await write('cover.webp', 'image/webp', 'RIFFimage');
    await deliver(image.id);
    expect(f.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ artifactId: video.id, posterId: image.id })
    );
  });

  it('composes ordered mixed media from the current publication set and refuses foreign or repeated IDs', async () => {
    const f = fixture(false, true);
    const write = async (name: string, mime: string, content: string) =>
      (await f.host.call('artifacts.write', {
        name,
        mime,
        body: Buffer.from(content).toString('base64')
      })) as { id: string };
    const brief = await write('brief.md', 'text/markdown', '# 今日简报');
    const audio = await write('audio.mp3', 'audio/mpeg', 'ID3audio');
    const pdf = await write('data.pdf', 'application/pdf', '%PDF-1.7');
    const deliver = (...ids: string[]) =>
      f.host.call('artifacts.deliver', {
        title: '今日简报',
        artifactId: brief.id,
        attachments: ids.map((artifactId) => ({ artifactId }))
      });
    for (const ids of [[audio.id, newEntityId()], [brief.id], [audio.id, audio.id]]) {
      await expect(deliver(...ids)).rejects.toThrow('app_host_delivery_invalid');
    }
    await deliver(audio.id, pdf.id);
    expect(f.deliver).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        attachments: [
          { artifactId: audio.id, mediaType: 'audio/mpeg', fileName: 'audio.mp3', sizeBytes: 8 },
          { artifactId: pdf.id, mediaType: 'application/pdf', fileName: 'data.pdf', sizeBytes: 8 }
        ]
      })
    );
  });
  it('records a bounded document only with registered sources and the pictures this delivery attaches', async () => {
    const f = fixture(false, true);
    const write = async (name: string, mime: string, content: string) =>
      (await f.host.call('artifacts.write', {
        name,
        mime,
        body: Buffer.from(content).toString('base64')
      })) as { id: string };
    const brief = await write('brief.md', 'text/markdown', '# 今日简报');
    const cover = await write('cover.webp', 'image/webp', 'RIFFimage');
    const story = {
      headline: '头条',
      body: '正文',
      sources: ['S1'],
      image: { artifactId: cover.id }
    };
    const source = {
      id: 'S1',
      publisher: '量子位',
      title: '原文标题',
      url: 'https://example.org/a',
      publishedAt: '2026-11-26T08:00:00+08:00'
    };
    const document = {
      kind: 'brief',
      layout: 'paper',
      title: '今日简报',
      date: '2026-11-26',
      items: [story],
      sources: [source]
    };
    const deliver = (value: object) =>
      f.host.call('artifacts.deliver', { title: '今日简报', artifactId: brief.id, ...value });
    const attached = { attachments: [{ artifactId: cover.id }] };
    for (const refused of [
      { document },
      { ...attached, document: { ...document, items: [{ ...story, sources: ['S9'] }] } },
      { ...attached, document: { ...document, sources: [{ ...source, id: 'S2' }] } },
      {
        ...attached,
        document: {
          ...document,
          sources: [{ ...source, url: 'https://user:secret@example.org/a' }]
        }
      },
      { ...attached, document: { ...document, items: [{ ...story, headline: ' ' }] } },
      { ...attached, document: { ...document, url: 'https://example.org/extra' } }
    ])
      await expect(deliver(refused)).rejects.toThrow('app_host_delivery_invalid');
    await deliver({ ...attached, document });
    expect(f.deliver).toHaveBeenCalledTimes(1);
    expect(f.deliver.mock.calls[0]![0]).toMatchObject({
      attachments: [{ artifactId: cover.id, mediaType: 'image/webp' }],
      document: { ...document, items: [{ ...story, sources: ['S1'] }] }
    });
  });
  it('reports bounded progress only under the original authority and measures failures', async () => {
    const denied = fixture();
    await expect(
      denied.host.call('progress.report', { stage: 'fetch', message: '读取来源' })
    ).rejects.toThrow('app_host_capability_unavailable');
    expect(denied.progress).not.toHaveBeenCalled();
    const f = fixture(true);
    await f.host.call('progress.report', { stage: 'fetch', message: '读取来源' });
    expect(f.progress).toHaveBeenCalledExactlyOnceWith({ stage: 'fetch', message: '读取来源' });
    await expect(
      f.host.call('progress.report', { stage: 'fetch', message: 'x'.repeat(241) })
    ).rejects.toThrow();
    f.assertCurrent.mockRejectedValueOnce(Error('revoked'));
    await expect(
      f.host.call('progress.report', { stage: 'deliver', message: '已完成' })
    ).rejects.toThrow('revoked');
    expect(f.progress).toHaveBeenCalledTimes(1);
    expect(f.operation).toHaveBeenLastCalledWith('progress.report', 'end', expect.any(Number));
  });
  it('preserves upstream tool history and gives each auxiliary inference a distinct audit identity', () => {
    const input = {
      max_tokens: 2000,
      messages: [
        { role: 'system', content: 'Use sources' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'c1',
              function: { name: 'web_fetch', arguments: '{"url":"https://example.org"}' }
            }
          ]
        },
        { role: 'tool', tool_call_id: 'c1', content: 'evidence' }
      ],
      tool_choice: 'none'
    };
    const a = pluginModelRequest(input),
      b = pluginModelRequest(input);
    expect(a.auditRequestId).not.toBe(b.auditRequestId);
    expect(a.invocation).toBeUndefined();
    expect(a.transcript[1]).toMatchObject({ role: 'tool', toolCallId: 'c1', content: 'evidence' });
    expect(a.tools).toEqual([]);
    expect(a.instructions).toEqual(['Use sources']);
  });
  it('rejects caller-selected providers and rechecks revocation before effects', async () => {
    const f = fixture();
    await expect(
      f.host.call('model.chat', {
        messages: [{ role: 'user', content: 'test' }],
        max_tokens: 10,
        model: 'stolen'
      })
    ).rejects.toThrow();
    expect(f.model).not.toHaveBeenCalled();
    f.assertCurrent.mockRejectedValueOnce(Error('revoked'));
    await expect(
      f.host.call('artifacts.write', { name: 'a.md', mime: 'text/markdown', body: 'YQ==' })
    ).rejects.toThrow('revoked');
    expect(f.publish).not.toHaveBeenCalled();
  });
  it('enforces exact host scope and retains the transport revalidation callback', async () => {
    const f = fixture();
    for (const url of [
      'http://example.org/a',
      'https://evil.example.org/a',
      'https://example.org:444/a',
      'https://user:password@example.org/a'
    ])
      await expect(f.host.call('network.request', { url, limit: 20 })).rejects.toThrow();
    expect(f.request).not.toHaveBeenCalled();
    const result = await f.host.call('network.request', {
      url: 'https://example.org/a',
      limit: 20
    });
    expect(result).toMatchObject({ status: 200, body: Buffer.from('page').toString('base64') });
    const passed = f.request.mock.calls[0] as unknown as [
      { authorizeUrl(url: string): void; policy(): Promise<unknown>; manualRedirects: boolean }
    ];
    expect(passed[0].manualRedirects).toBe(true);
    expect(() => passed[0].authorizeUrl('https://evil.org')).toThrow();
    f.assertCurrent.mockRejectedValueOnce(Error('revoked'));
    await expect(passed[0].policy()).rejects.toThrow('revoked');
  });
  it('publishes only bounded canonical base64 in the original commit guard', async () => {
    const f = fixture();
    await expect(
      f.host.call('artifacts.write', { name: '../a', mime: 'text/markdown', body: 'YQ==' })
    ).rejects.toThrow();
    await expect(
      f.host.call('artifacts.write', { name: 'a', mime: 'text/markdown', body: 'YQ' })
    ).rejects.toThrow();
    const result = await f.host.call('artifacts.write', {
      name: 'brief.md',
      mime: 'text/markdown',
      body: 'YQ=='
    });
    expect(result).toMatchObject({ mime: 'text/markdown' });
    expect(f.publish).toHaveBeenCalledExactlyOnceWith({
      name: 'brief.md',
      mime: 'text/markdown',
      data: Buffer.from('a')
    });
    expect(f.guard).toHaveBeenCalled();
    await expect(f.host.call('video.generate', {})).rejects.toThrow(
      'app_host_capability_unavailable'
    );
  });
});
