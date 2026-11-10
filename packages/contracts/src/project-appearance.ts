import { z } from 'zod';

export const projectIconNames = [
  'folder',
  'briefcase',
  'book',
  'graduation-cap',
  'code',
  'terminal',
  'pencil',
  'palette',
  'music',
  'camera',
  'globe',
  'plane',
  'chart',
  'flask',
  'brain',
  'heart',
  'star',
  'rocket',
  'coffee',
  'leaf',
  'wrench',
  'gift',
  'lightbulb',
  'target'
] as const;
export const projectEmojiValues = [
  '📁',
  '💼',
  '📚',
  '🎓',
  '💻',
  '🎨',
  '🎵',
  '📷',
  '🌍',
  '✈️',
  '📊',
  '🧪',
  '🧠',
  '❤️',
  '⭐',
  '🚀',
  '☕',
  '🌱',
  '🔧',
  '🎁',
  '💡',
  '🎯',
  '🏠',
  '🐾'
] as const;
export const projectColors = [
  'default',
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink'
] as const;
const color = z.enum(projectColors);
/** Presentation metadata only; values cannot contain markup, URLs or arbitrary CSS. */
export const projectAppearanceSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('icon'),
    value: z.enum(projectIconNames),
    color,
    filled: z.literal(true).optional()
  }),
  z.strictObject({ kind: z.literal('emoji'), value: z.enum(projectEmojiValues), color })
]);
export type ProjectAppearance = z.infer<typeof projectAppearanceSchema>;
export const defaultProjectAppearance: ProjectAppearance = {
  kind: 'icon',
  value: 'folder',
  color: 'default'
};
