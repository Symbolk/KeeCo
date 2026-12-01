import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { HtmlArtifactFrame } from './HtmlArtifactPreview';

afterEach(cleanup);
it('sends file bytes only to its own opaque renderer and rejects unrelated messages', () => {
  const failure = vi.fn();
  const post = vi.fn();
  function MountingPreview() {
    useLayoutEffect(() => {
      const frame = screen.getByTitle('网页预览：page.html') as HTMLIFrameElement;
      vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(post);
      window.dispatchEvent(
        new MessageEvent('message', { source: window, data: { type: 'keeco-html-ready' } })
      );
      expect(post).not.toHaveBeenCalled();
      window.dispatchEvent(
        new MessageEvent('message', {
          source: frame.contentWindow,
          data: { type: 'keeco-html-ready' }
        })
      );
    }, []);
    return (
      <HtmlArtifactFrame name="page.html" source="<h1>Owned source</h1>" onFailure={failure} />
    );
  }
  render(<MountingPreview />);
  const frame = screen.getByTitle('网页预览：page.html') as HTMLIFrameElement;
  expect(post).toHaveBeenCalledWith(
    { type: 'keeco-html-source', html: expect.stringContaining('<h1>Owned source</h1>') },
    '*'
  );
  expect(post.mock.calls[0]?.[0].html).toContain("connect-src 'none'");
  fireEvent(
    window,
    new MessageEvent('message', {
      source: window,
      data: { type: 'keeco-html-error', message: 'forged' }
    })
  );
  expect(failure).not.toHaveBeenCalled();
  fireEvent(
    window,
    new MessageEvent('message', {
      source: frame.contentWindow,
      data: { type: 'keeco-html-error', message: 'actual' }
    })
  );
  expect(failure).toHaveBeenCalledOnce();
});
