import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionAttachment } from './SessionAttachment';
const api = vi.hoisted(() => ({ read: vi.fn(), blob: vi.fn(), download: vi.fn() }));
vi.mock('../../shared/api/agentAttachments', () => ({
  getAgentAttachment: api.read,
  readAgentAttachmentBlob: api.blob,
  downloadAgentAttachment: api.download
}));
vi.mock('../../shared/agent/OfficePreview', () => ({
  useOfficePreview: () => ({ officeWorkspaceAvailable: false, openOfficePreview: vi.fn() }),
  OfficePreviewSurface: ({
    attachmentId,
    name,
    onClose
  }: {
    attachmentId: string;
    name: string;
    onClose: () => void;
  }) => (
    <div data-testid="office-preview">
      {attachmentId} / {name}
      <button onClick={onClose}>关闭文档预览</button>
    </div>
  )
}));
const createObjectURL = vi.fn();
beforeEach(() => {
  createObjectURL.mockReturnValue('blob:attachment');
  api.download.mockResolvedValue(undefined);
  Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
describe('Session attachment preview', () => {
  it('opens the existing Office surface with the server-returned attachment identity', async () => {
    api.read.mockResolvedValue({
      id: 'attachment-1',
      name: 'source.pdf',
      mediaType: 'application/pdf',
      sizeBytes: 100,
      status: 'ready'
    });
    render(<SessionAttachment attachmentId="attachment-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'source.pdf' }));
    expect(screen.getByTestId('office-preview').textContent).toContain('attachment-1 / source.pdf');
    fireEvent.click(screen.getByRole('button', { name: '关闭文档预览' }));
    expect(screen.queryByTestId('office-preview')).toBeNull();
  });
  it('shows an image attachment as a thumbnail and previews it in the page', async () => {
    api.read.mockResolvedValue({
      id: 'image-1',
      name: 'screen.png',
      mediaType: 'image/png',
      sizeBytes: 2048,
      status: 'ready'
    });
    api.blob.mockResolvedValue(new Blob(['png']));
    render(<SessionAttachment attachmentId="image-1" />);
    const chip = await screen.findByRole('button', { name: 'screen.png' });
    await waitFor(() =>
      expect(chip.querySelector('img')?.getAttribute('src')).toBe('blob:attachment')
    );
    fireEvent.click(chip);
    expect((await screen.findByRole('img', { name: 'screen.png' })).getAttribute('src')).toBe(
      'blob:attachment'
    );
    expect(screen.getByRole('button', { name: '下载附件' })).toBeTruthy();
    expect(api.download).not.toHaveBeenCalled();
  });
  it('renders an HTML attachment only inside the isolated frame', async () => {
    api.read.mockResolvedValue({
      id: 'page-1',
      name: 'page.html',
      mediaType: 'text/html',
      sizeBytes: 64,
      status: 'ready'
    });
    api.blob.mockResolvedValue(new Blob(['<h1>Uploaded</h1><script>window.x=1</script>']));
    render(<SessionAttachment attachmentId="page-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'page.html' }));
    const frame = await screen.findByTitle('网页预览：page.html');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('srcdoc')).toContain('<h1>Uploaded</h1>');
    expect(frame.getAttribute('srcdoc')).toContain("connect-src 'none'");
  });
  it('does not read oversized attachments for preview and leaves download available', async () => {
    api.read.mockResolvedValue({
      id: 'big-1',
      name: 'huge.png',
      mediaType: 'image/png',
      sizeBytes: 50 * 1024 * 1024,
      status: 'ready'
    });
    render(<SessionAttachment attachmentId="big-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'huge.png' }));
    expect(await screen.findByText('文件较大，请下载后查看。')).toBeTruthy();
    expect(api.blob).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '下载附件' }));
    expect(api.download).toHaveBeenCalledWith('big-1', 'huge.png');
  });
  it('does not invent a filename or expose a preview after an unauthorized read', async () => {
    api.read.mockRejectedValue(new Error('403'));
    render(<SessionAttachment attachmentId="private-attachment" />);
    expect(
      (await screen.findByRole('button', { name: '附件不可读取' })).hasAttribute('disabled')
    ).toBe(true);
    expect(screen.queryByTestId('office-preview')).toBeNull();
  });
});
