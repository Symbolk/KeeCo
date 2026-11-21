import type { Plugin } from 'postcss';

const scale = (px: string) => `calc(${px} * var(--keeco-font-size-scale, 1))`;

/**
 * Legacy UI styles use pixel type sizes. Compile those to the same runtime scale
 * as the component tokens, without scaling layout, authored documents or vendors.
 * Variable/calc declarations already own their scale and must never be scaled twice.
 */
export function appearanceTypographyCss(): Plugin {
  return {
    postcssPlugin: 'keeco-appearance-typography',
    Declaration(decl) {
      const file = decl.source?.input.file?.replaceAll('\\', '/') ?? '';
      if (
        !/(?:\/src\/client\/(?:app|admin|shared|components)\/|\/packages\/plugins\/src\/modules\/[^/]+\/client\/)/.test(
          file
        ) ||
        /node_modules|\.generated\.css|\/Pdf(TextLayer|Content)\.css/.test(file)
      )
        return;
      const selector = decl.parent?.type === 'rule' ? decl.parent.selector : '';
      // These are document content and typography previews, rather than application chrome.
      if (
        /\.office-(word-(paper|paragraph|table|page-number|style-samples)|ppt-(slide|object|draft-text|text-input|table-edit)|sheet-(cell|table|color-letter))\b/.test(
          selector
        )
      )
        return;
      const property = decl.prop.toLowerCase();
      const isTypeSize =
        property === 'font-size' ||
        property === 'line-height' ||
        /^--(?:keeco-(?:page-title|section-title|body|label|caption)-size|.+-font-size)$/.test(
          property
        );
      if (isTypeSize && /^\d*\.?\d+px$/.test(decl.value)) {
        decl.value = scale(decl.value);
      } else if (
        property === 'font-size' &&
        /^(?:clamp|min|max)\(/.test(decl.value) &&
        !decl.value.includes('--keeco-font-size-scale')
      ) {
        decl.value = `calc(${decl.value} * var(--keeco-font-size-scale, 1))`;
      } else if (property === 'font' && !/var\(|calc\(/.test(decl.value)) {
        // font shorthand: preserve weights, unitless leading and family names.
        decl.value = decl.value.replace(/\b\d*\.?\d+px\b/g, scale);
      }
    }
  };
}
