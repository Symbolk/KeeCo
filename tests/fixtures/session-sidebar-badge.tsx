import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { SidebarLink } from '../../src/client/components/advanced/SidebarNavigation';
import { NativeAgentBadge } from '../../src/client/app/permissions/NativeAgentBadge';
import { SessionHistoryLabel } from '../../src/client/app/session/SessionHistoryLabel';
import '../../src/client/app/session/session.css';
import '../../src/client/app/session/projects.css';
import '../../src/client/app/workspace/UnifiedWorkspace.css';

createRoot(document.getElementById('root')!).render(
  <MemoryRouter>
    <div className="unified-workspace sess-root">
      <aside className="sess-history" style={{ width: 280 }}>
        <div id="session-project-list">
          {[true, false].map((project) => (
            <div className={project ? 'sess-project-children' : undefined} key={String(project)}>
              <section className="sess-history-group">
                <ul>
                  <li className="sess-history-row">
                    <SidebarLink to="/session/test" className="sess-history-entry">
                      <NativeAgentBadge iconOnly fallback="keeco" source={undefined} />
                      <SessionHistoryLabel
                        session={{ title: '测试会话标题用于检查徽标与文字间距' }}
                      />
                    </SidebarLink>
                  </li>
                </ul>
              </section>
            </div>
          ))}
        </div>
      </aside>
    </div>
  </MemoryRouter>
);
