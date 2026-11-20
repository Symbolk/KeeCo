import { describe, expect, it } from 'vitest';
import { fitMermaidSvg, isDiagramFenceLanguage, mermaidDefinition } from './mermaidDiagram';

describe('mermaidDefinition', () => {
  it('recognizes mermaid and flowchart fences', () => {
    expect(isDiagramFenceLanguage('MERMAID')).toBe(true);
    expect(isDiagramFenceLanguage('flowchart')).toBe(true);
    expect(isDiagramFenceLanguage('ts')).toBe(false);
  });

  it('leaves mermaid source unchanged', () => {
    expect(mermaidDefinition('mermaid', 'sequenceDiagram\nA->>B: hi')).toBe(
      'sequenceDiagram\nA->>B: hi'
    );
  });

  it('wraps bare flowchart fences as flowchart LR', () => {
    expect(mermaidDefinition('flowchart', 'A --> B')).toBe('flowchart LR\nA --> B');
  });

  it('does not double-wrap flowchart sources that already declare a graph', () => {
    expect(mermaidDefinition('flowchart', 'flowchart TB\nA --> B')).toBe('flowchart TB\nA --> B');
    expect(mermaidDefinition('FLOWCHART', 'graph TD\nA --> B')).toBe('graph TD\nA --> B');
  });
});

describe('fitMermaidSvg', () => {
  it('drops mermaid fixed height so the card can grow with the diagram', () => {
    const fitted = fitMermaidSvg(
      '<svg width="240" height="520" style="max-width: 240px; height: 520px; background: #fff" viewBox="0 0 240 520"></svg>'
    );
    expect(fitted).toContain('width="240"');
    expect(fitted).toContain('viewBox="0 0 240 520"');
    expect(fitted).toContain('background: #fff');
    expect(fitted).not.toMatch(/\sheight=/);
    expect(fitted).not.toMatch(/height\s*:/);
    expect(fitted).not.toMatch(/max-width\s*:/);
  });

  it('replaces stretched 100% width with the viewBox size so labels stay readable', () => {
    const fitted = fitMermaidSvg(
      '<svg width="100%" style="max-width: 100%; height: 400px" viewBox="0 0 320 200"></svg>'
    );
    expect(fitted).toContain('width="320"');
    expect(fitted).not.toContain('width="100%"');
  });
});
