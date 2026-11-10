import { readStyles } from '../../shared/test/readStyles';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const invocationStyles = readStyles(resolve(__dirname, 'CollaborationRunInvocationTrace.css'));
const messageStyles = readStyles(resolve(__dirname, 'CollaborationRunMessages.css'));

function rule(styles: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = styles.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's'));
  expect(match, `Missing CSS rule for ${selector}`).toBeTruthy();
  return match?.[1] ?? '';
}

describe('collaboration event row presentation', () => {
  it('keeps process rows transparent, compact, and left aligned', () => {
    const eventRow = rule(
      invocationStyles,
      '.collaboration-event-row,\n.collaboration-process-line .collaboration-process-text.collaboration-event-row'
    );

    expect(eventRow).toMatch(/display\s*:\s*flex/);
    expect(eventRow).toMatch(/min-height\s*:\s*46px/);
    expect(eventRow).toMatch(/gap\s*:\s*0/);
    expect(eventRow).toMatch(/background\s*:\s*transparent/);
    expect(eventRow).not.toMatch(/grid-template-columns/);
    expect(invocationStyles).not.toMatch(
      /\.collaboration-plugin-disclosure\s*>\s*summary\s*\{[^}]*background\s*:/s
    );
    expect(rule(messageStyles, '.collaboration-run-stream')).toMatch(/gap\s*:\s*8px/);
  });

  it('places disclosure controls after their text and reveals them on interaction', () => {
    expect(rule(invocationStyles, '.collaboration-event-chevron')).toMatch(/opacity\s*:\s*0/);
    expect(invocationStyles).toMatch(
      /\.collaboration-event-row:hover\s*>\s*\.collaboration-event-chevron[^{]*\{[^}]*opacity\s*:\s*1/s
    );
  });
});
