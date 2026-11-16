import { ArrowRight } from 'lucide-react';
import { ListRow } from '@keeco/components/advanced/PageSkeletons';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { EnterpriseResourceMark } from '@keeco/components/basic/EnterpriseResourceMark';
import { useId } from 'react';
import pitchCover from './assets/template-covers/pitch.jpg';
import reportCover from './assets/template-covers/special-report.jpg';
import weeklyCover from './assets/template-covers/weekly.jpg';
import './TemplateGallery.css';

// Each swatch is part of its cover artwork, including when the app uses dark mode.
const pitch = { image: pitchCover, ink: '#ffffff', paper: '#243c85' }; // token-exempt: Figma pitch cover
const report = { image: reportCover, ink: '#6c3222', paper: '#f4decb' }; // token-exempt: Figma report cover
const weekly = { image: weeklyCover, ink: '#184e3c', paper: '#d9ebdf' }; // token-exempt: Figma weekly cover
const covers = new Map([
  ['builtin.office.template.pitch.pptx', pitch],
  ['builtin.office.template.special-report.pptx', report],
  ['builtin.office.template.weekly.pptx', weekly]
]);

export interface TemplatePalette {
  ink: string;
  paper: string;
  accent: string;
}

interface TemplateGalleryCardProps {
  id: string;
  name: string;
  format: string;
  builtinKey?: string;
  palette?: TemplatePalette;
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
  builtinKey,
  palette,
  label,
  source,
  enterprise,
  detail,
  status,
  onOpen
}: TemplateGalleryCardProps) {
  const cover = builtinKey ? covers.get(builtinKey) : undefined;
  const metaId = useId();
  const meta = (
    <span className="template-card-meta" id={metaId}>
      {enterprise && <EnterpriseResourceMark />}
      <span>
        {source}
        {detail && ` · ${detail}`}
      </span>
      {status && <span className="template-card-status">{status}</span>}
    </span>
  );
  return (
    <ListRow
      className="template-gallery-card"
      data-cover={cover ? true : undefined}
      data-template-id={id}
      aria-label={label}
      aria-describedby={metaId}
      onOpen={onOpen}
    >
      {cover ? (
        <>
          <div
            className="template-cover"
            style={{
              backgroundImage: `url("${cover.image}")`,
              backgroundColor: cover.paper,
              color: cover.ink
            }}
          >
            <span className="template-cover-format">{format.toUpperCase()}</span>
            <strong>{name}</strong>
          </div>
          <div className="template-cover-footer">
            {meta}
            <ArrowRight size={16} aria-hidden="true" />
          </div>
        </>
      ) : (
        <>
          {palette ? (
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
            {meta}
          </div>
        </>
      )}
    </ListRow>
  );
}
