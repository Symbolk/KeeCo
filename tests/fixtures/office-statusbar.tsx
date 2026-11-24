import { createRoot } from 'react-dom/client';
import { App } from '../../src/client/components/basic';
import { setupI18n } from '../../src/client/shared/i18n';
import { OfficeDocumentEditor } from '../../packages/plugins/src/modules/office/client/OfficeDocumentEditor';

void setupI18n('zh-CN');

createRoot(document.getElementById('root')!).render(
  <App>
    <div className="files-workbench files-workbench-with-navigation">
      <div className="files-workbench-content">
        <div className="workspace-tabs-slot">
          <aside className="sess-tabs">
            <div className="sess-tab-panel sess-tab-document">
              <OfficeDocumentEditor
                documentId="statusbar-deck"
                name="状态栏.pptx"
                docked
                onClose={() => {}}
              />
            </div>
          </aside>
        </div>
      </div>
    </div>
  </App>
);
