import { readStyles } from '../../test/readStyles';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const styles = readStyles(resolve(__dirname, 'agentWorkflowAuthoring.css'));

function getRule(selector: string) {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = styles.match(new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`, 's'));
  expect(match, `Missing CSS rule for ${selector}`).toBeTruthy();
  return match?.[1] ?? '';
}

describe('workflow canvas theme styles', () => {
  it('binds FlowGram canvas background to the layout theme in dark mode', () => {
    const rule = getRule('.theme-dark .agent-workbench-design-canvas-editor-host');

    expect(rule).toMatch(
      /--g-editor-background\s*:\s*var\(\s*--tlaic-color-bg-layout\s*,\s*var\(\s*--ant-color-bg-layout\s*,\s*#f2f3f5\s*\)\s*\)/
    );
    expect(rule).toMatch(
      /--g-editor-background\s*:\s*color-mix\(\s*in\s+srgb\s*,\s*var\(\s*--tlaic-color-bg-layout\s*,\s*var\(\s*--ant-color-bg-layout\s*,\s*#f2f3f5\s*\)\s*\)\s+78%\s*,\s*#ffffff\s+22%\s*\)/s
    );
  });

  it('keeps the editor host fallback unchanged for light mode', () => {
    const rule = getRule('.agent-workbench-design-canvas-editor-host');

    expect(rule).toMatch(
      /background\s*:\s*var\(\s*--g-editor-background\s*,\s*var\(\s*--ant-color-bg-layout\s*\)\s*\)/
    );
    expect(styles).not.toMatch(/\.theme-light\s+\.agent-workbench-design-canvas-editor-host\s*\{/);
  });

  it('makes the prompt editor content layer fill the clickable minimum height', () => {
    expect(styles).toMatch(
      /\.agent-design-canvas-node\s+\.agent-flow-node-prompt-editor\s+\.cm-content\s*\{[^}]*min-height\s*:\s*144px[^}]*cursor\s*:\s*text/s
    );
  });

  it('uses the theme text color for the prompt editor caret in dark mode', () => {
    const contentRule = getRule(
      '.theme-dark .agent-design-canvas-node .agent-flow-node-prompt-editor .cm-content'
    );
    expect(contentRule).toMatch(/caret-color\s*:\s*var\(\s*--ant-color-text\s*\)/);

    expect(styles).toMatch(
      /\.theme-dark\s+\.agent-design-canvas-node\s+\.agent-flow-node-prompt-editor\s+\.cm-cursor\s*,\s*\.theme-dark\s+\.agent-design-canvas-node\s+\.agent-flow-node-prompt-editor\s+\.cm-dropCursor\s*\{[^}]*border-left-color\s*:\s*var\(\s*--ant-color-text\s*\)/s
    );
  });
});
