import { z } from 'zod';

/** Immutable display facts from the plugin host's current publication, never a plugin-supplied URL. */
export interface PluginDeliveryAttachment {
  artifactId: string;
  mediaType: string;
  fileName: string;
  sizeBytes: number;
  posterId?: string;
}

/** Document families the host lays out itself. Another family keeps the Markdown copy as the display. */
export const pluginDeliveryDocumentKinds = ['brief'] as const;
export type PluginDeliveryDocumentKind = (typeof pluginDeliveryDocumentKinds)[number];

/** Layouts the host draws for a document. A document's `layout` is its suggestion; a person's own choice wins. */
export const pluginDeliveryLayouts = ['paper', 'cards'] as const;
export type PluginDeliveryLayout = (typeof pluginDeliveryLayouts)[number];

const line = (max: number) => z.string().trim().max(max);
const key = (max: number) => line(max).min(1);

/** A public article address: http(s), no embedded credentials. */
const articleUrl = line(2048).refine((value) => {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password &&
      url.hostname !== ''
    );
  } catch {
    return false;
  }
}, '来源地址须为不含账号信息的公开 http(s) 地址');

/** One cited original. `id` is what items cite, such as `S1`. */
export const pluginDeliverySourceSchema = z.strictObject({
  id: key(40),
  publisher: line(120).optional(),
  title: line(500).optional(),
  url: articleUrl,
  publishedAt: line(40).optional()
});

export const pluginDeliveryItemSchema = z.strictObject({
  headline: key(500),
  /** Plain text; a blank line starts a new paragraph. */
  body: key(20000),
  deck: line(600).optional(),
  /** Keys into the document's sources. */
  sources: z.array(key(40)).max(30).default([]),
  /** A picture published in the same delivery. */
  image: z
    .strictObject({
      artifactId: z.uuidv7(),
      caption: line(300).optional(),
      credit: line(200).optional()
    })
    .optional(),
  tag: line(40).optional()
});

/** The structured copy of a delivered document. The Markdown artifact stays the downloadable original. */
export const pluginDeliveryDocumentSchema = z
  .strictObject({
    kind: key(40),
    layout: key(40).optional(),
    title: key(300),
    deck: line(600).optional(),
    date: line(40).optional(),
    items: z.array(pluginDeliveryItemSchema).min(1).max(40),
    sources: z.array(pluginDeliverySourceSchema).max(60).default([])
  })
  .superRefine((document, context) => {
    const known = new Set(document.sources.map((source) => source.id));
    if (known.size !== document.sources.length)
      context.addIssue({ code: 'custom', path: ['sources'], message: '来源编号不能重复' });
    document.items.forEach((item, index) => {
      if (item.sources.some((id) => !known.has(id)))
        context.addIssue({
          code: 'custom',
          path: ['items', index, 'sources'],
          message: '条目引用了未登记的来源'
        });
    });
    if (JSON.stringify(document).length > 200000)
      context.addIssue({ code: 'custom', message: '交付文档过大' });
  });

export type PluginDeliverySource = z.infer<typeof pluginDeliverySourceSchema>;
export type PluginDeliveryItem = z.infer<typeof pluginDeliveryItemSchema>;
export type PluginDeliveryDocument = z.infer<typeof pluginDeliveryDocumentSchema>;
