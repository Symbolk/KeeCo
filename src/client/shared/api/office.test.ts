import { createHash, webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { invokeOffice } from './office';

const fetchMock = vi.fn();

describe.each(['native', 'portable'])(
  'Office plugin tool API with %s SHA-256',
  (implementation) => {
    beforeEach(() => {
      fetchMock.mockReset();
      vi.stubGlobal('fetch', fetchMock);
      vi.stubGlobal('crypto', implementation === 'native' ? webcrypto : {});
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('uses the generic installation and tool route without body authority', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ documentId: 'document-a', version: 1, digest: 'a'.repeat(64) }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          }
        )
      );

      await invokeOffice('inspect', { documentId: 'document-a' }, 'human-request-a');

      const [rawURL, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(rawURL).toContain(
        '/api/self/v1/plugins/deployment%3Akeeco.office.office/tools/inspect'
      );
      expect(JSON.parse(String(init.body))).toEqual({ input: { documentId: 'document-a' } });
      expect(new Headers(init.headers).get('Idempotency-Key')).toBe('human-request-a');
    });

    it('reads large preview bytes through the authenticated data route on the first attempt', async () => {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg"><desc>' +
        'x'.repeat(6 * 1024 * 1024) +
        '</desc></svg>';
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            documentId: 'document-a',
            version: 2,
            digest: 'a'.repeat(64),
            result: {
              preview: {
                attachmentId: 'preview-a',
                mediaType: 'image/svg+xml',
                sizeBytes: svg.length,
                digest: createHash('sha256').update(svg).digest('hex')
              }
            }
          }),
          { headers: { 'Content-Type': 'application/json' } }
        )
      );
      fetchMock.mockResolvedValueOnce(
        new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } })
      );
      const view = await invokeOffice('render', { documentId: 'document-a', slideId: 'slide-a' });
      expect(view.result?.svg).toBe(svg);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[1][0])).toContain(
        '/api/self/v1/agent-attachments/download?attachmentId=preview-a'
      );
    });

    it.each([
      { body: '%PDF-original', size: 14, digest: 'a'.repeat(64), error: '数据不完整' },
      { body: '%PDF-original', size: 13, digest: 'a'.repeat(64), error: '校验失败' }
    ])('rejects inconsistent preview data without retrying: $error', async (test) => {
      fetchMock.mockResolvedValueOnce(
        Response.json({
          result: {
            preview: {
              attachmentId: 'preview-a',
              mediaType: 'application/pdf',
              sizeBytes: test.size,
              digest: test.digest
            }
          }
        })
      );
      fetchMock.mockResolvedValueOnce(new Response(test.body));
      await expect(invokeOffice('render', { documentId: 'document-a' })).rejects.toThrow(
        test.error
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('hydrates the original PDF bytes without a base64 control payload', async () => {
      const pdf = new TextEncoder().encode('%PDF-original');
      fetchMock.mockResolvedValueOnce(
        Response.json({
          result: {
            preview: {
              attachmentId: 'preview-a',
              mediaType: 'application/pdf',
              sizeBytes: pdf.length,
              digest: createHash('sha256').update(pdf).digest('hex')
            }
          }
        })
      );
      fetchMock.mockResolvedValueOnce(new Response(pdf));
      const view = await invokeOffice('render', { documentId: 'document-a' });
      expect(Array.from(view.result?.pdfBytes ?? [])).toEqual(Array.from(pdf));
      expect(view.result).not.toHaveProperty('pdfBase64');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  }
);
