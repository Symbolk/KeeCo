import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import './OfficePptRuler.css';

/** A horizontal ruler above the slide, in centimetres of the physical page.
 * It is a reading aid drawn in percentages of the slide width, so it tracks
 * the board as it resizes and never touches the file. */
export function OfficePptRuler({ widthEmu }: { widthEmu: number }) {
  // 1 cm = 360000 EMU.
  const centimetres = Math.max(1, Math.round(widthEmu / 360_000));
  return (
    <div className="office-ppt-ruler" role="img" aria-label={interfaceCopy('标尺')}>
      {Array.from({ length: centimetres + 1 }, (_, index) => (
        <span
          key={index}
          className={`office-ppt-ruler-tick${index % 5 === 0 ? ' is-major' : ''}`}
          style={{ left: `${(index / centimetres) * 100}%` }}
        >
          {index % 5 === 0 ? index : ''}
        </span>
      ))}
    </div>
  );
}
