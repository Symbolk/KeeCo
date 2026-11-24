import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { OfficeDocument } from '../../src/client/shared/api/types/office';
import { setupI18n } from '../../src/client/shared/i18n';
import { OfficeSheetEditor } from '../../packages/plugins/src/modules/office/client/OfficeStructuredEditors';
import type { OfficeSession } from '../../packages/plugins/src/modules/office/client/useOfficeSession';
import { OfficeViewActive } from '../../packages/plugins/src/modules/office/client/officeViewState';

void setupI18n('zh-CN');

function OfficeSheetWidthFixture() {
  const [sheetDocument, setDocument] = useState<OfficeDocument>({
    documentId: 'sheet-width',
    version: 1,
    digest: 'sheet-width-1',
    format: 'xlsx',
    result: {
      inspect: {
        kind: 'xlsx',
        partial: true,
        sheets: [
          {
            sheetId: 's1',
            name: 'Sheet1',
            rowCount: 50,
            columnCount: 20,
            cells: [{ cell: 'B2', value: '', format: { border: 'thin' } }],
            columnWidths: { A: 8.54 },
            window: { rowStart: 1, columnStart: 1, rowCount: 50, columnCount: 20 }
          }
        ]
      }
    }
  });
  const session = {
    document: sheetDocument,
    capabilities: { formatCapabilities: [{ format: 'xlsx', commands: ['setColumnWidth'] }] },
    busy: '',
    conflict: false,
    uncertain: false,
    awaitingRefresh: false,
    dirty: false,
    staged: {},
    values: {},
    stage: () => {},
    run: async (_operation: string, extra: { commands?: Array<Record<string, unknown>> }) => {
      const command = extra.commands?.find((item) => item.type === 'setColumnWidth');
      if (typeof command?.width !== 'number') return false;
      setDocument((current) => ({
        ...current,
        version: current.version + 1,
        digest: `sheet-width-${current.version + 1}`,
        result: {
          inspect: {
            kind: 'xlsx',
            partial: true,
            sheets: [
              {
                ...current.result?.inspect?.sheets?.[0],
                columnWidths: { A: command.width }
              }
            ]
          }
        }
      }));
      return true;
    }
  } as unknown as OfficeSession;

  return (
    <OfficeViewActive.Provider value={true}>
      <OfficeSheetEditor session={session} onSelection={() => {}} />
    </OfficeViewActive.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<OfficeSheetWidthFixture />);
