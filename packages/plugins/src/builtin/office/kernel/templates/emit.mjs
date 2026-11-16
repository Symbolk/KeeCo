/* global TextEncoder */
/** Writes shipped content templates. Runtime reads these files, not this script. */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  applyCommands,
  deckFromTheme,
  inspectDocument,
  officeThemePackage,
  openDocument,
  zipFromParts
} from '../dist/index.js';

import { officialDocument, specialReportWord } from './word-templates.mjs';
import { articleWord, projectWord, PROJECT_TEMPLATE_NAMES } from './project-templates.mjs';
import { editorialPresentation } from './editorial-presentations.mjs';
import { specialReportPresentation } from './report-presentation.mjs';

const dir = dirname(fileURLToPath(import.meta.url));
mkdirSync(dir, { recursive: true });
const utf8 = (value) => new TextEncoder().encode(value);
const host = {
  sha256(data) {
    return createHash('sha256').update(data).digest('hex');
  },
  inflate(data, method) {
    if (method !== 8) throw new Error(`Unsupported zip compression method ${method}.`);
    return inflateRawSync(data);
  }
};

function presentation(themeId, slides) {
  let bytes = deckFromTheme(officeThemePackage(themeId), slides[0].title);
  for (const slide of slides.slice(1)) {
    const opened = openDocument(bytes, host);
    const after = inspectDocument(opened).slides.at(-1)?.slideId;
    bytes = applyCommands(
      opened,
      [
        {
          type: 'insertSlide',
          afterSlideId: after,
          clientRef: slide.title,
          title: slide.title,
          layout: slide.layout,
          bullets: slide.bullets,
          theme: themeId
        }
      ],
      host
    ).output;
  }
  return bytes;
}

function cell(reference, value, formula, style) {
  const marker = style ? ` s="${style}"` : '';
  if (formula) return `<c r="${reference}"${marker}><f>${formula}</f><v>${value}</v></c>`;
  if (style === '2') return `<c r="${reference}"${marker}><v>${value}</v></c>`;
  return `<c r="${reference}"${marker} t="inlineStr"><is><t>${value}</t></is></c>`;
}

function xlsx() {
  const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
    <row r="1">${cell('A1', '项目', '', '1')}${cell('B1', '本期', '', '1')}${cell('C1', '上期', '', '1')}${cell('D1', '差额', '', '1')}</row>
    <row r="2">${cell('A2', '收入')}${cell('B2', '0', '', '2')}${cell('C2', '0', '', '2')}${cell('D2', '0', 'B2-C2', '2')}</row>
    <row r="3">${cell('A3', '成本')}${cell('B3', '0', '', '2')}${cell('C3', '0', '', '2')}${cell('D3', '0', 'B3-C3', '2')}</row>
    <row r="4">${cell('A4', '合计')}${cell('B4', '0', 'B2+B3', '2')}${cell('C4', '0', 'C2+C3', '2')}${cell('D4', '0', 'B4-C4', '2')}</row>
  </sheetData></worksheet>`;
  return zipFromParts({
    '[Content_Types].xml': utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>`
    ),
    '_rels/.rels': utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    ),
    'xl/workbook.xml': utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="汇总" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="输入">汇总!$B$2:$C$3</definedName></definedNames></workbook>`
    ),
    'xl/_rels/workbook.xml.rels': utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdTheme" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>`
    ),
    'xl/styles.xml': utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="PingFang SC"/><scheme val="minor"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="PingFang SC"/><scheme val="minor"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E79"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`
    ),
    'xl/worksheets/sheet1.xml': utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${sheet}`
    ),
    'xl/theme/theme1.xml': utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="汇总"><a:themeElements><a:clrScheme name="汇总"><a:dk1><a:srgbClr val="1A1A1A"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1A1A1A"/></a:dk2><a:lt2><a:srgbClr val="FFFFFF"/></a:lt2><a:accent1><a:srgbClr val="1F4E79"/></a:accent1><a:accent2><a:srgbClr val="1F4E79"/></a:accent2><a:accent3><a:srgbClr val="1A1A1A"/></a:accent3><a:accent4><a:srgbClr val="1F4E79"/></a:accent4><a:accent5><a:srgbClr val="1A1A1A"/></a:accent5><a:accent6><a:srgbClr val="FFFFFF"/></a:accent6><a:hlink><a:srgbClr val="1F4E79"/></a:hlink><a:folHlink><a:srgbClr val="1A1A1A"/></a:folHlink></a:clrScheme><a:fontScheme name="汇总"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/><a:cs typeface="Arial"/><a:font script="Hans" typeface="Microsoft YaHei"/><a:font script="Hant" typeface="PingFang TC"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/><a:cs typeface="Arial"/><a:font script="Hans" typeface="Microsoft YaHei"/><a:font script="Hant" typeface="PingFang TC"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`
    )
  });
}

const only = process.argv[2];
if (!only || only === 'pptx') {
  writeFileSync(
    join(dir, 'weekly.pptx'),
    editorialPresentation(
      presentation('briefing', [
        { title: '本周工作' },
        { title: '目录', layout: 'agenda', bullets: ['本周完成', '下周安排'] },
        { title: '本周完成', layout: 'bullets', bullets: ['事项'] },
        { title: '关键数字', layout: 'bullets', bullets: ['说明'] },
        { title: '下周安排', layout: 'bullets', bullets: ['事项'] },
        { title: '谢谢', layout: 'end' }
      ]),
      'weekly'
    )
  );
  writeFileSync(
    join(dir, 'pitch.pptx'),
    editorialPresentation(
      presentation('launch', [
        { title: '路演' },
        { title: '问题', layout: 'bullets', bullets: ['现状'] },
        { title: '方案', layout: 'bullets', bullets: ['做法'] },
        { title: '进展', layout: 'bullets', bullets: ['说明'] },
        { title: '计划', layout: 'bullets', bullets: ['下一步'] },
        { title: '谢谢', layout: 'end' }
      ]),
      'pitch'
    )
  );
}
if (!only || only === 'docx') {
  for (const kind of ['notice', 'request', 'report']) {
    writeFileSync(join(dir, `${kind}.docx`), officialDocument(kind));
  }
  writeFileSync(join(dir, 'special-report.docx'), specialReportWord());
}
if (!only || only === 'special-report' || only === 'pptx') {
  writeFileSync(
    join(dir, 'special-report.pptx'),
    editorialPresentation(specialReportPresentation(), 'special-report')
  );
}
if (!only || only === 'xlsx') writeFileSync(join(dir, 'summary.xlsx'), xlsx());

if (!only || only === 'docx' || only === 'project') {
  writeFileSync(join(dir, 'article.docx'), articleWord());
  for (const name of PROJECT_TEMPLATE_NAMES)
    writeFileSync(join(dir, `${name}.docx`), projectWord(name));
}
