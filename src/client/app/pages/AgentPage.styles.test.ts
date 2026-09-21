import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const agentPageStyles = readFileSync(resolve(__dirname, 'AgentPage.css'), 'utf8');
const documentLayoutStyles = readFileSync(resolve(__dirname, 'AgentDocumentLayout.css'), 'utf8');
const workspaceShellStyles = readFileSync(
  resolve(__dirname, '../shells/AppConsoleNavigation.css'),
  'utf8'
);

function getRule(selector: string) {
  // CSS 源码会被格式化工具折行，匹配前把两侧所有空白去掉；断言里的字面空格需用 \s* 表达。
  const compactStyles = agentPageStyles.replace(/\s+/g, '');
  const escapedSelector = selector.replace(/\s+/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = compactStyles.match(new RegExp(`${escapedSelector}\\{([^}]*)\\}`));
  expect(match, `Missing CSS rule for ${selector}`).toBeTruthy();
  return match?.[1] ?? '';
}

function getFirstContainerBlock(query: string) {
  const start = agentPageStyles.indexOf(`@container ${query}`);
  expect(start, `Missing @container ${query}`).toBeGreaterThan(-1);
  const nextContainer = agentPageStyles.indexOf('@container', start + 1);
  return agentPageStyles.slice(start, nextContainer === -1 ? undefined : nextContainer);
}

describe('AgentPage reasoning styles', () => {
  it('lets reasoning and code blocks grow naturally without nested vertical scrolling', () => {
    const reasoningRule = getRule('.agent-home-reasoning-stream');
    const reasoningCodeRule = getRule('.agent-home-reasoning-stream .agent-message-code pre');

    expect(reasoningRule).not.toMatch(/(?:^|[;\n])\s*(?:max-)?height\s*:/);
    expect(reasoningRule).not.toMatch(/overflow-y\s*:/);
    expect(reasoningCodeRule).toMatch(/max-height\s*:\s*none/);
    expect(reasoningCodeRule).toMatch(/overflow\s*:\s*visible/);
    expect(reasoningCodeRule).toMatch(/overflow-wrap\s*:\s*anywhere/);
    expect(reasoningCodeRule).toMatch(/white-space\s*:\s*pre-wrap/);
  });
});

describe('AgentPage user message attachments', () => {
  it('keeps user cards on the right with left-aligned text and compact attachments', () => {
    const stackRule = getRule(
      '.agent-home-run-message.agent-home-user-message > div,\n.agent-home-conversation-message.agent-home-user-message > div'
    );
    const replyRule = getRule('.agent-home-user-message .agent-home-user-reply');
    const contentRule = getRule(
      '.agent-home-user-message .agent-home-user-reply .agent-message-content'
    );
    const attachmentRule = getRule('.agent-home-message-attachment');

    expect(stackRule).toMatch(/justify-items\s*:\s*end/);
    expect(replyRule).toMatch(/text-align\s*:\s*left/);
    expect(replyRule).toMatch(/padding\s*:\s*6px\s*12px/);
    expect(replyRule).toMatch(/line-height\s*:\s*1\.45/);
    expect(contentRule).toMatch(/text-align\s*:\s*left/);
    expect(attachmentRule).toMatch(/border-radius\s*:\s*10px/);
    expect(attachmentRule).toMatch(/grid-template-columns\s*:\s*32px/);
    expect(attachmentRule).toMatch(/background\s*:\s*var\(--app-surface/);
    expect(attachmentRule).not.toMatch(/background\s*:\s*transparent/);
    expect(getRule('.agent-home-message-attachment-icon')).toMatch(/border-radius\s*:\s*8px/);
    expect(getRule('.agent-home-user-message .agent-home-user-reply.has-attachments')).toMatch(
      /width\s*:\s*100%/
    );
    expect(getRule('.agent-home-user-reply .agent-home-message-attachment-list')).toMatch(
      /repeat\(auto-fit,\s*minmax\(min\(100%,\s*10\.5rem\),\s*1fr\)/
    );
  });
});

describe('AgentPage assistant message width', () => {
  it('lets assistant message cards fill the conversation column without a reading-width cap', () => {
    const contentRule = getRule(
      '.agent-home-assistant-message > div:not(.agent-home-reply-actions)'
    );

    expect(contentRule).toMatch(/width\s*:\s*100%/);
    expect(contentRule).not.toMatch(/max-width\s*:/);
    expect(agentPageStyles).not.toMatch(
      /\.agent-home-page-with-status \.agent-home-assistant-reply[^{]*\{[^}]*max-inline-size\s*:\s*82ch/s
    );
  });

  it('keeps copy and mention actions in a horizontal row under the flattened reply', () => {
    expect(agentPageStyles).toMatch(
      /(?:^|\n)\.agent-home-reply-actions\s*\{[^}]*display\s*:\s*flex/s
    );
    expect(agentPageStyles).toMatch(
      /(?:^|\n)\.agent-home-reply-actions\s*\{[^}]*flex-direction\s*:\s*row/s
    );
    expect(agentPageStyles).toMatch(
      /\.agent-home-assistant-message > div:not\(\.agent-home-reply-actions\)\s*\{/
    );
  });

  it('lets user-run message actions receive clicks on hover', () => {
    expect(agentPageStyles).toMatch(
      /\.agent-home-run-message:hover \.agent-home-reply-actions[\s\S]*?pointer-events\s*:\s*auto/
    );
    expect(agentPageStyles).toMatch(
      /\.agent-home-run-message:focus-within \.agent-home-reply-actions[\s\S]*?pointer-events\s*:\s*auto/
    );
  });

  it('renders live run failures as ordinary assistant text, not a banner', () => {
    const errorRule = getRule('.agent-home-assistant-error');

    expect(errorRule).toMatch(/background\s*:\s*transparent/);
    expect(errorRule).not.toMatch(/width\s*:\s*min\(100%,\s*560px\)/);
    expect(errorRule).not.toMatch(/color\s*:\s*var\(--app-error/);
  });
});

describe('AgentPage compact conversation layout', () => {
  it('reserves document space around the whole conversation, without placing the preview beyond its grid', () => {
    expect(agentPageStyles).not.toContain('.office-preview-surface.is-docked');
    expect(documentLayoutStyles).toMatch(
      /\.agent-document-conversation\s*\{[^}]*container:\s*app-content \/ inline-size/s
    );
    expect(documentLayoutStyles).toMatch(
      /\.agent-document-conversation\s*\{[^}]*contain:\s*layout/s
    );
    expect(documentLayoutStyles).not.toContain('grid-column: -1');
    expect(documentLayoutStyles).not.toMatch(/(?:position:\s*fixed|translateX|margin-right)/);
  });
  it('centers the conversation at a reading width while leaving document workspaces uncapped', () => {
    const pageRule = getRule('.agent-home-page');
    const innerRule = getRule('.agent-home-main-inner');
    const conversationRule = getRule(
      '.agent-home-main-inner:not(.agent-home-main-inner-artifacts):not(.agent-home-main-inner-members):not(:has(> .agent-home-workspace-pane)):not(:has(> .agent-home-artifact-explorer)):not(:has(> .collaboration-member-workspace)):not(:has(> .agent-home-matter-workspace))'
    );
    const membersRule = getRule('.agent-home-main-inner-artifacts, .agent-home-main-inner-members');

    expect(innerRule).toMatch(/width\s*:\s*100%/);
    expect(innerRule).not.toMatch(/max-width\s*:/);
    expect(conversationRule).toMatch(
      /max-width\s*:\s*calc\(var\(--agent-home-conversation-max\)\s*\+\s*2\s*\*\s*var\(--agent-home-content-gutter\)\)/
    );
    expect(conversationRule).toMatch(/margin-inline\s*:\s*auto/);
    expect(membersRule).toMatch(/max-width\s*:\s*none/);
    expect(pageRule).toMatch(
      /--agent-home-content-gutter\s*:\s*clamp\(1\.5rem,\s*2\.2vw,\s*2\.25rem\)/
    );
    expect(innerRule).toMatch(
      /padding:\s*1\.75rem\s*var\(--agent-home-content-gutter\)\s*1\.125rem/
    );
  });

  it('lets the active run fill the conversation column so the composer stays at the bottom', () => {
    const workspaceRule = getRule('.agent-home-continuous-workspace');
    const runShellRule = getRule('.agent-home-run-shell');

    expect(workspaceRule).toMatch(/grid-template-rows\s*:\s*minmax\(0,\s*1fr\)/);
    expect(runShellRule).toMatch(/display\s*:\s*flex/);
    expect(runShellRule).toMatch(/flex\s*:\s*1\s*1\s*auto/);
    expect(runShellRule).toMatch(/flex-direction\s*:\s*column/);
    expect(runShellRule).toMatch(/min-height\s*:\s*0/);
    expect(runShellRule).toMatch(/width\s*:\s*100%/);
  });

  it('keeps the landing content reachable when the six quick actions overflow a narrow viewport', () => {
    const narrowLanding = getFirstContainerBlock('app-content (max-width: 47.5rem)');

    expect(narrowLanding).toMatch(/\.agent-home-empty\s*\{[^}]*align-content:\s*start/s);
    expect(narrowLanding).toMatch(/\.agent-home-quick-grid\s*\{[^}]*grid-template-columns:\s*1fr/s);
  });

  it('keeps the small-screen composer pinned so streamed messages scroll in place', () => {
    const compactLayout = getFirstContainerBlock('app-content (max-width: 45rem)');

    expect(compactLayout).toMatch(/\.agent-home-page\s*\{[^}]*overflow:\s*hidden/s);
    expect(compactLayout).not.toMatch(/\.agent-home-page\s*\{[^}]*overflow-y:\s*auto/s);
    expect(compactLayout).toMatch(/\.agent-home-main\s*\{[^}]*overflow:\s*hidden/s);
    expect(compactLayout).not.toMatch(/\.agent-home-main\s*\{[^}]*overflow:\s*visible/s);
    expect(compactLayout).toMatch(/\.agent-home-main-inner\s*\{[^}]*min-height:\s*0/s);
    expect(compactLayout).not.toMatch(/min-height:\s*calc\(\s*100dvh/);
  });

  it('keeps the workspace shell viewport-bounded so the conversation column can fill it', () => {
    expect(workspaceShellStyles).toMatch(
      /\.app-header-shell\.app-site-shell\.app-site-shell-workspace\s*\{[^}]*overflow:\s*hidden/s
    );
    expect(workspaceShellStyles).toMatch(
      /\.app-header-shell\.app-site-shell-workspace\s+\.app-site-content-workspace\s*\{[^}]*overflow:\s*hidden/s
    );
  });
});

describe('AgentPage execution rail layout', () => {
  it('gives the tab body a bounded independent vertical scroller', () => {
    const tabsRule = getRule('.agent-home-status .ant-tabs');
    const contentRule = getRule('.agent-home-status .ant-tabs-body-holder');

    expect(tabsRule).toMatch(/min-height\s*:\s*0/);
    expect(contentRule).toMatch(/min-height\s*:\s*0/);
    expect(contentRule).toMatch(/overflow-y\s*:\s*auto/);
    expect(contentRule).toMatch(/overscroll-behavior-y\s*:\s*contain/);
  });

  it('lays collaborators out as one vertical member list', () => {
    const listRule = getRule('.agent-home-participant-list');
    const rowRule = getRule('.agent-home-participant-identity');

    expect(listRule).toMatch(/flex-direction\s*:\s*column/);
    expect(listRule).toMatch(/overflow-x\s*:\s*hidden/);
    expect(rowRule).toMatch(/width\s*:\s*100%/);
  });

  it('gives memory a full-width document workspace', () => {
    expect(agentPageStyles).toMatch(
      /\.agent-home-artifact-explorer\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s
    );
    expect(agentPageStyles).not.toMatch(/\.agent-home-continuous-workspace\.is-artifacts-open/);
    expect(agentPageStyles).not.toMatch(/\.agent-home-artifact-rail/);
    expect(agentPageStyles).toMatch(
      /\.agent-home-memory-workspace\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s
    );
    const usageModalPanel = getRule('.agent-home-usage-modal .agent-home-usage-panel');
    expect(usageModalPanel).toMatch(/box-shadow:\s*none/);
    expect(usageModalPanel).toMatch(/max-height:\s*none/);
  });

  it('keeps collaborators as a dedicated rail section without a disclosure', () => {
    const sectionRule = getRule('.agent-home-collaborators');

    expect(sectionRule).not.toMatch(/display\s*:\s*none/);
    expect(sectionRule).not.toMatch(/cursor\s*:\s*pointer/);
  });
});

describe('AgentPage collaboration header compact inset', () => {
  it('clears the floating deck-home nav toggle on small screens', () => {
    expect(getRule('.agent-home-collaboration-header-top')).toMatch(
      /padding-left:\s*var\(--app-deck-home-nav-inset,\s*0px\)/
    );
  });
});

describe('collaboration user message chrome', () => {
  const transcriptStyles = readFileSync(
    resolve(__dirname, 'CollaborationTranscriptCards.css'),
    'utf8'
  );

  it('keeps user bubbles compact and their actions clickable', () => {
    expect(transcriptStyles).toMatch(
      /\.collaboration-experience-active \.agent-home-user-message \.agent-home-user-reply\s*\{[^}]*padding\s*:\s*6px 12px/s
    );
    expect(transcriptStyles).toMatch(
      /\.collaboration-experience-active \.agent-home-reply-actions\s*\{[^}]*pointer-events\s*:\s*auto/s
    );
    expect(transcriptStyles).toMatch(
      /\.collaboration-experience-active \.agent-home-user-message \.agent-home-reply-actions\s*\{[^}]*opacity\s*:\s*1/s
    );
    expect(transcriptStyles).toMatch(
      /\.collaboration-experience-active \.agent-home-user-message \.agent-home-user-reply\s*\{[^}]*background\s*:\s*color-mix\(in srgb, var\(--coll-accent\)/s
    );
    expect(transcriptStyles).not.toMatch(/#efe7f9|#57816d|#8661b5/i);
    expect(transcriptStyles).toMatch(
      /\.collaboration-event-status\.is-success\s*\{\s*color:\s*var\(--tlaic-color-success/s
    );
  });
});
