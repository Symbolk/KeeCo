/** Editable PowerPoint text and tables on a 960 × 540 pt canvas. */
export const esc = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
export const emu = (pt) => Math.round(pt * 12700);

function paragraph(text, size, color, bold, before = 0) {
  return `<a:p><a:pPr><a:lnSpc><a:spcPct val="110000"/></a:lnSpc><a:spcBef><a:spcPts val="${before * 100}"/></a:spcBef></a:pPr><a:r><a:rPr lang="zh-CN" sz="${size * 100}" b="${bold ? 1 : 0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Hiragino Sans GB"/></a:rPr><a:t>${esc(text)}</a:t></a:r><a:endParaRPr lang="zh-CN" sz="${size * 100}"/></a:p>`;
}

export function slideObjects(colors) {
  let nextId = 2;
  function text(name, x, y, width, height, value, size = 20, options = {}) {
    const { color = colors.ink, bold = false, placeholder } = options;
    const lines = Array.isArray(value) ? value : value.split('\n');
    const content = lines
      .map((line) =>
        typeof line === 'string'
          ? paragraph(line, size, color, bold)
          : paragraph(
              line.text,
              line.size ?? size,
              line.color ?? color,
              line.bold ?? bold,
              line.before
            )
      )
      .join('');
    const fill = options.fill
      ? `<a:solidFill><a:srgbClr val="${options.fill}"/></a:solidFill>`
      : '<a:noFill/>';
    const inset = emu(options.inset ?? 0);
    const ph = placeholder ? `<p:ph type="${placeholder}"/>` : '';
    return `<p:sp><p:nvSpPr><p:cNvPr id="${nextId++}" name="${esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${inset}" tIns="${inset}" rIns="${inset}" bIns="${inset}" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${content}</p:txBody></p:sp>`;
  }

  function picture(name, relId, aspect, x, y, width, height) {
    const frame = width / height;
    const side = Math.round(50000 * Math.max(0, 1 - frame / aspect));
    const top = Math.round(50000 * Math.max(0, 1 - aspect / frame));
    return `<p:pic><p:nvPicPr><p:cNvPr id="${nextId++}" name="${esc(name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${esc(relId)}"/><a:srcRect l="${side}" r="${side}" t="${top}" b="${top}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  }

  function table(name, x, y, widths, rows, rowHeight = 62) {
    const grid = widths.map((width) => `<a:gridCol w="${emu(width)}"/>`).join('');
    const data = rows
      .map((row, index) => {
        const header = index === 0;
        const cells = row
          .map((value, column) => {
            const border = ['L', 'R', 'T', 'B']
              .map((side) => {
                const fill =
                  side === 'B'
                    ? `<a:solidFill><a:srgbClr val="${colors.rule}"/></a:solidFill>`
                    : '<a:noFill/>';
                return `<a:ln${side} w="9525">${fill}</a:ln${side}>`;
              })
              .join('');
            const content = paragraph(
              value,
              header ? 16 : 18,
              header ? colors.white : colors.ink,
              header || column === 0
            );
            return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${content}</a:txBody><a:tcPr marL="${emu(12)}" marR="${emu(10)}" marT="${emu(5)}" marB="${emu(5)}" anchor="ctr">${border}<a:solidFill><a:srgbClr val="${header ? colors.ink : colors.paper}"/></a:solidFill></a:tcPr></a:tc>`;
          })
          .join('');
        return `<a:tr h="${emu(rowHeight)}">${cells}</a:tr>`;
      })
      .join('');
    const width = widths.reduce((sum, value) => sum + value, 0);
    return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${nextId++}" name="${esc(name)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(rows.length * rowHeight)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${grid}</a:tblGrid>${data}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  }

  return { text, table, picture };
}
