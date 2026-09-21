const VARIABLE_PATH = /^[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*)*$/;

export function promptMentionTrigger(tr: {
  changes: {
    iterChanges: (
      f: (
        fromA: number,
        toA: number,
        fromB: number,
        toB: number,
        inserted: { toString(): string }
      ) => void
    ) => void;
  };
  state: {
    selection: { main: { head: number } };
    doc: { sliceString(from: number, to: number): string };
  };
}) {
  let context:
    { from: number; to: number; triggerCharacter: string; cursorPosition: number } | undefined;
  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    if (context) return;
    const text = inserted.toString();
    const head = tr.state.selection.main.head;
    const before = tr.state.doc.sliceString(Math.max(0, head - 2), head);
    const prefix = tr.state.doc.sliceString(0, head);
    const atIndex = prefix.lastIndexOf('@');
    // Detect @ from the resulting document as well as the inserted text. The
    // editor may represent the keystroke as a selection replacement or an IME
    // transaction, so `inserted === '@'` is not reliable enough.
    if (text.includes('@') || (atIndex >= 0 && atIndex === head - 1)) {
      const from = text.includes('@') ? Math.max(fromB, atIndex) : atIndex;
      context = { from, to: head, triggerCharacter: '@', cursorPosition: head };
    } else if (text.includes('{')) {
      const braceMatch = tr.state.doc.sliceString(0, head).match(/\{+$/);
      const count = braceMatch?.[0].length ?? (before.endsWith('{{') ? 2 : 1);
      // Prompt variables are deliberately triggered by a double brace only.
      // The prompt preset auto-pairs the first `{` as `{}`, so opening the
      // picker on that first keystroke would be premature. The second `{`
      // produces `{{}}` and is the stable trigger transaction.
      if (count < 2) return;
      context = {
        from: head - count,
        to: head,
        triggerCharacter: '{'.repeat(count),
        cursorPosition: head
      };
    }
  });
  return context;
}

/** Normalize variable tokens without touching ordinary brace text. */
export function normalizePromptTemplate(value: string): string {
  if (!value) return value;
  return value.replace(/\{\{([^{}]*)\}\}/g, (token, body: string) => {
    const path = body.trim();
    return VARIABLE_PATH.test(path) ? `{{${path}}}` : token;
  });
}

/**
 * Editing inside an existing variable token must detach the whole token.
 * The editor change callback only exposes the new document, so compare the
 * previous canonical tokens and unwrap any changed token in the new document.
 */
export function detachEditedVariableTokens(previous: string, next: string): string {
  if (!previous || previous === next) return next;
  const previousTokens = new Set(
    Array.from(previous.matchAll(/\{\{([^{}]*)\}\}/g), (match) => match[0])
  );
  if (previousTokens.size === 0) return next;
  return next.replace(/\{+([^{}]*)\}+/g, (token, body: string) => {
    // Preserve unchanged canonical tokens. Any brace group that differs from
    // a previous token represents an edit inside that token (including a
    // deleted brace), so unwrap it into ordinary text immediately.
    return previousTokens.has(token) ? token : body;
  });
}

export function normalizeMentionRange(
  doc: string,
  range: { from: number; to: number }
): { from: number; to: number } {
  let from = Math.max(0, Math.min(range.from, doc.length));
  let to = Math.max(from, Math.min(range.to, doc.length));
  while (from > 0 && doc[from - 1] === '{') from -= 1;
  while (to < doc.length && doc[to] === '}') to += 1;
  return { from, to };
}

export interface SavedPromptMention {
  from: number;
  triggerCharacter: string;
  triggerText?: string;
  /** End position captured when the popup was opened. Kept for validation only. */
  to?: number;
}

export function resolvePromptVariableReplacement(
  doc: string,
  mention: SavedPromptMention,
  query?: string
): { from: number; to: number; query: string } | undefined {
  let from = Math.max(0, Math.min(mention.from, doc.length));
  if (!mention.triggerCharacter || from !== mention.from) return undefined;
  while (from > 0 && doc[from - 1] === '{') from -= 1;
  // The saved range can point at the second brace of an auto-paired `{{`.
  // Recompute the complete contiguous trigger from the current document so
  // replacement never starts in the middle of a brace sequence.
  let trigger = doc[from] === '@' ? '@' : '';
  if (doc[from] === '{') {
    while (doc[from + trigger.length] === '{') trigger += '{';
  }
  if (!trigger || mention.triggerCharacter[0] !== trigger[0]) return undefined;
  if (
    mention.triggerText &&
    doc.slice(from, from + mention.triggerText.length) !== mention.triggerText
  ) {
    return undefined;
  }
  const bodyStart = from + trigger.length;
  const suppliedQuery = query ?? '';
  let resolvedQuery = suppliedQuery;
  const closing = doc.indexOf('}', bodyStart);
  const endLimit =
    typeof mention.to === 'number' && mention.to >= bodyStart
      ? Math.min(mention.to, closing < 0 ? doc.length : closing)
      : closing < 0
        ? doc.length
        : closing;
  const documentQuery = doc.slice(bodyStart, endLimit);
  // Mention search state can lag one transaction behind while the popup is
  // being clicked. The document range is authoritative; never accept a stale
  // prefix (for example `s` when the document contains `start`).
  if (resolvedQuery !== documentQuery) resolvedQuery = documentQuery;
  const bodyEnd = bodyStart + resolvedQuery.length;
  if (bodyEnd > doc.length || doc.slice(bodyStart, bodyEnd) !== resolvedQuery) return undefined;
  if (!/^[\u4e00-\u9fa5a-zA-Z0-9_.-]*$/.test(resolvedQuery)) return undefined;
  let to = bodyEnd;
  while (to < doc.length && doc[to] === '}') to++;
  return { from, to, query: resolvedQuery };
}

export function variableToken(path: string) {
  const normalized = path.trim();
  return VARIABLE_PATH.test(normalized) ? `{{${normalized}}}` : '';
}
