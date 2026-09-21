import React, { useCallback, useRef, useState } from 'react';
import {
  Mention,
  type MentionOpenChangeEvent,
  PositionMirror,
  getCurrentMentionReplaceRange,
  useEditor
} from '@flowgram.ai/coze-editor/react';
import type { EditorAPI } from '@flowgram.ai/coze-editor/preset-prompt';
import { Popover, Tree } from '@douyinfe/semi-ui';
import type { TreeNodeData } from '@douyinfe/semi-ui/lib/es/tree/interface';
import { useVariableTree } from '@flowgram.ai/form-materials';
import {
  promptMentionTrigger,
  resolvePromptVariableReplacement,
  variableToken
} from './promptTemplateBinding';
import type { SavedPromptMention } from './promptTemplateBinding';

type SavedMention = SavedPromptMention & { doc: string; position: number; to: number };
type PendingMention = { from: number; to: number; triggerCharacter: string };

/** The prompt preset auto-pairs braces (`{` becomes `{}`), so the inserted
 * transaction is not the literal trigger character. Detect the resulting
 * document instead of relying on Mention's triggerCharacters equality check. */
function filterTree(nodes: TreeNodeData[], query: string): TreeNodeData[] {
  if (!query) return nodes;
  const lower = query.toLowerCase();
  return nodes.flatMap((node) => {
    const children = node.children ? filterTree(node.children, query) : [];
    const matches =
      String(node.value ?? node.key)
        .toLowerCase()
        .includes(lower) ||
      String(node.label ?? '')
        .toLowerCase()
        .includes(lower);
    return matches || children.length
      ? [{ ...node, children: children.length ? children : node.children }]
      : [];
  });
}

function findVariable(nodes: TreeNodeData[], path: string): TreeNodeData | undefined {
  for (const node of nodes) {
    if (String(node.value ?? node.key) === path) return node;
    if (node.children) {
      const found = findVariable(node.children, path);
      if (found) return found;
    }
  }
  return undefined;
}

/** Prompt-specific variable picker that keeps the mention range stable across popup clicks. */
export function PromptVariableTree({ onInserted }: { onInserted?: (content: string) => void }) {
  const editor = useEditor<EditorAPI>();
  const [visible, setVisible] = useState(false);
  const [position, setPosition] = useState(-1);
  const [query, setQuery] = useState('');
  const queryRef = useRef('');
  const [rePosKey, setRePosKey] = useState('');
  const saved = useRef<SavedMention | null>(null);
  const pendingTrigger = useRef<PendingMention | null>(null);
  const selectionInProgress = useRef(false);
  const treeData = useVariableTree({});

  const captureMention = useCallback(
    (state: MentionOpenChangeEvent['state'], range?: PendingMention) => {
      const head = state.selection.main.head;
      const mentionRange =
        range ?? getCurrentMentionReplaceRange(state) ?? fallbackRange(state.doc.toString(), head);
      if (!mentionRange) return;
      const doc = state.doc.toString();
      let from = Math.max(0, Math.min(mentionRange.from, head));
      while (from > 0 && doc[from - 1] === '{') from -= 1;
      if (doc[from] !== '{' && doc[from] !== '@') return;
      let triggerCharacter = doc[from] === '@' ? '@' : '';
      if (doc[from] === '{') {
        while (
          from + triggerCharacter.length < doc.length &&
          doc[from + triggerCharacter.length] === '{'
        ) {
          triggerCharacter += '{';
        }
      }
      const triggerText = doc.slice(from, from + triggerCharacter.length);
      saved.current = { from, to: head, triggerCharacter, triggerText, doc, position: head };
      setPosition(head);
      const nextQuery = doc.slice(from + triggerCharacter.length, head);
      queryRef.current = nextQuery;
      setQuery(nextQuery);
    },
    []
  );

  const handleOpenChange = useCallback(
    (event: MentionOpenChangeEvent) => {
      if (event.value) {
        captureMention(event.state, event.triggerContext ?? pendingTrigger.current ?? undefined);
        pendingTrigger.current = null;
      }
      if (!event.value) pendingTrigger.current = null;
      setVisible(event.value);
    },
    [captureMention]
  );

  const handleTrigger = useCallback(
    (event: { triggerContext: { from: number; to: number; triggerCharacter: string } }) => {
      // A new mention starts a new selection cycle. Keep the lock set after a
      // successful insertion so duplicate Tree callbacks from the same click
      // cannot dispatch a second replacement.
      selectionInProgress.current = false;
      pendingTrigger.current = event.triggerContext;
      setVisible(true);
      queueMicrotask(() => {
        const trigger = pendingTrigger.current;
        if (trigger && editor) captureMention(editor.$view.state, trigger);
      });
    },
    [captureMention, editor]
  );

  const handleSearch = useCallback(
    (event: { value: string }) => {
      queryRef.current = event.value;
      if (saved.current && editor) {
        const head = editor.$view.state.selection.main.head;
        saved.current.to = head;
        saved.current.position = head;
      }
      setQuery(event.value);
    },
    [editor]
  );

  const insert = useCallback(
    (selected: string | number | undefined) => {
      if (selected === undefined || selected === null || !editor) return;
      const path = String(selected);
      const token = variableToken(path);
      if (!token) return;
      const state = editor.$view.state;
      if (selectionInProgress.current) return;
      const current =
        saved.current ?? deriveMentionFromDocument(state.doc.toString(), state.selection.main.head);
      if (!current) return;
      selectionInProgress.current = true;
      let resolved = resolvePromptVariableReplacement(
        state.doc.toString(),
        current,
        queryRef.current
      );
      if (!resolved) {
        // For a bare `@`/`{{` mention there may be no search callback at all.
        // Fall back to the saved trigger range and consume the auto-paired
        // closing braces, without attempting to infer a query string.
        const from = Math.max(0, Math.min(current.from, state.doc.length));
        let to = Math.max(from, Math.min(current.to, state.doc.length));
        if (
          state.doc.sliceString(from, from + current.triggerCharacter.length) !==
          current.triggerCharacter
        ) {
          selectionInProgress.current = false;
          return;
        }
        while (to < state.doc.length && /[A-Za-z0-9_.-]/.test(state.doc.sliceString(to, to + 1))) {
          to += 1;
        }
        while (to < state.doc.length && state.doc.sliceString(to, to + 1) === '}') to += 1;
        resolved = { from, to, query: '' };
      }
      editor.replaceText({
        from: resolved.from,
        to: resolved.to,
        text: token,
        userEvent: 'input.variable'
      });
      // `replaceText` is a programmatic transaction. Some PromptEditor
      // versions do not forward that transaction through their React
      // onChange callback, so publish the resulting document explicitly.
      const nextContent =
        state.doc.toString().slice(0, resolved.from) +
        token +
        state.doc.toString().slice(resolved.to);
      // Guard against editor wrappers that silently ignore replaceText while
      // blurred. Dispatch the same single CodeMirror change if the document
      // did not move at all.
      if (editor.$view.state.doc.toString() === state.doc.toString()) {
        editor.$view.dispatch({
          changes: { from: resolved.from, to: resolved.to, insert: token }
        });
      }
      onInserted?.(nextContent);
      editor.setCursorPosition(resolved.from + token.length);
      saved.current = null;
      pendingTrigger.current = null;
      setVisible(false);
      // Keep the duplicate-click lock through the current event turn, then
      // allow the next independent mention to insert normally.
      setTimeout(() => {
        selectionInProgress.current = false;
        editor.$view.focus();
      }, 0);
    },
    [editor, onInserted]
  );

  return (
    <>
      <Mention
        trigger={promptMentionTrigger}
        onTrigger={handleTrigger}
        onSearch={handleSearch}
        onOpenChange={handleOpenChange}
      />
      <Popover
        visible={visible}
        trigger="custom"
        position="topLeft"
        rePosKey={rePosKey}
        content={
          <div
            style={{ width: 300, maxHeight: 300, overflowY: 'auto' }}
            // Keep a menu click from being interpreted as an outside click by
            // Semi Popover (which would unmount the Tree before onSelect).
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            <Tree
              treeData={filterTree(treeData, query)}
              onExpand={() => setRePosKey(String(Math.random()))}
              onSelect={(selectedKey, _selected, selectedNode) => {
                const path = String(selectedNode?.value ?? selectedKey);
                const node = selectedNode ?? findVariable(treeData, path);
                // Object nodes such as `start` and `request` only group
                // children. They are not valid variable references by
                // themselves; only the leaf (`question`) can be inserted.
                if (!node || (node.children?.length ?? 0) > 0) return;
                insert(String(node.value ?? selectedKey));
              }}
            />
          </div>
        }
      >
        {position >= 0 ? (
          <PositionMirror position={position} onChange={() => setRePosKey(String(Math.random()))} />
        ) : null}
      </Popover>
    </>
  );
}

function fallbackRange(doc: string, head: number): { from: number; to: number } | null {
  if (head <= 0) return null;
  let from = head;
  while (from > 0 && /[A-Za-z0-9_.{}@-]/.test(doc[from - 1] ?? '')) from--;
  if (doc[from] === '{' || doc[from] === '@') return { from, to: head };
  return null;
}

function deriveMentionFromDocument(doc: string, head: number): SavedMention | null {
  const prefix = doc.slice(0, head);
  const at = prefix.lastIndexOf('@');
  const braces = prefix.match(/\{\{[^{}]*$/)?.index ?? -1;
  const from = Math.max(at, braces);
  if (from < 0) return null;
  const triggerCharacter = from === at ? '@' : '{{';
  return {
    from,
    to: head,
    triggerCharacter,
    triggerText: triggerCharacter,
    doc,
    position: head
  };
}
