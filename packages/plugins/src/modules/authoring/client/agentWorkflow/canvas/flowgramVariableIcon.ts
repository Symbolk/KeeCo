import { createElement, isValidElement, type ElementType, type ReactNode } from 'react';

/**
 * FlowGram's variable selector expects a string URL or an element in variable
 * metadata. Node registries keep icon component types so their material views
 * can instantiate them; passing a forwardRef object through unchanged makes
 * React treat it as an invalid child when the selector opens.
 */
export function flowgramVariableDeclarationIcon(icon: unknown): ReactNode {
  if (typeof icon === 'string' || isValidElement(icon)) return icon;
  if (
    typeof icon === 'function' ||
    (typeof icon === 'object' && icon !== null && '$$typeof' in icon)
  ) {
    return createElement(icon as ElementType, { size: 12, 'aria-hidden': true });
  }
  return undefined;
}
