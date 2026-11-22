/** A source-level guard for new, visible error surfaces across hosts and plugins. */
export const structuredFeedback = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      bare: 'Use StatusNotice, ContentState or Alert for visible errors, or supply a status icon in the owning recovery panel.'
    }
  },
  create(context) {
    return {
      JSXElement(node) {
        if (
          node.openingElement.name.type !== 'JSXIdentifier' ||
          !/^[a-z]/.test(node.openingElement.name.name)
        )
          return;
        const source = context.sourceCode;
        const role = node.openingElement.attributes.find(
          (attribute) => attribute.type === 'JSXAttribute' && attribute.name.name === 'role'
        );
        if (!role || !/['"]alert['"]/.test(source.getText(role))) return;
        const opening = source.getText(node.openingElement);
        if (/sr-only|visually-hidden|aria-hidden/.test(opening)) return;
        const content = node.children.map((child) => source.getText(child)).join('');
        if (
          !content.trim() ||
          /<(?:svg|StatusNotice|ContentState|ProductStatus|QueryState|Alert|Empty|Result|StateIcon|[\w]*(?:Icon|Alert|Warning|Error|Failure|Circle)|AlertCircle|AlertTriangle)\b/.test(
            content
          )
        )
          return;
        context.report({ node: node.openingElement, messageId: 'bare' });
      }
    };
  }
};
