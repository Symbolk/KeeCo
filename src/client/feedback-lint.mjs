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

/** Keep module and content reads inside the shared region, including plugin clients. */
export const contentLoading = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      region:
        'Use ContentState or QueryState in the owning content region for loading. Use inline StatusNotice for field or action feedback.'
    }
  },
  create(context) {
    return {
      JSXElement(node) {
        if (
          node.openingElement.name.type !== 'JSXIdentifier' ||
          node.openingElement.name.name !== 'StatusNotice'
        )
          return;
        const attributes = node.openingElement.attributes;
        const value = (name) =>
          attributes.find(
            (attribute) => attribute.type === 'JSXAttribute' && attribute.name.name === name
          )?.value?.value;
        if (
          value('tone') !== 'loading' ||
          value('placement') === 'overlay' ||
          ['span', 'small', 'strong'].includes(value('as'))
        )
          return;
        const fallback =
          node.parent?.type === 'JSXExpressionContainer' &&
          node.parent.parent?.type === 'JSXAttribute' &&
          node.parent.parent.name.name === 'fallback';
        const content = node.children.map((child) => context.sourceCode.getText(child)).join('');
        if (fallback || /读取|加载|正在打开|正在搜索|正在检查|正在检测|正在归集/.test(content)) {
          context.report({ node: node.openingElement, messageId: 'region' });
        }
      },
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'Spin') return;
        if (node.parent?.parent?.type === 'ReturnStatement')
          context.report({ node, messageId: 'region' });
      }
    };
  }
};
