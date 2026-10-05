interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
}

export function remarkLineBreakTags() {
  function visit(node: MarkdownNode) {
    if (!node.children) return;
    node.children = node.children.map((child) => {
      // Recognize only a plain break token. Code, escaped text and arbitrary
      // HTML retain ReactMarkdown's existing safe rendering behavior.
      if (child.type === 'html' && /^<br\s*\/?>$/i.test(child.value ?? ''))
        return { type: 'break' };
      visit(child);
      return child;
    });
  }
  return visit;
}
