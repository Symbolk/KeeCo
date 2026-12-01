import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import './OfficeWordRuler.css';

/** A horizontal ruler aligned with the page's text column. Ticks are drawn in
 * CSS pixels from the point-based page geometry, so the scale follows zoom. */
export function OfficeWordRuler({
  widthPt,
  marginLeftPt,
  marginRightPt
}: {
  widthPt: number;
  marginLeftPt: number;
  marginRightPt: number;
}) {
  // 1pt = 1/72in; the paper renders at 96 CSS px per inch.
  const px = (pt: number) => (pt * 96) / 72;
  const width = px(widthPt);
  const left = px(marginLeftPt);
  const right = px(marginRightPt);
  const usable = Math.max(0, width - left - right);
  const tickCount = Math.max(0, Math.floor(usable / px(28.35))); // 1cm ticks
  return (
    <div
      className="office-word-ruler"
      role="img"
      aria-label={interfaceCopy('标尺')}
      style={{ width: `${width}px` }}
    >
      <div className="office-word-ruler-margin" style={{ width: `${left}px` }} />
      <div className="office-word-ruler-track" style={{ width: `${usable}px` }}>
        {Array.from({ length: tickCount + 1 }, (_, index) => (
          <span
            key={index}
            className={`office-word-ruler-tick${index % 5 === 0 ? ' is-major' : ''}`}
            style={{ left: `${index * px(28.35)}px` }}
          >
            {index % 5 === 0 ? index : ''}
          </span>
        ))}
      </div>
      <div className="office-word-ruler-margin" style={{ width: `${right}px` }} />
    </div>
  );
}
