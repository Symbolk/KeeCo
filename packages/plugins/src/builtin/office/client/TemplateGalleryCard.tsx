import { useId } from 'react';
import { ListRow } from '@keeco/components/advanced/PageSkeletons';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import './TemplateGallery.css';

const thumbnails = import.meta.glob<string>('./assets/template-thumbnails/*.{jpg,webp}', {
  eager: true,
  query: '?url',
  import: 'default'
});

/** A catalog revision can outlive the bundled file from which its thumbnail was rendered. */
export function templatePrintPages(builtinKey?: string, digest?: string): string[] {
  const file = /^builtin\.office\.template\.([a-z0-9-]+\.(?:docx|xlsx|pptx))$/.exec(
    builtinKey ?? ''
  )?.[1];
  const hash = /^sha256:([a-f0-9]{64})$/.exec(digest ?? '')?.[1];
  if (!file || !hash) return [];
  const extension = file.endsWith('.pptx') ? 'jpg' : 'webp';
  const base = `./assets/template-thumbnails/${file}.${hash}`;
  const pages: string[] = [];
  let url = thumbnails[`${base}.${extension}`];
  while (url) {
    pages.push(url);
    url = thumbnails[`${base}.page-${pages.length + 1}.${extension}`];
  }
  return pages;
}

export interface TemplatePalette {
  ink: string;
  paper: string;
  accent: string;
}

interface TemplateGalleryCardProps {
  id: string;
  name: string;
  format: string;
  thumbnail?: string;
  palette?: TemplatePalette;
  description?: string;
  label: string;
  source: string;
  enterprise: boolean;
  detail?: string;
  status?: string;
  onOpen: () => void;
}

export function TemplateGalleryCard({
  id,
  name,
  format,
  thumbnail,
  palette,
  description,
  label,
  source,
  enterprise,
  detail,
  status,
  onOpen
}: TemplateGalleryCardProps) {
  const copyId = useId();
  const metaId = useId();
  return (
    <ListRow
      className="template-gallery-card"
      data-preview={thumbnail ? format : undefined}
      data-template-id={id}
      aria-label={label}
      aria-describedby={[description && copyId, metaId].filter(Boolean).join(' ')}
      onOpen={onOpen}
    >
      {thumbnail ? (
        <img className="template-card-print" alt="" loading="lazy" src={thumbnail} />
      ) : palette ? (
        <span
          className="template-theme-sample"
          aria-hidden="true"
          style={{ backgroundColor: palette.paper, color: palette.ink }}
        >
          <span>Aa</span>
          <i style={{ backgroundColor: palette.accent }} />
        </span>
      ) : (
        <span className="template-file-mark" aria-hidden="true">
          <FileTypeIcon name={name} extension={format} size={48} />
        </span>
      )}
      <div className="template-card-info">
        <strong>{name}</strong>
        {description && (
          <span className="template-card-description" id={copyId}>
            {description}
          </span>
        )}
        <span className="template-card-meta" id={metaId}>
          {enterprise && <EnterpriseResourceMark />}
          <span>
            {source}
            {detail && ' · ' + detail}
          </span>
          {status && <span className="template-card-status">{status}</span>}
        </span>
      </div>
    </ListRow>
  );
}
