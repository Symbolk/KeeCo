export type ComposerCollaborationMode = 'adaptive' | 'focused' | 'parallel';

export type ComposerTagKind = 'agent' | 'skill' | 'mode' | 'command';

export interface ComposerTag {
  kind: ComposerTagKind;
  token: string;
  label: string;
  id?: string;
  mode?: ComposerCollaborationMode;
}

export const COMPOSER_MODE_CATALOG = [
  { value: 'adaptive' as const, label: 'ReAct', token: '#ReAct' },
  { value: 'focused' as const, label: '顺序执行', token: '#顺序执行' },
  { value: 'parallel' as const, label: '依赖并行', token: '#依赖并行' }
];

export const COMPOSER_SKILL_CATALOG = [
  {
    id: 'summarize',
    name: '总结',
    token: '/总结',
    description: '提炼重点、结论和待办',
    prompt: '请总结以下内容，并列出关键结论和待办：'
  },
  {
    id: 'research',
    name: '调研',
    token: '/调研',
    description: '形成有来源的调研结论',
    prompt: '请围绕以下主题开展调研，并给出结论与依据：'
  },
  {
    id: 'draft',
    name: '写作',
    token: '/写作',
    description: '起草结构清晰的工作文稿',
    prompt: '请根据以下要求起草一份工作文稿：'
  },
  {
    id: 'plan',
    name: '规划',
    token: '/规划',
    description: '拆解目标、步骤和风险',
    prompt: '请将以下目标拆解为执行步骤、负责人建议和风险：'
  }
] as const;

export const COMPOSER_COMMAND_CATALOG = [
  {
    id: 'compact-context',
    token: '/压缩',
    aliases: ['/压缩', '/compact'],
    label: '压缩'
  }
] as const;

const modeByToken = new Map<string, (typeof COMPOSER_MODE_CATALOG)[number]>(
  COMPOSER_MODE_CATALOG.map((item) => [item.token, item])
);
// Historical drafts retain their original tokens while displaying the current names.
['#智能协作', '#专注接力', '#快速并行'].forEach((token, index) => {
  modeByToken.set(token, COMPOSER_MODE_CATALOG[index]);
});
const skillByToken = new Map<string, (typeof COMPOSER_SKILL_CATALOG)[number]>(
  COMPOSER_SKILL_CATALOG.map((item) => [item.token, item])
);

export function composerAgentToken(name: string): string {
  return `@${name.trim()}`;
}

export function composerSkillToken(name: string): string {
  return `/${name.trim()}`;
}

export function composerModeToken(mode: ComposerCollaborationMode): string {
  return COMPOSER_MODE_CATALOG.find((item) => item.value === mode)?.token ?? '#ReAct';
}

export function composerCommandToken(commandId: string): string {
  return (
    COMPOSER_COMMAND_CATALOG.find((item) => item.id === commandId)?.token ??
    composerSkillToken(commandId)
  );
}

export function insertComposerToken(
  value: string,
  caret: number,
  token: string,
  trigger?: { start: number; end: number }
): { value: string; caret: number } {
  const safeCaret = Math.max(0, Math.min(caret, value.length));
  if (trigger) {
    const next = `${value.slice(0, trigger.start)}${token} ${value.slice(trigger.end)}`;
    return { value: next, caret: trigger.start + token.length + 1 };
  }
  const before = value.slice(0, safeCaret);
  const after = value.slice(safeCaret);
  const gap = before.length > 0 && !/\s$/u.test(before) ? ' ' : '';
  const inserted = `${gap}${token} `;
  return {
    value: `${before}${inserted}${after.replace(/^\s+/u, '')}`,
    caret: before.length + inserted.length
  };
}

export function parseComposerTags(text: string): ComposerTag[] {
  return splitComposerTaggedText(text).flatMap((part) => (part.kind === 'tag' ? [part.tag] : []));
}

export function removeComposerModeTags(text: string): string {
  return removeComposerTags(text, ['mode']);
}

export function removeComposerTags(text: string, kinds: readonly ComposerTagKind[]): string {
  return splitComposerTaggedText(text)
    .map((part) =>
      part.kind === 'text' ? part.text : kinds.includes(part.tag.kind) ? '' : part.tag.token
    )
    .join('');
}

export function splitComposerTaggedText(
  text: string
): Array<{ kind: 'text'; text: string } | { kind: 'tag'; tag: ComposerTag }> {
  const parts: Array<{ kind: 'text'; text: string } | { kind: 'tag'; tag: ComposerTag }> = [];
  const pattern =
    /(^|\s)(@[^\s/#]+|#ReAct|#顺序执行|#依赖并行|#智能协作|#专注接力|#快速并行|\/(?:总结|调研|写作|规划|压缩|compact))(?=\s|$)/gu;
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const token = match[2];
    const index = match.index ?? 0;
    const tokenStart = index + match[1].length;
    if (tokenStart > cursor) {
      parts.push({ kind: 'text', text: text.slice(cursor, tokenStart) });
    }
    const tag = tagFromToken(token);
    if (tag) parts.push({ kind: 'tag', tag });
    cursor = tokenStart + token.length;
  }
  if (cursor < text.length) parts.push({ kind: 'text', text: text.slice(cursor) });
  return parts;
}

export function extractComposerTaggedPrompt(text: string): {
  tags: ComposerTag[];
  rest: string;
} {
  const tags = parseComposerTags(text);
  const rest = splitComposerTaggedText(text)
    .filter((part): part is { kind: 'text'; text: string } => part.kind === 'text')
    .map((part) => part.text)
    .join('')
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .replace(/[^\S\n]{2,}/gu, ' ')
    .trim();
  return { tags, rest };
}

export function expandComposerTaggedPrompt(text: string): {
  tags: ComposerTag[];
  rest: string;
  modelMessage: string;
  mode?: ComposerCollaborationMode;
  agentNames: string[];
  compact: boolean;
} {
  const { tags, rest } = extractComposerTaggedPrompt(text);
  const skillPrompts = tags.flatMap((tag) => {
    if (tag.kind !== 'skill' || !tag.id) return [];
    const skill = COMPOSER_SKILL_CATALOG.find((item) => item.id === tag.id);
    return skill ? [skill.prompt] : [];
  });
  const modelMessage = [...skillPrompts, rest].filter(Boolean).join('\n');
  const mode = [...tags].reverse().find((tag) => tag.kind === 'mode')?.mode;
  return {
    tags,
    rest,
    modelMessage,
    mode,
    agentNames: tags.filter((tag) => tag.kind === 'agent').map((tag) => tag.label),
    compact: tags.some((tag) => tag.id === 'compact-context') || isCompactCommandText(text)
  };
}

export function isCompactCommandText(text: string): boolean {
  return /^\/(?:compact|压缩)(?:\s|$)/iu.test(text.trim());
}

function tagFromToken(token: string): ComposerTag | undefined {
  const mode = modeByToken.get(token);
  if (mode) {
    return { kind: 'mode', token, label: mode.label, mode: mode.value };
  }
  const skill = skillByToken.get(token);
  if (skill) {
    return { kind: 'skill', token: skill.token, label: skill.name, id: skill.id };
  }
  const command = COMPOSER_COMMAND_CATALOG.find((item) =>
    item.aliases.some((alias) => alias.toLocaleLowerCase() === token.toLocaleLowerCase())
  );
  if (command) {
    return { kind: 'command', token: command.token, label: command.label, id: command.id };
  }
  if (token.startsWith('@') && token.length > 1) {
    const label = token.slice(1);
    return { kind: 'agent', token: composerAgentToken(label), label };
  }
  return undefined;
}

/** Locate a complete capability token, including names containing spaces. */
export function composerTokenIndex(value: string, token: string): number {
  for (let start = value.indexOf(token); start >= 0; start = value.indexOf(token, start + 1)) {
    const end = start + token.length;
    if (
      (start === 0 || /\s/u.test(value[start - 1])) &&
      (end === value.length || /\s/u.test(value[end]))
    )
      return start;
  }
  return -1;
}
export function removeComposerToken(value: string, token: string): string {
  const start = composerTokenIndex(value, token);
  return start < 0 ? value : value.slice(0, start) + value.slice(start + token.length);
}
