import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PluginDeliveryMessage } from './PluginDeliveryMessage';
afterEach(cleanup);
it('keeps host video controls and download visible and reports playback failures', () => {
  const view = render(
    <PluginDeliveryMessage
      title="简报视频"
      text="[下载视频](/download)"
      media={{ artifactId: '01900000-0000-7000-8000-000000000001', mediaType: 'video/mp4' }}
    />
  );
  const video = view.container.querySelector('video')!;
  expect(video.controls).toBe(true);
  expect(video.getAttribute('src')).toContain('attachmentId=01900000-0000-7000-8000-000000000001');
  expect(screen.getByRole('link', { name: '下载视频' })).toBeTruthy();
  fireEvent.error(video);
  expect(screen.getByRole('alert').textContent).toContain('下载链接');
});
it('does not turn model-authored HTML into a playable host result', () => {
  const view = render(
    <PluginDeliveryMessage
      title="文本"
      text={'<video src="https://example.org/video.mp4"></video>'}
    />
  );
  expect(view.container.querySelector('video')).toBeNull();
});

it('renders the editable brief format with a photo, inline citation and attributed original', async () => {
  const source = 'https://example.org/observations';
  const body = `正文 [S1](${source})。\n\n![观测照片](/api/v1/agent-attachments/download?attachmentId=01900000-0000-7000-8000-000000000001)\n\n## 原文\n\n- S1 · 2026-11-15 · 天文台 · [观测记录](${source})`;
  const { container } = render(<PluginDeliveryMessage title="观测周报" text={body} />);
  expect(screen.getByRole('link', { name: 'S1' }).getAttribute('href')).toBe(source);
  const card = screen.getByRole('link', { name: /观测记录.*S1.*天文台.*example.org/ });
  expect(card.getAttribute('href')).toBe(source);
  expect(container.querySelectorAll('a.sess-source-link')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: /查看原图.*观测照片/ }));
  expect(await screen.findByRole('dialog')).toBeTruthy();
});

it('shows a standalone article link without fetching a remote cover or turning a video URL into a player', () => {
  const { container } = render(
    <PluginDeliveryMessage title="推荐阅读" text="[视频原文](https://example.org/video.mp4)" />
  );
  expect(screen.getByRole('link', { name: /视频原文.*example.org/ }).getAttribute('href')).toBe(
    'https://example.org/video.mp4'
  );
  expect(container.querySelector('img, video, audio, iframe')).toBeNull();
});

it('downloads only the authorized Markdown brief and keeps evidence and article links viewable', () => {
  const briefId = '01900000-0000-7000-8000-000000000001';
  const evidenceId = '01900000-0000-7000-8000-000000000002';
  const base = '/api/v1/agent-attachments/download?attachmentId=';
  const external = 'https://example.org' + base + briefId;
  render(
    <PluginDeliveryMessage
      title="工程周报"
      text={`文章 [原文](${external})。\n\n[下载简报](${base + briefId}) · [来源证据](${base + evidenceId})`}
      media={{
        artifactId: briefId,
        evidenceId,
        mediaType: 'text/markdown',
        fileName: '工程周报.md'
      }}
    />
  );
  const brief = screen.getByRole('link', { name: '下载简报' });
  expect(brief.getAttribute('href')).toBe(base + briefId);
  expect(brief.getAttribute('download')).toBe('工程周报.md');
  expect(brief.hasAttribute('target')).toBe(false);
  for (const [name, href] of [
    ['来源证据', base + evidenceId],
    ['原文', external]
  ] as const) {
    const view = screen.getByRole('link', { name });
    expect(view.getAttribute('href')).toBe(href);
    expect(view.getAttribute('target')).toBe('_blank');
    expect(view.hasAttribute('download')).toBe(false);
  }
});

it('uses host audio metadata for playback, download and evidence without duplicating the generated footer', () => {
  const id = '01900000-0000-7000-8000-000000000001';
  const { container } = render(
    <PluginDeliveryMessage
      title="音频简报"
      text={`[下载附件](/api/v1/agent-attachments/download?attachmentId=${id}) · [来源证据](/api/v1/agent-attachments/download?attachmentId=01900000-0000-7000-8000-000000000002)`}
      media={{
        artifactId: id,
        mediaType: 'audio/mpeg',
        fileName: '周报.mp3',
        sizeBytes: 2048,
        evidenceId: '01900000-0000-7000-8000-000000000002'
      }}
    />
  );
  const audio = container.querySelector('audio')!;
  expect(audio.controls).toBe(true);
  expect(audio.autoplay).toBe(false);
  expect(audio.getAttribute('src')).toContain(id);
  expect(screen.getByRole('link', { name: '下载周报.mp3' }).getAttribute('download')).toBe(
    '周报.mp3'
  );
  expect(screen.getByRole('link', { name: '来源证据' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '下载附件' })).toBeNull();
});
