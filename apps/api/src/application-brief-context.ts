import { z } from 'zod';
import type { SessionItemView } from '@keeco/contracts';

const evidenceSchema = z.object({
  report: z.object({
    title: z.string().min(1).max(300),
    items: z
      .array(
        z.object({
          title: z.string().max(500).optional(),
          text: z.string().min(1).max(20000),
          sources: z.array(z.string().max(100)).max(30)
        })
      )
      .min(1)
      .max(20)
  }),
  articles: z
    .array(
      z.object({
        images: z.array(z.object({ artifact_id: z.uuidv7().optional() })).max(30)
      })
    )
    .max(30)
});

/** A per-dispatch read set, rooted in a host delivery in the original conversation. */
export function createApplicationBriefContext(ports: {
  items(): Promise<SessionItemView[]>;
  read(id: string): Promise<{ mediaType: string; content: Buffer }>;
}) {
  let allowed = new Set<string>();
  let selected: { briefId: string; evidenceId: string } | undefined;
  const locate = async () => {
    const items = await ports.items();
    const schema = z.object({
      lastEventType: z.literal('application.delivery'),
      applicationDelivery: z.object({
        partial: z.literal(false),
        name: z.literal('知识订阅'),
        mediaType: z.undefined().optional(),
        artifactId: z.uuidv7(),
        evidenceId: z.uuidv7()
      })
    });
    const candidate = items.findLast((item) => schema.safeParse(item.payload).success);
    if (!candidate) throw new Error('app_host_brief_context_missing');
    const p = schema.parse(candidate.payload);
    return {
      briefId: z.uuidv7().parse(p.applicationDelivery.artifactId),
      evidenceId: z.uuidv7().parse(p.applicationDelivery.evidenceId)
    };
  };
  return {
    async context() {
      selected = await locate();
      const brief = await ports.read(selected.briefId);
      const evidence = await ports.read(selected.evidenceId);
      if (
        brief.mediaType !== 'text/markdown' ||
        evidence.mediaType !== 'application/json' ||
        evidence.content.length > 1000000
      )
        throw new Error('app_host_brief_context_invalid');
      const parsed = evidenceSchema.parse(JSON.parse(evidence.content.toString('utf8')));
      const imageIds = [
        ...new Set(
          parsed.articles.flatMap((a) =>
            a.images.flatMap((i) => (i.artifact_id ? [i.artifact_id] : []))
          )
        )
      ].slice(0, 20);
      if (!imageIds.length) throw new Error('app_host_brief_images_missing');
      allowed = new Set([selected.briefId, selected.evidenceId, ...imageIds]);
      return { ...selected, report: parsed.report, imageIds };
    },
    async read(id: string) {
      if (!selected || !allowed.has(id)) throw new Error('app_host_artifact_scope_denied');
      const current = await locate();
      if (current.briefId !== selected.briefId || current.evidenceId !== selected.evidenceId)
        throw new Error('app_host_brief_context_changed');
      const artifact = await ports.read(id);
      if (artifact.content.length > 4000000) throw new Error('app_host_artifact_size_limit');
      return { id, mime: artifact.mediaType, body: artifact.content.toString('base64') };
    }
  };
}
