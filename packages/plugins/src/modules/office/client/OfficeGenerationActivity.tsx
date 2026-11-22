import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState } from 'react';
import { useOfficePreview } from '@keeco/plugins/documents/client';
import { invokeOffice } from '@keeco/plugins/documents/client/api/office';
import { OfficeGenerationProgress } from '@keeco/plugins/documents/client/OfficeGenerationProgress';
import {
  officeGenerationReceipt,
  officeGenerationReference,
  officeLatestGenerationPage
} from '@keeco/plugins/documents/client/officeGeneration';

export function OfficeGenerationActivity({
  output,
  running,
  failed,
  nextPage = false
}: {
  output: unknown;
  running?: boolean;
  failed?: boolean;
  nextPage?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const direct = officeGenerationReceipt(output);
  const reference = officeGenerationReference(output);
  const [loaded, setLoaded] = useState<ReturnType<typeof officeGenerationReceipt>>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const documentId = direct?.documentId ?? reference?.documentId;
  const changed = direct?.version ?? reference?.version;
  const key = documentId ? `${documentId}:${changed ?? ''}` : '';
  const { openOfficePreview, focusOfficeSelection } = useOfficePreview();
  useEffect(() => {
    if (!documentId) return;
    let active = true;
    setError(false);
    let reading = false;
    let readAgain = false;
    const readCurrent = () => {
      if (!active) return;
      if (reading) {
        readAgain = true;
        return;
      }
      reading = true;
      void invokeOffice('inspect', { documentId })
        .then((view) => {
          const receipt = officeGenerationReceipt(view);
          if (!receipt || receipt.documentId !== documentId) throw new Error('generation_missing');
          if (active) {
            setLoaded(receipt);
            setError(false);
          }
        })
        .catch(() => {
          if (active) setError(true);
        })
        .finally(() => {
          reading = false;
          if (readAgain) {
            readAgain = false;
            readCurrent();
          }
        });
    };
    readCurrent();
    const refresh = (event: Event) => {
      const detail = (event as CustomEvent<{ documentId?: string; version?: number }>).detail;
      if (detail?.documentId === documentId && !(reading && detail.version === changed))
        readCurrent();
    };
    window.addEventListener('office-document-updated', refresh);
    return () => {
      active = false;
      window.removeEventListener('office-document-updated', refresh);
    };
  }, [key, retry]);
  const receipt =
    loaded?.documentId === documentId &&
    (!direct || (loaded?.version ?? 0) >= (direct.version ?? 0))
      ? loaded
      : direct;
  useEffect(() => {
    if (documentId)
      window.dispatchEvent(
        new CustomEvent('office-document-updated', { detail: { documentId, version: changed } })
      );
  }, [documentId, changed]);
  if (!receipt)
    return reference ? (
      <section className="office-generation" aria-label={interfaceCopy('逐页生成过程')}>
        <header>
          <strong>{reference.title}</strong>
          <span>
            {reference.completedPages} / {reference.totalPages}
          </span>
        </header>
        <StatusNotice
          as="p"
          tone={error ? 'warning' : 'loading'}
          className="office-generation-status"
          role="status"
        >
          {error ? interfaceCopy('暂时无法读取文档大纲。') : interfaceCopy('正在读取文档大纲…')}
        </StatusNotice>
        {error ? (
          <ControlButton
            className="office-generation-retry"
            htmlType="button"
            onClick={() => setRetry((value) => value + 1)}
          >
            {interfaceCopy('重新读取')}
          </ControlButton>
        ) : null}
      </section>
    ) : null;
  const latestPage = officeLatestGenerationPage(receipt.generation);
  const activePageIndex = nextPage
    ? receipt.generation.completedPages < receipt.generation.pages.length
      ? receipt.generation.completedPages + 1
      : undefined
    : latestPage
      ? latestPage.index + 1
      : undefined;
  return (
    <OfficeGenerationProgress
      generation={receipt.generation}
      pageIndex={activePageIndex}
      running={running}
      failed={failed}
      onOpenPage={(page, index) => {
        openOfficePreview({ documentId: receipt.documentId, name: receipt.name });
        if (receipt.version !== undefined && receipt.digest)
          focusOfficeSelection({
            documentId: receipt.documentId,
            name: receipt.name,
            version: receipt.version,
            digest: receipt.digest,
            format: receipt.generation.format,
            slideId: page.slideId,
            blockId: page.blockId,
            sheetId: page.sheetId,
            label: interfaceCopy('第 {{v0}} 页 · {{v1}}', { v0: index + 1, v1: page.title })
          });
      }}
    />
  );
}
