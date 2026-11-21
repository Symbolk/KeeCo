import { Sparkles } from 'lucide-react';
import { isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { flowgramVariableDeclarationIcon } from './flowgramVariableIcon';

describe('FlowGram variable metadata icon', () => {
  it('converts a forwardRef icon component into a renderable element', () => {
    const icon = flowgramVariableDeclarationIcon(Sparkles);

    expect(isValidElement(icon)).toBe(true);
    expect(() => renderToStaticMarkup(<>{icon}</>)).not.toThrow();
    expect(renderToStaticMarkup(<>{icon}</>)).toContain('<svg');
  });
});
