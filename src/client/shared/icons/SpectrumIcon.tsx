import { forwardRef } from 'react';
import type { LucideIcon, LucideProps } from 'lucide-react';
import { spectrumArtwork, type SpectrumIconName } from '../assets/spectrum';
import './SpectrumIcon.css';

export type { SpectrumIconName } from '../assets/spectrum';

/** Navigation glyphs use their optical inset. Standalone marks can fit the artwork to their slot. */
export const SpectrumIcon = forwardRef<
  SVGSVGElement,
  LucideProps & { name: SpectrumIconName; fitArtwork?: boolean }
>(function SpectrumIcon(
  { name, size = 24, fitArtwork = false, className, children, ...props },
  ref
) {
  const variants = [...spectrumArtwork[name]].sort((a, b) => a.size - b.size);
  const requested = Number(size) || 24;
  const artwork =
    variants.find((item) => item.size === requested) ??
    variants.find((item) => item.size >= requested) ??
    variants[variants.length - 1]!;
  return (
    <svg
      {...props}
      ref={ref}
      className={['keeco-spectrum-icon', className].filter(Boolean).join(' ')}
      width={size}
      height={size}
      viewBox={
        fitArtwork
          ? [artwork.x, artwork.y, artwork.width, artwork.height].join(' ')
          : `0 0 ${artwork.size} ${artwork.size}`
      }
      fill="none"
      aria-hidden="true"
      focusable="false"
      data-spectrum-icon={name}
    >
      <image
        href={artwork.src}
        x={artwork.x}
        y={artwork.y}
        width={artwork.width}
        height={artwork.height}
      />
      {children}
    </svg>
  );
});

/** Catalogs keep the same icon component contract as existing action glyphs. */
function glyph(name: SpectrumIconName): LucideIcon {
  const Icon = forwardRef<SVGSVGElement, LucideProps>((props, ref) => (
    <SpectrumIcon {...props} name={name} ref={ref} />
  ));
  Icon.displayName = `Spectrum(${name})`;
  return Icon;
}

export const spectrumIcons = {
  home: glyph('home'),
  chat: glyph('chat'),
  project: glyph('project'),
  task: glyph('task'),
  calendar: glyph('calendar'),
  favorite: glyph('favorite'),
  agent: glyph('agent'),
  model: glyph('model'),
  skill: glyph('skill'),
  workflow: glyph('workflow'),
  plugin: glyph('plugin'),
  memory: glyph('memory'),
  menu: glyph('menu'),
  folder: glyph('folder'),
  document: glyph('document'),
  knowledge: glyph('knowledge'),
  connection: glyph('connection'),
  desktop: glyph('desktop'),
  mobile: glyph('mobile'),
  cloud: glyph('cloud'),
  database: glyph('database'),
  profile: glyph('profile'),
  team: glyph('team'),
  workspace: glyph('workspace'),
  notification: glyph('notification'),
  billing: glyph('billing'),
  settings: glyph('settings'),
  key: glyph('key'),
  audit: glyph('audit'),
  browser: glyph('browser'),
  computer: glyph('computer-control'),
  whiteboard: glyph('whiteboard'),
  meeting: glyph('meeting'),
  office: glyph('office'),
  directory: glyph('directory'),
  mcp: glyph('mcp'),
  acp: glyph('acp'),
  application: glyph('agent-package'),
  webpage: glyph('webpage'),
  bookmark: glyph('bookmark'),
  dataset: glyph('dataset'),
  template: glyph('template'),
  collection: glyph('collection'),
  meetingNotes: glyph('meeting-notes'),
  chart: glyph('chart'),
  convert: glyph('convert'),
  shield: glyph('shield'),
  lock: glyph('lock'),
  search: glyph('search'),
  history: glyph('history'),
  run: glyph('run')
};
