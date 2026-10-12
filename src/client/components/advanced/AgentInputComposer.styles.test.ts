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

describe('AgentInputComposer plus cascade', () => {
  it('opens the plus menu and flyouts upward from the bottom composer', () => {
    const paletteRule = getRule('.agent-home-composer-palette');
    const flyoutRule = getRule('.agent-home-palette-flyout');

    expect(paletteRule).toMatch(/bottom\s*:\s*calc\(100% \+ 10px\)/);
    expect(flyoutRule).toMatch(/bottom\s*:\s*0/);
    expect(flyoutRule).toMatch(/top\s*:\s*auto/);
  });

  it('bridges the hover gap between the category column and flyout submenus', () => {
    const flyoutRule = getRule('.agent-home-palette-flyout');
    const bridgeRule = getRule('.agent-home-palette-cascade-item.is-open::after');

    // 子菜单与分类列之间留有 8px 空隙（left: calc(100% + 8px)），鼠标穿越空隙时
    // 会触发级联容器的 mouseleave 关闭子菜单；隐形悬停桥必须完整覆盖该空隙，
    // 且挂在分类项上（子菜单是 overflow 滚动容器，盒外伪元素会被裁剪）。
    expect(flyoutRule).toMatch(/left\s*:\s*calc\(100% \+ 8px\)/);
    expect(bridgeRule).toMatch(/content\s*:\s*''/);
    expect(bridgeRule).toMatch(/position\s*:\s*absolute/);
    expect(bridgeRule).toMatch(/left\s*:\s*100%/);
    expect(bridgeRule).toMatch(/width\s*:\s*9px/);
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
});
