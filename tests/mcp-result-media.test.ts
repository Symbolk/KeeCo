import { expect, it } from 'vitest';
import type { RunRecord } from '@keeco/agent-runtime';
import type { DocumentAttachments } from '@keeco/document';
import { modelMcpResult } from '../packages/execution-plane/src/harness/mcp-result.js';
import { ownedToolMediaBlocks } from '../packages/execution-plane/src/harness/tool-media.js';
import { documentModelOutputWriter } from '../packages/execution-plane/src/model-media.js';

it('renders MCP image bytes as an owned image, never base64 text', async () => {
  const bytes = Buffer.from('fixture-image').toString('base64');
  const published: unknown[] = [];
  const value = {
    state: 'succeeded',
    result: {
      content: [
        { type: 'image', mimeType: 'image/png', data: bytes },
        {
          type: 'text',
          text: `page\n--- JSON ---\n${JSON.stringify({ screenshotDataUrl: `data:image/png;base64,${bytes}` })}`
        }
      ],
      structuredContent: { screenshotDataUrl: `data:image/png;base64,${bytes}` }
    }
  };
  const run = {
    input: { principal: { tenantId: 'tenant', subject: { kind: 'user', id: 'owner' } } }
  } as RunRecord;
  const attachments: DocumentAttachments = {
    publish: async (principal, attachment) => {
      published.push({ principal, attachment });
      return attachment;
    },
    read: async () => {
      throw new Error('unused');
    }
  };
  const output = await modelMcpResult(value, run, documentModelOutputWriter(attachments));
  expect(published).toHaveLength(1);
  expect(JSON.stringify(output)).not.toContain(bytes);
  expect(ownedToolMediaBlocks(output)).toEqual([
    expect.objectContaining({
      type: 'image',
      attachment: expect.objectContaining({ mimeType: 'image/png', byteSize: 13 })
    })
  ]);
  expect(JSON.stringify(await modelMcpResult(value, run))).not.toContain(bytes);
});
