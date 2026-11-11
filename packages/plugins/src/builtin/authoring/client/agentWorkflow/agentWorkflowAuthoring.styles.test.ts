import { readStyles } from '@keeco/shared/test/readStyles';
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
      /--g-editor-background\s*:\s*var\(\s*--keeco-color-bg-layout\s*,\s*var\(\s*--ant-color-bg-layout\s*,\s*#f2f3f5\s*\)\s*\)/
    );
    expect(rule).toMatch(
      /--g-editor-background\s*:\s*color-mix\(\s*in\s+srgb\s*,\s*var\(\s*--keeco-color-bg-layout\s*,\s*var\(\s*--ant-color-bg-layout\s*,\s*#f2f3f5\s*\)\s*\)\s+78%\s*,\s*#ffffff\s+22%\s*\)/s
    );
  });

  it('keeps the editor host fallback unchanged for light mode', () => {
    const rule = getRule('.agent-workbench-design-canvas-editor-host');

    expect(rule).toMatch(
      /background\s*:\s*var\(\s*--g-editor-background\s*,\s*var\(\s*--ant-color-bg-layout\s*\)\s*\)/
    );
    expect(styles).not.toMatch(/\.theme-light\s+\.agent-workbench-design-canvas-editor-host\s*\{/);
  });

  it('delegates editor sizing and theme states to the shared workflow fields', () => {
    expect(styles).not.toMatch(/\.cm-|\.gedit-m-prompt-editor/);
    const shared = readStyles(
      resolve(__dirname, '../../../../../../../src/client/components/advanced/WorkflowFields.css')
    );
    expect(shared).toMatch(/caret-color\s*:\s*var\(\s*--ant-color-text\s*\)/);
    expect(shared).toMatch(/border-left-color\s*:\s*var\(\s*--ant-color-text\s*\)/);
    expect(shared).toContain('.keeco-workflow-editor');
  });
});
