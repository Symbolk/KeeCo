import { useEffect, useState } from 'react';
import { invokeOffice, type OfficeDocument, type XlsxSheet } from '../api/office';
import { sheetWindowCovers } from './officeSheetWindow';

export function useOfficeSheetWindow(
  document: OfficeDocument | undefined,
  sheet: XlsxSheet | undefined,
  row: number,
  column: number,
  rows: number,
  columns: number
) {
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; sheet?: XlsxSheet; error?: string }>();
  const key = JSON.stringify([
    document?.documentId,
    document?.version,
    document?.digest,
    sheet?.sheetId,
    row,
    column
  ]);
  const covered = Boolean(
    sheet &&
    sheetWindowCovers(
      sheet,
      Boolean(document?.result?.inspect?.partial),
      row,
      column,
      rows,
      columns
    )
  );
  useEffect(() => {
    if (!document || !sheet || covered) return;
    if (sheet.editable === false) {
      setLoaded({
        key,
        error:
          sheet.readOnlyReason ||
          (sheet.readOnlyCode === 'sparse_range_exceeded'
            ? '该稀疏工作表超出当前安全编辑范围，原件保留；请拆分后编辑。'
            : '此工作表当前只读，原文件保留。')
      });
      return;
    }
    let active = true;
    setLoaded({ key });
    void invokeOffice('inspect', {
      documentId: document.documentId,
      target: {
        sheetId: sheet.sheetId,
        rowStart: row,
        columnStart: column,
        rowCount: Math.min(50, 1048577 - row),
        columnCount: Math.min(20, 16385 - column)
      }
    })
      .then(async (received) => {
        if (!active) return;
        const result =
          received.version < document.version
            ? await invokeOffice('inspect', {
                documentId: document.documentId,
                target: {
                  sheetId: sheet.sheetId,
                  rowStart: row,
                  columnStart: column,
                  rowCount: Math.min(50, 1048577 - row),
                  columnCount: Math.min(20, 16385 - column)
                }
              })
            : received;
        if (!active) return;
        if (result.version < document.version) throw new Error('此区域暂未载入，请重试。');
        if (result.documentId !== document.documentId) throw new Error('未能读取此工作簿');
        const next = result.result?.inspect?.sheets?.find((item) => item.sheetId === sheet.sheetId);
        if (!next || !sheetWindowCovers(next, true, row, column, rows, columns)) {
          throw new Error('当前区域未完整加载，请重试。');
        }
        setLoaded({ key, sheet: next });
        if (result.version > document.version)
          window.dispatchEvent(
            new CustomEvent('office-document-updated', {
              detail: { documentId: document.documentId, version: result.version }
            })
          );
      })
      .catch((error: unknown) => {
        if (active)
          setLoaded({
            key,
            error: error instanceof Error ? error.message : '当前区域加载失败，请重试。'
          });
      });
    return () => {
      active = false;
    };
  }, [
    document?.documentId,
    document?.version,
    document?.digest,
    sheet?.sheetId,
    sheet?.editable,
    sheet?.readOnlyReason,
    sheet?.readOnlyCode,
    row,
    column,
    rows,
    columns,
    covered,
    key,
    retry
  ]);
  const current = loaded?.key === key ? loaded : undefined;
  return {
    sheet: covered ? sheet : current?.sheet,
    loading: !covered && !current?.sheet && !current?.error,
    error: covered ? undefined : current?.error,
    retry: () => setRetry((value) => value + 1)
  };
}
