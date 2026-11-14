import {
  DECK_THEMES,
  OFFICE_CHART_KINDS,
  OFFICE_THEME_IDS,
  SLIDE_LAYOUTS
} from '@keeco/office-kernel';

/** Model-facing projection of kernel/compose.ts DeckPlan and SlideSpec.
 * Document/template ownership and resource-dependent checks stay in composeDeck. */
export const DECK_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    audience: { type: 'string' },
    theme: { type: 'string', enum: [...Object.keys(DECK_THEMES), ...OFFICE_THEME_IDS] },
    replaceExisting: { type: 'boolean' },
    reuseTemplateSlides: { type: 'boolean' },
    designMode: { type: 'string', enum: ['preserveTemplate', 'newTheme'] },
    slides: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          clientRef: { type: 'string' },
          bullets: { type: 'array', items: { type: 'string' } },
          blocks: {
            type: 'array',
            description:
              'Named text groups for a new-theme slide. case-study (input and output), columns and comparison take two; steps takes three consecutive stages, branch takes three (condition and two labeled outcomes), decision takes three (choice, evidence, next action). Architecture takes three layers, top to bottom. Pipeline takes input, processing, delivery. Cycle takes three repeating stages, clockwise. Use these when the relationship fits. Each is independently editable. Omit bullets.',
            items: {
              type: 'object',
              properties: {
                heading: { type: 'string', minLength: 1 },
                body: { type: 'string', minLength: 1 }
              },
              required: ['heading', 'body'],
              additionalProperties: false
            }
          },
          notes: { type: 'string' },
          layout: { type: 'string', enum: [...SLIDE_LAYOUTS] },
          templateSlideId: { type: 'string', minLength: 1 },
          titleElementId: { type: 'string', minLength: 1 },
          bodyElementId: { type: 'string', minLength: 1 },
          textBodies: {
            type: 'array',
            description:
              'For in-place template pages with multiple text frames. Map each inspected body elementId explicitly; do not combine with bullets/bodyElementId.',
            items: {
              type: 'object',
              properties: {
                elementId: { type: 'string', minLength: 1 },
                paragraphs: { type: 'array', items: { type: 'string' } }
              },
              required: ['elementId', 'paragraphs'],
              additionalProperties: false
            }
          },
          image: {
            type: 'object',
            properties: {
              assetId: { type: 'string', minLength: 1 },
              name: { type: 'string' }
            },
            required: ['assetId'],
            additionalProperties: false
          },
          chart: {
            type: 'object',
            properties: {
              chartType: { type: 'string', enum: [...OFFICE_CHART_KINDS] },
              title: { type: 'string' },
              categories: { type: 'array', minItems: 1, items: { type: 'string' } },
              series: {
                type: 'array',
                minItems: 1,
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    values: { type: 'array', minItems: 1, items: { type: 'number' } }
                  },
                  required: ['name', 'values'],
                  additionalProperties: false
                }
              }
            },
            required: ['chartType', 'categories', 'series'],
            additionalProperties: false
          },
          table: {
            type: 'object',
            properties: {
              rows: { type: 'integer', minimum: 1 },
              columns: { type: 'integer', minimum: 1 },
              cells: { type: 'array', items: { type: 'array', items: { type: 'string' } } }
            },
            required: ['rows', 'columns'],
            additionalProperties: false
          }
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
    title: { type: 'string', minLength: 1 },
    replaceExisting: { type: 'boolean' },
    pageLayout: { type: 'object' },
    blocks: {
      type: 'array',
      minItems: 1,
      items: {
        anyOf: [
          {
            type: 'object',
            properties: {
              type: { type: 'string', const: 'paragraph' },
              text: { type: 'string' },
              style: {
                type: 'string',
                maxLength: 120,
                description:
                  'Existing paragraph style ID. Built-in Word headings use Heading1, Heading2, Heading3 (no spaces); Title is the document title. Preserve the selected template style IDs.'
              },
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
                items: { type: 'array', minItems: 1, items: { type: 'string' } }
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
