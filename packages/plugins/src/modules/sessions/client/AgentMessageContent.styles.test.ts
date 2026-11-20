import { readStyles } from '@keeco/shared/test/readStyles';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const styles = readStyles(
  resolve(dirname(fileURLToPath(import.meta.url)), 'AgentMessageContent.css')
);

function getRule(selector: string) {
  const compactStyles = styles.replace(/\s+/g, '');
  const escapedSelector = selector.replace(/\s+/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = compactStyles.match(new RegExp(`${escapedSelector}\\{([^}]*)\\}`));
  expect(match, `Missing CSS rule for ${selector}`).toBeTruthy();
  return match?.[1] ?? '';
}

describe('AgentMessageContent wrapping', () => {
  it('wraps prose and code while letting wide tables scroll locally', () => {
    const contentRule = getRule('.agent-message-content');
    const codePreRule = getRule('.agent-message-code pre');
    const codeRule = getRule('.agent-message-code code');
    const tableRegionRule = getRule('.agent-message-table');
    const tableRule = getRule('.agent-message-table table');
    const cellRule = getRule('.agent-message-table :where(th, td)');

    expect(contentRule).toMatch(/overflow-wrap\s*:\s*anywhere/);
    expect(contentRule).toMatch(/overflow-x\s*:\s*hidden/);
    expect(codePreRule).toMatch(/white-space\s*:\s*pre-wrap/);
    expect(codePreRule).toMatch(/overflow-wrap\s*:\s*anywhere/);
    expect(codePreRule).not.toMatch(/overflow-x\s*:\s*auto/);
    expect(codeRule).toMatch(/display\s*:\s*block/);
    expect(tableRegionRule).toMatch(/overflow-x\s*:\s*auto/);
    expect(tableRule).toMatch(/table-layout\s*:\s*auto/);
    expect(tableRule).toMatch(/width\s*:\s*max-content/);
    expect(cellRule).toMatch(/overflow-wrap\s*:\s*anywhere/);
    expect(cellRule).toMatch(/min-width\s*:\s*120px/);
    expect(styles).not.toMatch(/左右滑动查看完整表格/);
  });
});
