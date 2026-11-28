import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatProcessGroup } from '../../src/client/components/advanced/conversation/dsh/ChatProcessGroup';
import HostToolRow from '../../src/client/app/session/dsh/HostToolRow';
import { ToolBody } from '../../src/client/app/session/dsh/ToolBody';
import ConversationProcessFlow from '../../src/client/app/session/ConversationProcessFlow';
import { ChangeFileChips } from '../../src/client/app/session/ChangeFileChips';
import type { TimelineEntry } from '../../src/client/app/session/timelinePresentation';
import { setupI18n } from '../../src/client/shared/i18n';
import '../../src/client/components/basic/foundations.css';
import '../../src/client/app/session/tool-presentation/tool.css';

const command = 'cd ' + 'project/backend/src/'.repeat(25) + ' && printf ready';
const documentName = '旧站台的灯亮了 · 长文演示.docx';

function DocumentRows() {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  return (
    <section aria-label="文档调用">
      <ChatProcessGroup
        grouped
        groupKey="document"
        disclosureKey="document"
        closed
        visible
        activity="edit"
        label="操作组：已修改 1 文件"
        title="已修改 1 文件"
        collapsedDetail={<ChangeFileChips files={[{ path: documentName, name: documentName }]} />}
      >
        <div className="sess-tool-call" data-file-result>
          <HostToolRow
            grouped
            label="编辑文档"
            title="编辑文档"
            category="document"
            permissionNotice="本次调用的审批已通过。"
            running={false}
            open={open}
            onToggle={() => setOpen(!open)}
            fileLink={
              <button
                type="button"
                className="sess-tool-file-link"
                onClick={() => setPreview(true)}
              >
                <span>{documentName}</span>
              </button>
            }
          />
          {open && <p>文档回执</p>}
          {preview && <p>已打开文档预览</p>}
        </div>
        <HostToolRow
          grouped
          label="导出文档，已完成"
          title="导出文档"
          category="export"
          status="已完成"
          running={false}
          open={false}
          onToggle={() => undefined}
        />
      </ChatProcessGroup>
    </section>
  );
}

const operations: TimelineEntry[] = [
  ['browser.open', '打开网页', '浏览器'],
  ['klein.compile', '编译项目', 'Klein'],
  ['app.example.custom', '插件操作', 'Example']
].map(([tool, operation, provider], index) => ({
  kind: 'item',
  item: {
    itemId: `operation:${index}`,
    parentItemId: null,
    sessionId: 'browser-summary',
    revision: 1,
    throughCursor: '1',
    audience: 'members',
    kind: 'call',
    payload: {
      tool,
      name: operation,
      status: 'succeeded',
      toolDisplay: { provider, operation },
      ...(index === 0
        ? {
            toolActivity: 'webOpen',
            receipt: {
              output: {
                opened: true,
                navigation: { url: 'https://example.test' },
                observation: { parts: [{ mode: 'dom', nodes: [{ role: 'heading' }] }] }
              }
            }
          }
        : {})
    }
  }
}));

function OperationSummary() {
  return (
    <section aria-label="混合工具调用">
      <ConversationProcessFlow
        sessionId="browser-summary"
        entries={operations}
        settled
        open
        renderEntry={(entry) =>
          entry.kind === 'item' && <p>{(entry.item.payload as { name: string }).name}</p>
        }
        urgent={() => false}
        parallelGroup={() => undefined}
      />
    </section>
  );
}

function ToolRows() {
  const [open, setOpen] = useState(false);
  return (
    <ChatProcessGroup
      grouped
      groupKey="commands"
      disclosureKey="commands"
      closed
      visible
      activity="commands"
      label="操作组：已执行 2 命令"
      title="已执行 2 命令"
    >
      <div className="sess-tool-call">
        <HostToolRow
          grouped
          label="已执行长命令"
          title="已执行"
          category="command"
          subject={command}
          permissionNotice="本次调用的审批已通过。"
          running={false}
          open={open}
          onToggle={() => setOpen(!open)}
        />
        {open && (
          <ToolBody structured={false} input={<pre>{command}</pre>}>
            <pre>{'output-without-breaks'.repeat(100)}</pre>
          </ToolBody>
        )}
      </div>
      <HostToolRow
        grouped
        label="已执行短命令"
        title="已执行"
        category="command"
        subject="pwd"
        permissionNotice="本次调用的审批已通过。"
        running={false}
        open={false}
        onToggle={() => undefined}
      />
    </ChatProcessGroup>
  );
}

function RunningRows() {
  return (
    <section aria-label="正在执行的指令">
      <p>助手正文</p>
      {[
        { title: '编写文档', category: 'document' },
        { title: '执行命令', category: 'command' },
        { title: '打开网页', category: 'web' }
      ].map(({ title, category }) => (
        <ChatProcessGroup
          key={title}
          grouped={false}
          inlineSingle
          groupKey={title}
          disclosureKey={title}
          closed={false}
          visible
          activity="tools"
          title={title}
          label={title}
          trailing={category === 'command' ? <span data-live-indicator>8 秒</span> : undefined}
        >
          <div data-process-item-id={title}>
            <HostToolRow
              label={title}
              category={category}
              running
              open={false}
              onToggle={() => undefined}
              fileLink={
                category === 'document' ? (
                  <button type="button" className="sess-tool-file-link">
                    {documentName}
                  </button>
                ) : undefined
              }
            />
          </div>
        </ChatProcessGroup>
      ))}
    </section>
  );
}

setupI18n('zh-CN');
createRoot(document.getElementById('root')!).render(
  <>
    <section aria-label="命令调用">
      <ToolRows />
    </section>
    <OperationSummary />
    <DocumentRows />
    <RunningRows />
  </>
);
