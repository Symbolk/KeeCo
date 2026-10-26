import { DECK_THEMES, SLIDE_LAYOUTS } from '@keeco/office-kernel';

/** Model-facing projection of kernel/compose.ts DeckPlan and SlideSpec.
 * Document/template ownership and resource-dependent checks stay in composeDeck. */
export const DECK_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    audience: { type: 'string' },
    theme: { type: 'string', enum: Object.keys(DECK_THEMES) },
    replaceExisting: { type: 'boolean' },
    designMode: { type: 'string', enum: ['preserveTemplate', 'newTheme'] },
    slides: {
      type: 'array',
      minItems: 1,
      maxItems: 30,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          clientRef: { type: 'string' },
          bullets: { type: 'array', items: { type: 'string' } },
          notes: { type: 'string' },
          layout: { type: 'string', enum: [...SLIDE_LAYOUTS] },
          templateSlideId: { type: 'string', minLength: 1 },
          titleElementId: { type: 'string', minLength: 1 },
          bodyElementId: { type: 'string', minLength: 1 }
        },
        required: ['title', 'clientRef'],
        additionalProperties: false
      }
    }
  },
  required: ['title', 'slides'],
  additionalProperties: false
};

/** Projection of docx-format.ts parseWordComposePlan; format-specific content,
 * aggregate size and page-layout validation remain in the document owner. */
export const WORD_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', const: 'docx' },
    title: { type: 'string', minLength: 1, maxLength: 1024 },
    replaceExisting: { type: 'boolean' },
    pageLayout: { type: 'object' },
    blocks: {
      type: 'array',
      minItems: 1,
      maxItems: 500,
      items: {
        anyOf: [
          {
            type: 'object',
            properties: {
              type: { type: 'string', const: 'paragraph' },
              text: { type: 'string' },
              style: { type: 'string', maxLength: 120 },
              align: { type: 'string', enum: ['left', 'center', 'right', 'justify'] },
              bold: { type: 'boolean' },
              fontSizePt: { type: 'number', minimum: 1, maximum: 400, multipleOf: 0.5 }
            },
            required: ['type'],
            additionalProperties: false
          },
          {
            type: 'object',
            properties: {
              type: { type: 'string', const: 'table' },
              rows: {
                type: 'array',
                minItems: 1,
                maxItems: 100,
                items: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string' } }
              }
            },
            required: ['type', 'rows'],
            additionalProperties: false
          }
        ]
      }
    }
  },
  required: ['kind', 'title', 'blocks'],
  additionalProperties: false
};
