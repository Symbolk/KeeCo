import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ApplicationDeliveryMessage } from './ApplicationDeliveryMessage';
afterEach(cleanup);
it('keeps host video controls and download visible and reports playback failures', () => {
  const view = render(
    <ApplicationDeliveryMessage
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
    <ApplicationDeliveryMessage
      title="文本"
      text={'<video src="https://example.org/video.mp4"></video>'}
    />
  );
  expect(view.container.querySelector('video')).toBeNull();
});
