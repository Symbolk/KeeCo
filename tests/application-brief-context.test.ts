import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { SessionItemView } from '@keeco/contracts';
import { createApplicationBriefContext } from '../apps/api/src/application-brief-context.js';

it('pins a conversation brief, limits reads to its evidence images, and rechecks restoration', async () => {
  const briefId = newEntityId(),
    evidenceId = newEntityId(),
    imageId = newEntityId();
  let items = [
    {
      payload: {
        lastEventType: 'application.delivery',
        applicationDelivery: {
          name: '知识订阅',
          artifactId: briefId,
          evidenceId,
          partial: false
        }
      }
    }
  ] as SessionItemView[];
  const read = vi.fn(async (id: string) => ({
    mediaType:
      id === briefId ? 'text/markdown' : id === evidenceId ? 'application/json' : 'image/jpeg',
    content: Buffer.from(
      id === evidenceId
        ? JSON.stringify({
            report: { title: '新闻', items: [{ text: '来源内容', sources: ['S1'] }] },
            articles: [{ images: [{ artifact_id: imageId }] }]
          })
        : 'bytes'
    )
  }));
  const context = createApplicationBriefContext({ items: async () => items, read });
  await expect(context.read(imageId)).rejects.toThrow('app_host_artifact_scope_denied');
  expect(await context.context()).toMatchObject({ briefId, evidenceId, imageIds: [imageId] });
  await expect(context.read(newEntityId())).rejects.toThrow('app_host_artifact_scope_denied');
  expect(await context.read(imageId)).toMatchObject({ id: imageId, mime: 'image/jpeg' });
  items = [];
  await expect(context.read(imageId)).rejects.toThrow('app_host_brief_context_missing');
});

it('does not treat a model-written attachment id or a partial result as a delivered brief', async () => {
  const context = createApplicationBriefContext({
    items: async () =>
      [
        {
          payload: {
            lastEventType: 'agent.message',
            applicationDelivery: {
              name: '知识订阅',
              artifactId: newEntityId(),
              evidenceId: newEntityId(),
              partial: false
            }
          }
        }
      ] as SessionItemView[],
    read: async () => {
      throw Error('must not read');
    }
  });
  await expect(context.context()).rejects.toThrow('app_host_brief_context_missing');
});
