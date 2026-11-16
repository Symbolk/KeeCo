/** Editable PowerPoint text frames and native tables on a point-based canvas. */
export const esc = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
export const emu = (n) => Math.round(n * 12700);

export function slideObjects(C) {
  let nextId = 2;
  function box(
    name,
    x,
    y,
    w,
    h,
    text = '',
    size = 20,
    color = C.ink,
    fill,
    bold = false,
    placeholder
  ) {
    const id = nextId++;
    const inset = fill && text ? emu(12) : 0;
    const paragraphs = text
      .split('\n')
      .map(
        (line) =>
          `<a:p><a:pPr><a:lnSpc><a:spcPct val="115000"/></a:lnSpc></a:pPr><a:r><a:rPr lang="zh-CN" sz="${size * 100}" b="${bold ? 1 : 0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/></a:rPr><a:t>${esc(line)}</a:t></a:r><a:endParaRPr lang="zh-CN" sz="${size * 100}"/></a:p>`
      )
      .join('');
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr>${placeholder ? `<p:ph type="${placeholder}"/>` : ''}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>` : '<a:noFill/>'}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${inset}" tIns="${inset}" rIns="${inset}" bIns="${inset}" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`;
  }
  function table(name, x, y, widths, rows, rowHeight = 62) {
    const id = nextId++;
    return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${name}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(widths.reduce((a, b) => a + b, 0))}" cy="${emu(rows.length * rowHeight)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${widths.map((w) => `<a:gridCol w="${emu(w)}"/>`).join('')}</a:tblGrid>${rows.map((row, ri) => `<a:tr h="${emu(rowHeight)}">${row.map((text) => `<a:tc><a:txBody><a:bodyPr lIns="${emu(12)}" rIns="${emu(12)}" tIns="${emu(12)}" bIns="${emu(8)}"/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1600" b="${ri === 0 ? 1 : 0}"><a:solidFill><a:srgbClr val="${ri === 0 ? C.white : C.ink}"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/></a:rPr><a:t>${esc(text)}</a:t></a:r></a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="${ri === 0 ? C.ink : ri % 2 ? C.soft : C.white}"/></a:solidFill></a:tcPr></a:tc>`).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  }
  return {
    box,
    table,
    reset() {
      nextId = 2;
    }
  };
}
