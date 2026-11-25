import { readStyles } from '../../shared/test/readStyles';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const composerStyles = readStyles(resolve(__dirname, 'AgentInputComposer.css'));

function getRule(selector: string) {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = composerStyles.match(new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`, 's'));
  expect(match, `Missing CSS rule for ${selector}`).toBeTruthy();
  return match?.[1] ?? '';
}

describe('AgentInputComposer add menu', () => {
  it('opens above the input and keeps expanded sections inside the scrollable menu', () => {
    expect(getRule('.agent-home-composer-palette')).toMatch(/bottom\s*:\s*calc\(100% \+ 10px\)/);
    expect(getRule('.agent-home-composer-palette')).toMatch(/overflow-y\s*:\s*auto/);
    const sections = getRule('.agent-home-composer-palette.is-cascade .agent-home-palette-flyout');
    expect(sections).toMatch(/position\s*:\s*relative/);
    expect(sections).toMatch(/width\s*:\s*100%/);
  });
});

describe('AgentInputComposer draft queue', () => {
  it('keeps candidate actions hover-only on fine pointers', () => {
    expect(composerStyles).toMatch(
      /@media \(hover: hover\)[\s\S]*\.agent-home-draft-queue-actions\s*\{[^}]*opacity\s*:\s*0/
    );
    expect(composerStyles).toMatch(
      /\.agent-home-draft-queue-item:hover \.agent-home-draft-queue-actions[\s\S]*opacity\s*:\s*1/
    );
    expect(composerStyles).not.toMatch(/agent-home-append-action/);
  });
});

describe('AgentInputComposer toolbar clusters', () => {
  it('packs left and right tool clusters so wide desktops do not drop icon buttons', () => {
    const toolbarRule = getRule('.agent-home-composer-actions.agent-composer__toolbar');
    const startRule = getRule(
      '.agent-home-composer-actions > .agent-composer__actions:first-child'
    );
    const endRule = getRule('.agent-home-composer-actions > .agent-composer__actions:last-child');

    expect(toolbarRule).toMatch(/flex-wrap\s*:\s*nowrap/);
    expect(toolbarRule).toMatch(/overflow\s*:\s*visible/);
    expect(startRule).toMatch(/flex\s*:\s*0 1 auto/);
    expect(endRule).toMatch(/flex\s*:\s*1 1 auto/);
    expect(endRule).toMatch(/justify-content\s*:\s*flex-end/);
    expect(endRule).toMatch(/min-width\s*:\s*0/);
  });

  it('collapses permission and model triggers to icons when the composer itself is narrow', () => {
    expect(getRule('.agent-home-composer')).toMatch(
      /container\s*:\s*agent-composer\s*\/\s*inline-size/
    );
    expect(getRule('.agent-home-model-config-icon')).toMatch(/display\s*:\s*none/);
    expect(composerStyles).toMatch(
      /@container agent-composer \(max-width: 52rem\)[\s\S]*\.agent-home-permission-label[\s\S]*display\s*:\s*none/
    );
    expect(composerStyles).toMatch(
      /@container agent-composer \(max-width: 52rem\)[\s\S]*\.agent-home-model-config-name[\s\S]*display\s*:\s*none/
    );
    expect(composerStyles).toMatch(
      /@container agent-composer \(max-width: 52rem\)[\s\S]*\.agent-home-model-config-icon[\s\S]*display\s*:\s*grid/
    );
    expect(composerStyles).toMatch(
      /@container agent-composer \(max-width: 52rem\)[\s\S]*\.agent-home-model-config[\s\S]*width\s*:\s*38px/
    );
  });
});

describe('AgentInputComposer attachment tiles', () => {
  it('keeps pending attachments as compact tiles with hover-only zoom and remove', () => {
    const tileRule = getRule('.agent-home-attachment');
    const listRule = getRule('.agent-home-attachments');
    const thumbRule = getRule('.agent-home-attachment-thumb');
    const actionsRule = getRule('.agent-home-attachment-actions');
    const hoverRule = getRule(
      '.agent-home-attachment:hover .agent-home-attachment-actions,\n.agent-home-attachment:focus-within .agent-home-attachment-actions'
    );

    expect(tileRule).toMatch(/width\s*:\s*48px/);
    expect(tileRule).toMatch(/height\s*:\s*48px/);
    expect(tileRule).toMatch(/border-radius\s*:\s*6px/);
    expect(listRule).toMatch(/padding\s*:\s*0/);
    expect(getRule('.agent-home-composer-context')).toMatch(/padding\s*:\s*0/);
    expect(thumbRule).toMatch(/width\s*:\s*100%/);
    expect(thumbRule).toMatch(/height\s*:\s*100%/);
    expect(actionsRule).toMatch(/opacity\s*:\s*0/);
    expect(hoverRule).toMatch(/opacity\s*:\s*1/);
    expect(composerStyles).not.toMatch(/上传解析中/);
    expect(composerStyles).toMatch(
      /\.agent-home-attachment\.is-error \.agent-home-attachment-progress/
    );
  });

  it('clamps reference chips to the composer width so names truncate at the container edge', () => {
    const chipRule = getRule('.agent-home-attachment.is-reference');
    const iconRule = getRule('.agent-home-attachment.is-reference > svg');
    const nameRule = getRule('.agent-home-attachment.is-reference .agent-home-attachment-name');
    const removeRule = getRule('.agent-home-attachment.is-reference .agent-home-attachment-remove');

    expect(chipRule).toMatch(/max-width\s*:\s*100%/);
    expect(nameRule).toMatch(/min-width\s*:\s*0/);
    expect(nameRule).toMatch(/text-overflow\s*:\s*ellipsis/);
    expect(nameRule).toMatch(/white-space\s*:\s*nowrap/);
    expect(iconRule).toMatch(/flex\s*:\s*none/);
    expect(removeRule).toMatch(/flex\s*:\s*none/);
  });
});
