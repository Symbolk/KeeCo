import { z } from 'zod';

const libraryDocument = /^(?:notes|uploads)\/[^/\\.][^/\\]*$/u;
const query = z.string().trim().min(1).max(512);
export const libraryReadSchema = z.discriminatedUnion('view', [
  z.strictObject({ view: z.literal('graph') }),
  z.strictObject({ view: z.literal('entities'), query }),
  z.strictObject({ view: z.literal('neighbors'), entity: z.string().min(1).max(4096) }),
  z.strictObject({ view: z.literal('memories'), query }),
  z.strictObject({ view: z.literal('documents') }),
  z.strictObject({
    view: z.literal('passages'),
    query,
    source: z.string().max(4096).regex(libraryDocument).optional()
  })
]);
export type LibraryRead = z.infer<typeof libraryReadSchema>;

const counts = z.record(z.string(), z.number().int().nonnegative());
const graph = z.object({
  nodes: z.number().int().nonnegative(),
  edges: z.number().int().nonnegative(),
  node_types: counts,
  relations: counts
});
const entities = z.object({
  entities: z.array(z.object({ id: z.string(), label: z.string(), type: z.string() }))
});
const neighbors = z.object({
  entity: z.string(),
  truncated: z.boolean(),
  edges: z.array(
    z.object({
      source: z.string(),
      target: z.string(),
      relation: z.string()
    })
  )
});
const memories = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      content: z.string(),
      kind: z.string(),
      person: z.string()
    })
  )
});
const passages = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      source: z.string().nullable()
    })
  )
});

// Strip all unprojected fields, including upstream session IDs, graph evidence
// paths and retrieval internals, before returning content to the browser.
export function projectLibraryContent(view: LibraryRead['view'], result: unknown) {
  switch (view) {
    case 'graph':
      return { view, ...graph.parse(result) };
    case 'entities':
      return { view, ...entities.parse(result) };
    case 'neighbors':
      return { view, ...neighbors.parse(result) };
    case 'memories':
      return { view, ...memories.parse(result) };
    case 'documents': {
      const { items } = z
        .object({
          items: z.array(z.object({ path: z.string(), kind: z.string(), size: z.number().int() }))
        })
        .parse(result);
      return {
        view,
        items: items
          .filter((item) => item.kind === 'docs' && libraryDocument.test(item.path))
          .map(({ path, size }) => ({ path, size }))
      };
    }
    case 'passages':
      return { view, ...passages.parse(result) };
  }
}
export type LibraryContent = ReturnType<typeof projectLibraryContent>;
