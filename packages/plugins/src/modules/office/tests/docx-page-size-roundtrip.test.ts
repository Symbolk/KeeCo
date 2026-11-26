import { describe, expect, it } from 'vitest';
import { DocxFormatEngine } from '../service/src/docx-format';

interface PageLayoutView extends Record<string, unknown> {
  pageSize?: string;
  orientation?: string;
  widthPt: number;
  heightPt: number;
}

function blankDocument() {
  const engine = new DocxFormatEngine();
  let document = (engine.create('页面', 'blank') as { document: Uint8Array }).document;
  const layout = () =>
    (engine.inspect(document).metadata as unknown as { pageLayout: PageLayoutView }).pageLayout;
  return {
    layout,
    apply: (commands: unknown[]) => {
      document = engine.apply(document, commands as never).document;
    }
  };
}

/** A3 is 29.7 x 41.99 cm; the dialog converts displayed centimetres to points. */
const centimetresToPoints = (value: number) => value / (2.54 / 72);

describe('Word paper size through the real docx engine', () => {
  it('applies explicit dimensions for a paper preset the engine has no name for', () => {
    const { layout, apply } = blankDocument();
    expect(layout().pageSize).toBe('A4');

    // The command OfficeWordPageSettings builds after choosing 纸张大小 A3.
    apply([
      {
        type: 'setPageLayout',
        pageLayout: {
          orientation: 'portrait',
          widthPt: centimetresToPoints(29.7),
          heightPt: centimetresToPoints(41.99),
          marginTopPt: 72,
          marginBottomPt: 72,
          marginLeftPt: 90,
          marginRightPt: 90,
          columns: 1
        }
      }
    ]);

    const page = layout();
    // Stored in twentieths of a point, so the inspected size rounds to 0.05 pt.
    expect(page.widthPt).toBeCloseTo(841.9, 0);
    expect(page.heightPt).toBeCloseTo(1190.3, 0);
    expect(page.pageSize).toBe('custom');
    expect(page.orientation).toBe('portrait');
  });

  it('still applies the named A4 and Letter sizes exactly', () => {
    const { layout, apply } = blankDocument();
    apply([{ type: 'setPageLayout', pageLayout: { pageSize: 'Letter' } }]);
    expect(layout().widthPt).toBeCloseTo(612, 1);
    expect(layout().heightPt).toBeCloseTo(792, 1);
    apply([{ type: 'setPageLayout', pageLayout: { pageSize: 'A4' } }]);
    expect(layout().widthPt).toBeCloseTo(595.3, 1);
    expect(layout().heightPt).toBeCloseTo(841.9, 1);
  });

  it('rejects ambiguous, incomplete or out-of-range dimensions instead of ignoring them', () => {
    const { apply } = blankDocument();
    for (const pageLayout of [
      { pageSize: 'A4', widthPt: 841.9, heightPt: 1190.3 },
      { widthPt: 841.9 },
      { heightPt: 1190.3 },
      { widthPt: 0, heightPt: 1190.3 },
      { widthPt: 841.9, heightPt: 2000 }
    ])
      expect(() => apply([{ type: 'setPageLayout', pageLayout }])).toThrow(
        /page layout values are invalid/
      );
  });
});
