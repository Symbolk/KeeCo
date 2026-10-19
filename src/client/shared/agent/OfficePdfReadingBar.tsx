import { useEffect, useState } from 'react';
import { Button } from '@keeco/components/basic';
import { TextInput } from '@keeco/components/basic/TextFields';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  PanelLeft,
  Minus,
  Plus
} from 'lucide-react';
import { OfficePendingCommand } from './OfficeToolbarChrome';

/** Reading controls belong below the page; changing pages never edits the PDF. */
export function OfficePdfReadingBar({
  page,
  count,
  scale,
  onPageChange
}: {
  page: number;
  count: number;
  scale?: number;
  onPageChange: (page: number) => void;
}) {
  const [address, setAddress] = useState(String(page));
  useEffect(() => setAddress(String(page)), [page]);
  return (
    <footer className="office-pdf-reading-bar" role="toolbar" aria-label="PDF 阅读导航">
      <OfficePendingCommand label="缩略图／目录" icon={PanelLeft} compact />
      <div className="office-pdf-page-navigation" role="group" aria-label="PDF 翻页">
        <Button
          type="text"
          size="small"
          aria-label="PDF 第一页"
          title="第一页"
          disabled={page <= 1}
          onClick={() => onPageChange(1)}
        >
          <ChevronsLeft size={14} />
        </Button>
        <Button
          type="text"
          size="small"
          aria-label="PDF 上一页"
          title="上一页"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft size={14} />
        </Button>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const requested = Number(address);
            if (Number.isInteger(requested) && requested >= 1 && requested <= count)
              onPageChange(requested);
            else setAddress(String(page));
          }}
        >
          <TextInput
            aria-label="PDF 页码"
            size="small"
            variant="borderless"
            value={address}
            inputMode="numeric"
            onChange={(event) => setAddress(event.target.value)}
            onBlur={() => setAddress(String(page))}
          />
          <span aria-label={`共 ${count} 页`}>/ {count}</span>
        </form>
        <Button
          type="text"
          size="small"
          aria-label="PDF 下一页"
          title="下一页"
          disabled={page >= count}
          onClick={() => onPageChange(page + 1)}
        >
          <ChevronRight size={14} />
        </Button>
        <Button
          type="text"
          size="small"
          aria-label="PDF 最后一页"
          title="最后一页"
          disabled={page >= count}
          onClick={() => onPageChange(count)}
        >
          <ChevronsRight size={14} />
        </Button>
      </div>
      <div className="office-pdf-reading-zoom" role="group" aria-label="PDF 显示比例">
        <OfficePendingCommand label="PDF 缩小" icon={Minus} compact />
        <span className="office-pdf-zoom-value" title="适应页面">
          {scale && Number.isFinite(scale) ? `${Math.round(scale * 100)}%` : '适应页面'}
        </span>
        <OfficePendingCommand label="PDF 放大" icon={Plus} compact />
      </div>
    </footer>
  );
}
