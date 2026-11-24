import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { OfficeDocument } from '../../src/client/shared/api/types/office';
import { setupI18n } from '../../src/client/shared/i18n';
import { OfficeSheetEditor } from '../../packages/plugins/src/modules/office/client/OfficeStructuredEditors';
import type { OfficeSession } from '../../packages/plugins/src/modules/office/client/useOfficeSession';
import { OfficeViewActive } from '../../packages/plugins/src/modules/office/client/officeViewState';

void setupI18n('zh-CN');

function OfficeSheetChartFixture() {
  const documents = window as unknown as {
    chartDocument: OfficeDocument;
    initialDocument: OfficeDocument;
  };
  const [sheetDocument, setDocument] = useState<OfficeDocument>(
    sessionStorage.getItem('charted') ? documents.chartDocument : documents.initialDocument
  );
  const session = {
    document: sheetDocument,
    capabilities: { formatCapabilities: [{ format: 'xlsx', commands: ['insertChart'] }] },
    busy: '',
    conflict: false,
    uncertain: false,
    awaitingRefresh: false,
    dirty: false,
    staged: {},
    values: {},
    stage: () => {},
    run: async (_operation: string, extra: { commands?: Array<Record<string, unknown>> }) => {
      const command = extra.commands?.[0];
      if (
        command?.type !== 'insertChart' ||
        command.range !== 'E11:F14' ||
        command.chartType !== 'column'
      )
        return false;
      sessionStorage.setItem('charted', 'true');
      setDocument(documents.chartDocument);
      return true;
    }
  } as unknown as OfficeSession;

  return (
    <OfficeViewActive.Provider value={true}>
      <OfficeSheetEditor session={session} onSelection={() => {}} />
    </OfficeViewActive.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<OfficeSheetChartFixture />);
