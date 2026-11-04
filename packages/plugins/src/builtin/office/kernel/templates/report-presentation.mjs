/** Editable report layout, packaged and manipulated by the existing Office kernel. */
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { TextDecoder } from 'node:util';
import {
  applyCommands,
  deckFromTheme,
  inspectDocument,
  officeThemePackage,
  openDocument,
  parseZip,
  readPartBytes,
  zipFromParts
} from '../dist/index.js';

const host = {
  sha256: (data) => createHash('sha256').update(data).digest('hex'),
  inflate: (data) => inflateRawSync(data)
};
const enc = new TextEncoder();
const esc = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const emu = (n) => Math.round(n * 12700);
const C = {
  ink: '152D43',
  red: 'A12D32',
  muted: '52677C',
  soft: 'F1F4F7',
  line: 'CED5DC',
  white: 'FFFFFF'
};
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
  const paragraphs = text
    .split('\n')
    .map(
      (line) =>
        `<a:p><a:pPr><a:lnSpc><a:spcPct val="115000"/></a:lnSpc></a:pPr><a:r><a:rPr lang="zh-CN" sz="${size * 100}" b="${bold ? 1 : 0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/></a:rPr><a:t>${esc(line)}</a:t></a:r><a:endParaRPr lang="zh-CN" sz="${size * 100}"/></a:p>`
    )
    .join('');
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr>${placeholder ? `<p:ph type="${placeholder}"/>` : ''}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>` : '<a:noFill/>'}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`;
}
function table(name, x, y, widths, rows, rowHeight = 62) {
  const id = nextId++;
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${name}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(widths.reduce((a, b) => a + b, 0))}" cy="${emu(rows.length * rowHeight)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${widths.map((w) => `<a:gridCol w="${emu(w)}"/>`).join('')}</a:tblGrid>${rows.map((row, ri) => `<a:tr h="${emu(rowHeight)}">${row.map((text) => `<a:tc><a:txBody><a:bodyPr lIns="${emu(12)}" rIns="${emu(12)}" tIns="${emu(12)}" bIns="${emu(8)}"/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1600" b="${ri === 0 ? 1 : 0}"><a:solidFill><a:srgbClr val="${ri === 0 ? C.white : C.ink}"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/></a:rPr><a:t>${esc(text)}</a:t></a:r></a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="${ri === 0 ? C.ink : ri % 2 ? C.soft : C.white}"/></a:solidFill></a:tcPr></a:tc>`).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}
function slide(title, index, content, dark = false) {
  const bg = dark ? C.ink : C.white;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" showMasterSp="0"><p:cSld name="${esc(title)}"><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${index === 0 ? '' : box('Title', 48, 30, 830, 48, title, 28, C.ink, undefined, true, 'title') + box('标题分隔线', 48, 92, 864, 2, '', 1, C.red, C.red)}${content}${box('页码', 875, 507, 38, 20, String(index + 1).padStart(2, '0'), 11, dark ? C.white : C.muted)}${index === 0 ? '' : box('专项名称', 48, 507, 750, 20, '[专项名称] · [报告周期]', 10, C.muted)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

export function specialReportPresentation() {
  const titles = [
    '[专项名称]专项汇报',
    '总体情况',
    '工作目标与范围',
    '目标完成情况',
    '重点任务进展',
    '主要做法与成效',
    '问题与风险',
    '下一步安排',
    '需协调与决策事项',
    '数据与材料来源'
  ];
  let bytes = deckFromTheme(officeThemePackage('civic'), titles[0]);
  for (const title of titles.slice(1)) {
    const doc = openDocument(bytes, host);
    bytes = applyCommands(
      doc,
      [
        {
          type: 'insertSlide',
          clientRef: title,
          title,
          layout: 'bullets',
          theme: 'civic',
          afterSlideId: inspectDocument(doc).slides.at(-1).slideId
        }
      ],
      host
    ).output;
  }
  const pages = titles.map((title, i) => {
    nextId = 2;
    let content = '';
    if (i === 0)
      content =
        box('封面色带', 0, 0, 20, 540, '', 1, C.red, C.red) +
        box('汇报单位', 64, 64, 800, 30, '[汇报单位]', 18, C.white) +
        box(
          'Title',
          64,
          165,
          820,
          150,
          '[专项名称]\n专项汇报',
          42,
          C.white,
          undefined,
          true,
          'title'
        ) +
        box('报告周期', 64, 353, 800, 40, '[报告周期]', 22, C.white) +
        box('汇报信息', 64, 452, 800, 35, '[汇报人及职务]　｜　[汇报日期]', 15, C.white);
    if (i === 1) {
      content = box(
        'Body 核心判断',
        48,
        126,
        864,
        96,
        '[一句话说明总体进度与最关键的判断]',
        29,
        C.ink,
        undefined,
        true,
        'body'
      );
      ['本期完成', '主要偏差', '下一节点'].forEach((label, j) => {
        const x = 48 + j * 294;
        content +=
          box(label, x, 265, 270, 32, label, 15, C.red, undefined, true) +
          box(`${label}数值`, x, 310, 270, 62, '[待填]', 36, C.ink, undefined, true) +
          box(`${label}依据`, x, 398, 270, 64, '[结果 / 影响 / 责任人]', 17, C.muted);
      });
    }
    if (i === 2)
      content =
        box(
          'Body 工作依据',
          48,
          125,
          864,
          58,
          '[工作依据及本次汇报覆盖范围]',
          22,
          C.ink,
          undefined,
          true,
          'body'
        ) +
        table(
          '目标范围',
          48,
          213,
          [175, 689],
          [
            ['项目', '内容'],
            ['目标', '[目标及验收标准]'],
            ['范围', '[覆盖对象、地域或业务范围]'],
            ['职责', '[牵头单位、协同单位及责任边界]']
          ],
          58
        );
    if (i === 3)
      content =
        box(
          'Body 指标判断',
          48,
          118,
          864,
          48,
          '[哪些指标达标，偏差集中在哪里]',
          23,
          C.ink,
          undefined,
          true,
          'body'
        ) +
        box('指标分析标题', 680, 196, 232, 35, '偏差分析', 18, C.red, undefined, true) +
        box('指标分析正文', 680, 243, 232, 164, '[原因]\n[影响]\n[纠偏措施]', 20) +
        box(
          '图表数据说明',
          48,
          464,
          864,
          26,
          '示例数据（非业务事实）；使用前替换数值、单位、统计口径及来源。',
          11,
          C.muted
        );
    if (i === 4)
      content =
        box(
          'Body 进度判断',
          48,
          120,
          864,
          48,
          '[本期完成的关键节点及延期事项]',
          22,
          C.ink,
          undefined,
          true,
          'body'
        ) +
        table(
          '重点任务',
          48,
          195,
          [175, 295, 154, 240],
          [
            ['任务', '本期结果', '状态', '下一节点'],
            ['[任务一]', '[交付物 / 验收依据]', '[待填]', '[日期及产出]'],
            ['[任务二]', '[交付物 / 验收依据]', '[待填]', '[日期及产出]'],
            ['[任务三]', '[交付物 / 验收依据]', '[待填]', '[日期及产出]']
          ],
          62
        );
    if (i === 5)
      content =
        box(
          'Body 成效结论',
          48,
          120,
          864,
          48,
          '[用可核验的变化说明本期成效]',
          22,
          C.ink,
          undefined,
          true,
          'body'
        ) +
        box('实施前标签', 48, 205, 405, 32, '实施前', 17, C.red, undefined, true) +
        box('实施前', 48, 255, 405, 130, '[原有问题]\n[基准值 / 时点]', 25) +
        box('实施后标签', 507, 205, 405, 32, '本期结果', 17, C.red, undefined, true) +
        box('实施后', 507, 255, 405, 130, '[已实施措施]\n[实际结果 / 时点]', 25) +
        box('证据', 48, 423, 864, 55, '证据：[数据来源 / 验收材料 / 受益对象]', 16, C.muted);
    if (i === 6)
      content =
        box(
          'Body 风险判断',
          48,
          120,
          864,
          48,
          '[最可能影响后续目标的问题]',
          22,
          C.ink,
          undefined,
          true,
          'body'
        ) +
        table(
          '风险清单',
          48,
          195,
          [210, 220, 244, 190],
          [
            ['问题 / 风险', '影响与依据', '处置措施', '责任 / 期限'],
            ['[事项一]', '[影响范围及证据]', '[措施及所需支持]', '[责任人 / 日期]'],
            ['[事项二]', '[影响范围及证据]', '[措施及所需支持]', '[责任人 / 日期]']
          ],
          80
        );
    if (i === 7) {
      content =
        box(
          'Body 下一阶段目标',
          48,
          120,
          864,
          48,
          '[下一阶段目标与验收标准]',
          23,
          C.ink,
          undefined,
          true,
          'body'
        ) + box('时间轴', 48, 252, 864, 3, '', 1, C.line, C.line);
      ['近期', '中期', '完成节点'].forEach((label, j) => {
        const x = 48 + j * 294;
        content +=
          box(`${label}日期`, x, 208, 270, 35, '[日期]', 20, C.red, undefined, true) +
          box(`${label}任务`, x, 285, 270, 70, '[行动与交付物]', 23, C.ink, undefined, true) +
          box(`${label}责任`, x, 386, 270, 74, '[责任人]\n[验收方式]', 18, C.muted);
      });
    }
    if (i === 8)
      content =
        box(
          'Body 决策事项',
          48,
          120,
          864,
          64,
          '[明确需要会议研究的具体事项]',
          25,
          C.ink,
          undefined,
          true,
          'body'
        ) +
        table(
          '方案比较',
          48,
          208,
          [180, 342, 342],
          [
            ['比较项', '建议方案', '备选方案'],
            ['资源需求', '[经费 / 人员 / 来源]', '[经费 / 人员 / 来源]'],
            ['效果与约束', '[收益 / 风险 / 条件]', '[收益 / 风险 / 条件]']
          ],
          66
        ) +
        box('决策期限', 48, 444, 864, 44, '最迟决策时间：[日期]　　牵头单位：[单位]', 18, C.red);
    if (i === 9)
      content = table(
        '材料索引',
        48,
        140,
        [170, 260, 220, 214],
        [
          ['引用内容', '来源材料', '统计时点', '口径 / 责任单位'],
          ['[指标数据]', '[台账 / 系统 / 附件]', '[日期]', '[范围及单位]'],
          ['[进度结果]', '[纪要 / 验收记录]', '[日期]', '[责任单位]'],
          ['[方案测算]', '[测算表 / 依据]', '[日期]', '[关键假设]']
        ],
        76
      );
    return slide(title, i, content, i === 0);
  });
  const parts = Object.fromEntries(
    parseZip(bytes).entries.map((entry) => [entry.name, readPartBytes(entry, host)])
  );
  // Geometry above is expressed on a 960 × 540 pt canvas, independent of the
  // stock theme's canvas size. All slide elements have explicit transforms.
  parts['ppt/presentation.xml'] = enc.encode(
    new TextDecoder()
      .decode(parts['ppt/presentation.xml'])
      .replace(/<p:sldSz\b[^>]*\/>/, '<p:sldSz cx="12192000" cy="6858000" type="screen16x9"/>')
  );
  // These authored slides own their geometry. Remove stock layout decorations
  // so renderers that ignore showMasterSp cannot add an unrelated red stripe.
  for (const name of Object.keys(parts)) {
    if (/^ppt\/(slideLayouts|slideMasters)\/.*\.xml$/.test(name)) {
      const xml = new TextDecoder().decode(parts[name]);
      parts[name] = enc.encode(
        xml.replace(
          /<p:spTree>[\s\S]*?<\/p:spTree>/,
          '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>'
        )
      );
    }
  }
  pages.forEach((xml, i) => {
    parts[`ppt/slides/slide${i + 1}.xml`] = enc.encode(xml);
  });
  bytes = zipFromParts(parts);
  const doc = openDocument(bytes, host);
  bytes = applyCommands(
    doc,
    [
      {
        type: 'insertChart',
        slideId: inspectDocument(doc).slides[3].slideId,
        clientRef: '目标完成对照',
        chartType: 'column',
        title: '目标与完成对照（示例数据）',
        categories: ['指标一', '指标二', '指标三'],
        series: [
          { name: '目标（示例）', values: [100, 100, 100] },
          { name: '完成（示例）', values: [90, 110, 80] }
        ],
        xEmu: emu(48),
        yEmu: emu(185),
        cxEmu: emu(595),
        cyEmu: emu(265)
      }
    ],
    host
  ).output;
  return bytes;
}
