/**
 * Parsing helpers for the Playwright MCP provider (WP09).
 *
 * browser_snapshot answers with a YAML-ish accessibility tree as TEXT — the
 * provider parses it into the WP02 DOM observation part shape (bounded,
 * parent-linked, ref-carrying) so downstream contracts see the same node
 * structure the SDK provider produces. The parser is deliberately tolerant
 * about attributes it does not map ([level=…], [checked], [disabled]…) and
 * strict about the two things actions depend on: the role token and the
 * `[ref=…]` handle.
 */

import { OBSERVATION_NODES_MAX } from '@keeco/interaction-contracts';

/** One parsed snapshot node — maps 1:1 onto a domObservationPart node. */
export interface ParsedNode {
  readonly ref: string;
  readonly role: string;
  readonly name?: string;
  readonly actionable: boolean;
  readonly parentRef?: string;
}

/**
 * Interactive roles — the actionable flag of the WP02 node shape. Container
 * and structural roles (generic, region, heading, list…) are not actionable:
 * models are told what they can act on, not everything that exists.
 */
const ACTIONABLE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'spinbutton',
  'slider',
  'checkbox',
  'radio',
  'switch',
  'combobox',
  'option',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'treeitem'
]);

const LINE = /^(\s*)-\s*([a-zA-Z][a-zA-Z0-9_-]*)((?:\s+"(?:[^"\\]|\\.)*")?)(.*)$/;
const QUOTED = /^"((?:[^"\\]|\\.)*)"$/;
const REF_ATTR = /\[ref=([a-zA-Z0-9_-]+)\]/;

/**
 * Parse a browser_snapshot text into bounded nodes. Depth is reconstructed
 * from two-space indentation; a node without a ref is skipped (it cannot be
 * acted on and carries no identity upstream). Output is capped at the WP02
 * node budget with an explicit truncation marker — never silently dropped.
 */
export function parseSnapshot(text: string): { nodes: ParsedNode[]; truncated: boolean } {
  const nodes: ParsedNode[] = [];
  const stack: ParsedNode[] = [];
  for (const rawLine of text.split('\n')) {
    const line = LINE.exec(rawLine);
    if (!line) continue;
    const indentRaw = line[1]!;
    const role = line[2]!;
    const namePart = line[3];
    const refMatch = REF_ATTR.exec(rawLine);
    if (!refMatch) continue;
    const indent = Math.floor(indentRaw.length / 2);
    const nameQuoted = namePart?.trim().match(QUOTED);
    const name = nameQuoted ? unescapeName(nameQuoted[1]!).slice(0, 1_000) : undefined;
    while (stack.length > indent) stack.pop();
    const node: ParsedNode = {
      ref: refMatch[1]!,
      role,
      ...(name === undefined || name.length === 0 ? {} : { name }),
      actionable: ACTIONABLE_ROLES.has(role),
      ...(stack.length > 0 ? { parentRef: stack[stack.length - 1]!.ref } : {})
    };
    stack.push(node);
    nodes.push(node);
    if (nodes.length >= OBSERVATION_NODES_MAX) return { nodes, truncated: true };
  }
  return { nodes, truncated: false };
}

function unescapeName(value: string): string {
  return value.replace(/\\(.)/g, '$1');
}

/** One parsed tab of a browser_tabs list result. */
export interface ParsedTab {
  readonly index: number;
  readonly active: boolean;
  readonly url: string;
  readonly title: string;
}

/**
 * Parse a browser_tabs(action:"list") answer. The reference server formats
 * the list as text; the provider additionally accepts a JSON array (its own
 * contract fixture emits one) so the format is probed, not assumed. When
 * nothing parses, the caller refuses honestly.
 */
export function parseTabList(text: string): ParsedTab[] {
  const trimmed = text.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed))
        return parsed
          .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
          .map((entry, index) => ({
            index: typeof entry.index === 'number' ? entry.index : index,
            active: entry.active === true,
            url: typeof entry.url === 'string' ? entry.url.slice(0, 2_048) : '',
            title: typeof entry.title === 'string' ? entry.title.slice(0, 200) : ''
          }));
    } catch {
      // Fall through to the text formats.
    }
  }
  const tabs: ParsedTab[] = [];
  for (const line of trimmed.split('\n')) {
    // Real @playwright/mcp 0.0.83 format (renderTabsMarkdown): a Markdown
    // list — `- 0: (current) [title](url)`, `(current)` only on the active
    // tab, optional ` [crashed]` suffix. Verified against the pinned
    // registry bundle during the ④-3 real-server gate.
    const markdown =
      /^-\s+(\d+):( \(current\))?\s+\[([^\]]*)\]\((\S{1,2048})\)(?: \[crashed\])?$/.exec(
        line.trim()
      );
    if (markdown) {
      tabs.push({
        index: Number(markdown[1]!),
        active: markdown[2] !== undefined,
        url: markdown[4]!,
        title: markdown[3]!.slice(0, 200)
      });
      continue;
    }
    // Legacy line format: `<index><*|:> <url> - <title>` — `*` marks the active tab.
    const match = /^(\d+)([*:]?)\s+(\S{1,2048})(?:\s+-\s+(.*))?$/.exec(line.trim());
    if (!match) continue;
    const indexRaw = match[1]!;
    const marker = match[2]!;
    const url = match[3]!;
    const title = match[4];
    tabs.push({
      index: Number(indexRaw),
      active: marker === '*',
      url,
      title: (title ?? '').slice(0, 200)
    });
  }
  return tabs;
}
