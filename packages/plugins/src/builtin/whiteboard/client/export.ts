import { zipSync, strToU8 } from 'fflate';
import {
  boardSvg,
  bounds,
  escapeXml,
  type BoardNote,
  type BoardObject,
  type Whiteboard
} from '../model';

export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]/g, '-');
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export function exportNote(note: BoardNote) {
  const zip = zipSync({
    'note.md': strToU8(
      note.markdown.includes('whiteboard.svg')
        ? note.markdown
        : `${note.markdown}\n\n![白板图示](whiteboard.svg)\n`
    ),
    'whiteboard.svg': strToU8(note.svg),
    'source.json': strToU8(
      JSON.stringify(
        { sourceVersion: note.sourceVersion, objectIds: note.objectIds, createdAt: note.createdAt },
        null,
        2
      )
    )
  });
  download(`${note.title}.zip`, new Blob([new Uint8Array(zip)], { type: 'application/zip' }));
}
export async function renderPng(objects: BoardObject[]) {
  const b = bounds(objects);
  const scale = Math.min(2, 8192 / b.width, 8192 / b.height);
  if (scale < 0.2) throw new Error('画布过大，请选择分区后导出，避免内容不可辨认。');
  await document.fonts.ready;
  const url = URL.createObjectURL(new Blob([boardSvg(objects)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(b.width * scale);
    canvas.height = Math.ceil(b.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('当前环境不支持图片导出。');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('图片生成失败。'))), 'image/png')
    );
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
export async function exportPng(objects: BoardObject[], title: string) {
  download(`${title}.png`, await renderPng(objects));
}
export function exportBoard(board: Whiteboard, objects: BoardObject[], format: 'svg' | 'json') {
  download(
    `${board.title}.${format}`,
    new Blob(
      [
        format === 'svg'
          ? boardSvg(objects)
          : JSON.stringify(
              {
                format: 'keeco.whiteboard',
                schemaVersion: 1,
                title: board.title,
                sourceVersion: board.version,
                objects
              },
              null,
              2
            )
      ],
      { type: format === 'svg' ? 'image/svg+xml' : 'application/json' }
    )
  );
}
export function notePrintHtml(title: string, svg: string, markdown = '') {
  // Text is escaped, and the diagram is produced exclusively by the whitelisted object renderer.
  const paragraphs = markdown
    .replace(/!\[[^\]]*\]\(whiteboard.svg\)/g, '')
    .split('\n\n')
    .map((p) => {
      const heading = /^(#{1,3})\s+(.+)$/s.exec(p);
      return heading
        ? `<h${heading[1]!.length}>${escapeXml(heading[2]!)}</h${heading[1]!.length}>`
        : `<p>${escapeXml(p).replace(/\n/g, '<br/>')}</p>`;
    })
    .join('');
  const view = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
  const pages: string[] = [];
  if (view) {
    const [x, y, width, height] = view.slice(1).map(Number) as [number, number, number, number];
    const cols = Math.ceil(width / 1000),
      rows = Math.ceil(height / 1300);
    if (cols * rows > 32) throw new Error('画布超过 32 页，请按分区分别导出。');
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < cols; col++) {
        const w = Math.min(1000, width - col * 1000),
          h = Math.min(1300, height - row * 1300);
        pages.push(
          svg.replace(
            /width="[^"]+" height="[^"]+" viewBox="[^"]+"/,
            `width="${w}" height="${h}" viewBox="${x + col * 1000} ${y + row * 1300} ${w} ${h}"`
          )
        );
      }
  } else pages.push(svg);
  return `<!doctype html><meta charset="utf-8"><title>${escapeXml(title)}</title><style>@page{size:A4;margin:16mm}body{font:14px/1.7 sans-serif;color:#172820;margin:24px}svg{max-width:100%;height:auto;max-height:240mm;break-inside:avoid}p{white-space:pre-wrap;overflow-wrap:anywhere}h1,h2,h3{break-after:avoid}figure{margin:12px 0;break-inside:avoid}figure+figure{break-before:page}@media print{button{display:none}}</style><h1>${escapeXml(title)}</h1>${paragraphs}${pages.map((page) => `<figure>${page}</figure>`).join('')}`;
}
export async function printPdf(
  title: string,
  svg: string,
  markdown = '',
  beforePrint?: () => Promise<unknown>
) {
  const html = notePrintHtml(title, svg, markdown);
  const win = window.open('', '_blank');
  if (!win) throw new Error('请允许打印窗口以保存 PDF。');
  win.opener = null;
  win.document.write(html);
  win.document.close();
  try {
    await win.document.fonts.ready;
    await beforePrint?.();
    win.focus();
    win.print();
  } catch (error) {
    win.close();
    throw error;
  }
}
