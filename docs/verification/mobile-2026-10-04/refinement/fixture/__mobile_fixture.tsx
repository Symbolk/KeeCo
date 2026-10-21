// Temporary visual test harness: real timeline/composer, local sample data only.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App, ConfigProvider, Layout } from 'antd';
import { ArrowLeft, PanelLeft, LayoutGrid } from 'lucide-react';
import { createPortal } from 'react-dom';
import { ApplicationTitlebar } from './shared/ui/ApplicationTitlebar';
import { AgentInputComposer } from './shared/ui/AgentInputComposer';
import SessionTimeline from './app/session/SessionTimeline';
import { initialSessionViewState, sessionViewReducer } from './app/session/sessionReducer';
import { useCompactViewport } from './shared/hooks/useCompactViewport';
import { useMobileViewport } from './shared/hooks/useMobileViewport';
import './app/shells/AppFoundation.css';
import './app/shells/AppWorkspace.css';
import './app/shells/AppConsoleNavigation.css';
import './app/pages/AgentDocumentLayout.css';
import './app/session/session.css';
import './app/workspace/DesktopWorkspace.css';
import './app/workspace/MobileWorkspace.css';
const items = Array.from({ length: 12 }, (_, i) => ({
  itemId: `sample-${i}`,
  sessionId: 'local-sample',
  kind: i % 2 ? ('agent_message' as const) : ('user_message' as const),
  parentItemId: null,
  revision: 1,
  throughCursor: String(i),
  audience: 'members' as const,
  payload: {
    text:
      i % 2
        ? '可以从三个方面推进。\n\n### 本周的重点\n\n1. 梳理目标和依赖，先完成最重要的部分。\n2. 保留必要的讨论时间，及时记录结果。\n3. 周五回顾进度，调整下一步计划。\n\n| 事项 | 优先级 |\n| --- | --- |\n| 完成移动端体验检查 | 高 |\n| 整理项目记录 | 中 |\n\n这是一条用于检查长消息、列表、表格和滚动区域的本地样例。'
        : '帮我梳理这周的工作计划，明确优先级。'
  }
}));
const state = sessionViewReducer(initialSessionViewState, {
  type: 'detailLoaded',
  detail: {
    session: {
      id: 'local-sample',
      title: '本周工作计划 · 本地布局样例',
      lifecycle: 'open',
      revision: 1,
      controlRevision: 0,
      policyRevision: 1,
      stopEpoch: 0,
      mainRunId: null,
      createdAt: '',
      updatedAt: ''
    },
    role: 'owner',
    liveRun: null,
    inputs: [],
    eventHead: 12
  },
  items
});
function Preview() {
  useMobileViewport(useCompactViewport());
  const [value, setValue] = useState('');
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  return (
    <div className="desktop-workspace has-active-window">
      <section className="desktop-application-window" style={{ inset: 0 }}>
        <ApplicationTitlebar
          name="会话"
          navigation={
            <button aria-label="返回">
              <ArrowLeft size={18} />
            </button>
          }
          toolbarRef={setToolbar}
          controls={
            <button aria-label="应用">
              <LayoutGrid size={18} />
            </button>
          }
        />
        {toolbar &&
          createPortal(
            <header className="sess-header">
              <button aria-label="历史">
                <PanelLeft size={18} />
              </button>
              <div className="sess-header-main">
                <h1>本周工作计划 · 本地样例</h1>
              </div>
            </header>,
            toolbar
          )}
        <div className="desktop-window-content">
          <Layout className="app-site-shell app-header-shell app-site-shell-in-window">
            <div className="app-site-body">
              <Layout.Content className="app-site-content app-site-content-workspace">
                <div className="sess-root">
                  <main className="sess-main">
                    <section className="agent-document-workspace sess-document-workspace">
                      <div className="sess-workspace agent-document-conversation">
                        <div className="sess-conversation">
                          <SessionTimeline
                            state={state}
                            draft={false}
                            onSurfaceApplied={() => {}}
                          />
                          <div className="sess-composer-wrap">
                            <div className="sess-composer">
                              <AgentInputComposer
                                value={value}
                                onValueChange={setValue}
                                onSubmit={() => setValue('')}
                                placeholder="输入消息或任务…"
                                actionLayout="single"
                                models={[]}
                                permission="on_demand"
                                features={{ files: true, voice: true }}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </section>
                  </main>
                </div>
              </Layout.Content>
            </div>
          </Layout>
        </div>
      </section>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(
  <ConfigProvider>
    <App>
      <BrowserRouter>
        <Preview />
      </BrowserRouter>
    </App>
  </ConfigProvider>
);
