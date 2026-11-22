// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { clickTargetExpression } from '../packages/plugins/src/modules/appweave-mcp/host/browser.js';

it('resolves the exact interactive label instead of its containing page and refuses duplicates', () => {
  document.body.innerHTML =
    '<div>刷新<button>刷新</button><button aria-label="下一页"><span>→</span></button><button hidden>刷新</button></div>';
  // jsdom has no layout; expose only the fixture's non-hidden elements.
  const layout = vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (
    this: HTMLElement
  ) {
    return (this.hidden ? [] : [{}]) as unknown as DOMRectList;
  });
  try {
    const selector = window.eval(clickTargetExpression('刷新')) as string;
    expect(window.document.querySelector(selector)?.tagName).toBe('BUTTON');
    expect(
      window.document
        .querySelector(window.eval(clickTargetExpression('下一页')))
        ?.getAttribute('aria-label')
    ).toBe('下一页');
    expect(() => window.eval(clickTargetExpression('missing'))).toThrow('target_missing');
    window.document.body.insertAdjacentHTML('beforeend', '<button>刷新</button>');
    expect(() => window.eval(clickTargetExpression('刷新'))).toThrow('target_ambiguous');
    expect(() => window.eval(clickTargetExpression('"; throw new Error("injected"); //'))).toThrow(
      'target_missing'
    );
  } finally {
    layout.mockRestore();
    document.body.replaceChildren();
  }
});
