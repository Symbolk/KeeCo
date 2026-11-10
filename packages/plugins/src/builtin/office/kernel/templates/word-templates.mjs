/** Shipped Word assets. Uses the same OPC writer as the Office kernel. */
import { zipFromParts } from '../dist/index.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const enc = new TextEncoder();
const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const mm = (n) => Math.round((n * 1440) / 25.4);
const fonts = (name) =>
  `<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:eastAsia="${name}" w:cs="${name}" w:hint="eastAsia"/>`;
const run = (text, props = '') =>
  `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${String(text)
    .split('\n')
    .map((line) => `<w:t xml:space="preserve">${esc(line)}</w:t>`)
    .join('<w:br/>')}</w:r>`;
const p = (style, text, props = '') =>
  `<w:p><w:pPr><w:pStyle w:val="${style}"/>${props}</w:pPr>${run(text)}</w:p>`;
const blank = (height) =>
  p('Spacer', '', `<w:spacing w:before="0" w:after="0" w:line="${height}" w:lineRule="exact"/>`);
const page = (style, text) => p(style, text, '<w:pageBreakBefore/>');
const style = (id, name, font, size, para = '', extra = '') =>
  `<w:style w:type="paragraph" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/>${id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>'}<w:pPr>${para}</w:pPr><w:rPr>${fonts(font)}<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/>${extra}</w:rPr></w:style>`;
const noIndent = '<w:ind w:left="0" w:right="0" w:firstLine="0"/>';
const spacing = (line, before = 0, after = 0) =>
  `<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="exact"/>`;
const border = (edge, color, size = 8, space = 0) =>
  `<w:${edge} w:val="single" w:sz="${size}" w:space="${space}" w:color="${color}"/>`;

function numbering() {
  return `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="multilevel"/>${['%1、', '（%2）', '%3.', '（%4）'].map((text, level) => `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${level < 2 ? 'chineseCounting' : 'decimal'}"/><w:lvlText w:val="${text}"/><w:suff w:val="nothing"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="0" w:firstLine="640"/></w:pPr><w:rPr>${fonts(['黑体', '楷体', '仿宋', '仿宋'][level])}<w:sz w:val="32"/></w:rPr></w:lvl>`).join('')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
}

function officialStyles() {
  const heading = '<w:keepNext/><w:keepLines/>';
  return (
    `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr>${fonts('仿宋')}<w:sz w:val="32"/><w:color w:val="000000"/></w:rPr></w:rPrDefault></w:docDefaults>` +
    style(
      'Normal',
      '正文',
      '仿宋',
      16,
      spacing(580) + '<w:ind w:firstLine="640"/><w:jc w:val="both"/><w:widowControl w:val="0"/>'
    ) +
    style('Spacer', '留白', '仿宋', 1, noIndent) +
    style(
      'Letterhead',
      '发文机关标志',
      '方正小标宋简体',
      32,
      noIndent + spacing(760) + '<w:jc w:val="center"/>' + heading,
      '<w:color w:val="FF0000"/>'
    ) +
    style(
      'DocumentNumber',
      '发文字号',
      '仿宋',
      16,
      noIndent +
        spacing(580, 1160) +
        '<w:jc w:val="center"/><w:pBdr>' +
        border('bottom', 'FF0000', 8, 11) +
        '</w:pBdr>' +
        heading
    ) +
    style(
      'Title',
      '公文标题',
      '方正小标宋简体',
      22,
      noIndent + spacing(640, 1160) + '<w:jc w:val="center"/>' + heading
    ) +
    style('Recipient', '主送机关', '仿宋', 16, noIndent + spacing(580, 580) + heading) +
    style('Heading1', '一级标题', '黑体', 16, heading) +
    style('Heading2', '二级标题', '楷体', 16, heading) +
    style('Heading3', '三级标题', '仿宋', 16, heading) +
    [0, 1, 2, 3]
      .map((level) =>
        style(
          `List${level + 1}`,
          `${level + 1}级序号`,
          ['黑体', '楷体', '仿宋', '仿宋'][level],
          16,
          heading + `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>`
        )
      )
      .join('') +
    style(
      'Signature',
      '发文机关署名',
      '仿宋',
      16,
      noIndent + '<w:ind w:right="1280"/><w:jc w:val="right"/>' + spacing(580, 580) + heading
    ) +
    style(
      'Date',
      '成文日期',
      '仿宋',
      16,
      noIndent + '<w:ind w:right="1280"/><w:jc w:val="right"/>'
    ) +
    style(
      'Attachment',
      '附件说明',
      '仿宋',
      16,
      spacing(580, 580) + '<w:ind w:left="1600" w:hanging="960"/>'
    ) +
    style(
      'Imprint',
      '版记',
      '仿宋',
      14,
      noIndent + spacing(440) + '<w:ind w:left="280" w:right="280"/>'
    ) +
    style('PageNumber', '页码', '宋体', 14, noIndent + spacing(280)) +
    '</w:styles>'
  );
}

function footer(even, official) {
  const rp = fonts(official ? '宋体' : 'Arial') + `<w:sz w:val="${official ? 28 : 20}"/>`;
  return `<w:ftr xmlns:w="${W}"><w:p><w:pPr><w:pStyle w:val="PageNumber"/><w:jc w:val="${even ? 'left' : 'right'}"/><w:ind w:left="280" w:right="280"/>${spacing(280)}</w:pPr>${run(official ? '— ' : '', rp)}<w:r><w:rPr>${rp}</w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run(even ? '2' : '1', rp)}<w:r><w:fldChar w:fldCharType="end"/></w:r>${run(official ? ' —' : '', rp)}</w:p></w:ftr>`;
}

function pack(body, styles, official, listNumbering = numbering(), brandHeaders = false) {
  const parts = {
    'word/document.xml': `<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}<w:sectPr>${brandHeaders ? '<w:headerReference w:type="default" r:id="rIdHeader"/><w:headerReference w:type="even" r:id="rIdEvenHeader"/>' : ''}<w:footerReference w:type="default" r:id="rIdFooter"/><w:footerReference w:type="even" r:id="rIdEven"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="${mm(official ? 37 : 24)}" w:right="${mm(official ? 26 : 23)}" w:bottom="${mm(official ? 35 : 22)}" w:left="${mm(official ? 28 : 23)}" w:header="${brandHeaders ? mm(6) : 0}" w:footer="${mm(official ? 25.5 : 12)}" w:gutter="0"/>${official ? '<w:docGrid w:type="linesAndChars" w:linePitch="580" w:charSpace="0"/>' : ''}</w:sectPr></w:body></w:document>`,
    'word/styles.xml': styles,
    'word/numbering.xml': listNumbering,
    'word/settings.xml': `<w:settings xmlns:w="${W}"><w:evenAndOddHeaders/><w:defaultTabStop w:val="640"/><w:updateFields w:val="true"/></w:settings>`,
    'word/footer1.xml': footer(false, official),
    'word/footer2.xml': footer(true, official)
  };
  const types = {
    document: 'document.main',
    styles: 'styles',
    numbering: 'numbering',
    settings: 'settings',
    footer1: 'footer',
    footer2: 'footer'
  };
  if (brandHeaders) {
    for (const name of ['header1', 'header3']) {
      parts[`word/${name}.xml`] =
        `<w:hdr xmlns:w="${W}"><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:p></w:hdr>`;
      types[name] = 'header';
    }
  }
  parts['[Content_Types].xml'] =
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries(
      types
    )
      .map(
        ([name, type]) =>
          `<Override PartName="/word/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`
      )
      .join('')}</Types>`;
  parts['_rels/.rels'] =
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`;
  parts['word/_rels/document.xml.rels'] =
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[
      ['Styles', 'styles', 'styles'],
      ['Numbering', 'numbering', 'numbering'],
      ['Settings', 'settings', 'settings'],
      ['Footer', 'footer', 'footer1'],
      ['Even', 'footer', 'footer2'],
      ...(brandHeaders
        ? [
            ['Header', 'header', 'header1'],
            ['EvenHeader', 'header', 'header3']
          ]
        : [])
    ]
      .map(
        ([id, type, target]) =>
          `<Relationship Id="rId${id}" Type="${R}/${type}" Target="${target}.xml"/>`
      )
      .join('')}</Relationships>`;
  return zipFromParts(
    Object.fromEntries(
      Object.entries(parts).map(([name, value]) => [name, enc.encode(XML + value)])
    )
  );
}

/** Floating last-page imprint; its bottom is anchored to the text area's bottom. */
function imprint() {
  return `<w:tbl><w:tblPr><w:tblpPr w:leftFromText="0" w:rightFromText="0" w:topFromText="160" w:bottomFromText="0" w:vertAnchor="margin" w:horzAnchor="margin" w:tblpX="0" w:tblpYSpec="bottom"/><w:tblW w:w="8844" w:type="dxa"/><w:tblBorders>${border('top', '000000', 8)}${border('bottom', '000000', 8)}</w:tblBorders><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="4422"/><w:gridCol w:w="4422"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="8844" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr>${p('Imprint', '抄送：[抄送机关]。')}</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:tcW w:w="4422" w:type="dxa"/><w:tcBorders>${border('top', '000000', 6)}</w:tcBorders></w:tcPr>${p('Imprint', '[印发机关]')}</w:tc><w:tc><w:tcPr><w:tcW w:w="4422" w:type="dxa"/><w:tcBorders>${border('top', '000000', 6)}</w:tcBorders></w:tcPr>${p('Imprint', '[年]年[月]月[日]日印发', '<w:jc w:val="right"/>')}</w:tc></w:tr></w:tbl>${blank(20)}`;
}

export function officialDocument(kind) {
  const specs = {
    notice: {
      title: '[发文机关]关于[事项]的通知',
      intro: '为[具体目的]，根据[已核实的依据]，现就[事项]通知如下。',
      sections: [
        ['工作任务', '[明确实施对象、工作内容、适用范围及完成标准。]'],
        ['时间安排', '[明确开始时间、关键节点和完成期限。]'],
        ['落实要求', '[明确牵头单位、协同职责、报送方式及联系人。]']
      ],
      close: ''
    },
    request: {
      title: '[发文机关]关于[事项]的请示',
      intro: '因[具体事由]，现就[一个需要批准的事项]请示如下。',
      sections: [
        ['基本情况及必要性', '[陈述事实、已有工作、适用依据及现有权限不能解决的问题。]'],
        ['拟采取的措施', '[说明方案、资源需求、经费来源及已履行的协商程序。]'],
        ['请示事项', '[明确请求批准的单一事项、具体范围及拟执行时间。]']
      ],
      close: '妥否，请批示。'
    },
    report: {
      title: '[发文机关]关于[事项]的报告',
      intro: '现将[事项]有关情况报告如下。',
      sections: [
        ['基本情况', '[写明报告事项、统计时点、覆盖范围及事实来源。]'],
        ['主要工作及成效', '[列出已完成的工作及可核实的结果，数据注明单位和口径。]'],
        ['存在问题及下一步安排', '[客观说明问题、原因、改进措施和责任分工，不夹带请示事项。]']
      ],
      close: '特此报告。'
    }
  };
  const spec = specs[kind];
  let number = p('DocumentNumber', '[机关代字]〔[年份]〕[序号]号');
  if (kind !== 'notice')
    number = `<w:p><w:pPr><w:pStyle w:val="DocumentNumber"/><w:jc w:val="left"/><w:ind w:left="320" w:right="320"/><w:tabs><w:tab w:val="right" w:pos="8204"/></w:tabs></w:pPr>${run('[机关代字]〔[年份]〕[序号]号')}<w:r><w:tab/></w:r>${run('签发人：')}${run('[姓名]', fonts('楷体'))}</w:p>`;
  const body =
    blank(mm(35)) +
    p('Letterhead', '[发文机关]文件') +
    number +
    p('Title', spec.title) +
    p('Recipient', '[主送机关]：') +
    p('Normal', spec.intro) +
    spec.sections
      .map(
        ([title, text], index) =>
          p('List1', title) +
          p('Normal', text, index === spec.sections.length - 1 ? '<w:keepNext/><w:keepLines/>' : '')
      )
      .join('') +
    (spec.close ? p('Normal', spec.close, '<w:keepNext/>') : '') +
    p('Signature', '[发文机关署名]') +
    p('Date', '[成文日期]') +
    imprint();
  return pack(body, officialStyles(), true);
}

function reportStyles() {
  return (
    `<w:styles xmlns:w="${W}">` +
    style(
      'Normal',
      '正文',
      '宋体',
      12,
      spacing(440, 0, 160) + '<w:jc w:val="both"/>',
      '<w:color w:val="243449"/>'
    ) +
    style('Spacer', '留白', '宋体', 1) +
    style(
      'Title',
      '报告标题',
      '黑体',
      30,
      spacing(900, 0, 360) + '<w:jc w:val="left"/><w:keepNext/>',
      '<w:color w:val="152D43"/>'
    ) +
    style('Subtitle', '报告信息', '宋体', 13, spacing(480, 0, 220)) +
    style(
      'Heading1',
      '章节标题',
      '黑体',
      21,
      spacing(620, 0, 300) + '<w:keepNext/>',
      '<w:color w:val="152D43"/>'
    ) +
    style(
      'Heading2',
      '小节标题',
      '黑体',
      14,
      spacing(460, 220, 160) + '<w:keepNext/>',
      '<w:color w:val="A12D32"/>'
    ) +
    style(
      'Caption',
      '来源与口径',
      '宋体',
      10,
      spacing(320, 120, 160),
      '<w:color w:val="52677C"/>'
    ) +
    style('TableText', '表格正文', '宋体', 11, spacing(340, 100, 100)) +
    style('PageNumber', '页码', 'Arial', 10, spacing(280)) +
    '</w:styles>'
  );
}

function table(rows, widths) {
  return `<w:tbl><w:tblPr><w:tblW w:w="9298" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders>${border('bottom', 'CED5DC', 4)}${border('insideH', 'CED5DC', 4)}</w:tblBorders><w:tblCellMar><w:top w:w="100" w:type="dxa"/><w:bottom w:w="100" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.map((row, i) => `<w:tr><w:trPr><w:cantSplit/>${i === 0 ? '<w:tblHeader/>' : ''}</w:trPr>${row.map((text, j) => `<w:tc><w:tcPr><w:tcW w:w="${widths[j]}" w:type="dxa"/><w:shd w:fill="${i === 0 ? '152D43' : i % 2 ? 'F1F4F7' : 'FFFFFF'}"/></w:tcPr><w:p><w:pPr><w:pStyle w:val="TableText"/></w:pPr>${run(text, i === 0 ? '<w:color w:val="FFFFFF"/><w:b/>' : '')}</w:p></w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
}

export function specialReportWord() {
  const body =
    blank(1400) +
    p('Subtitle', '[汇报单位]') +
    p('Title', '[专项名称]\n专项汇报') +
    p('Subtitle', '[报告周期]') +
    blank(700) +
    p('Heading2', '报送信息') +
    table(
      [
        ['汇报对象', '[对象 / 会议名称]'],
        ['汇报人', '[姓名及职务]'],
        ['数据截至', '[年]年[月]月[日]日'],
        ['版本', '[版本及日期]']
      ],
      [2400, 6898]
    ) +
    page('Heading1', '一、总体情况') +
    p('Heading2', '核心判断') +
    p(
      'Normal',
      '[用一段话交代专项总体进度、关键结果及当前最需要解决的问题，结论须有后文数据支撑。]'
    ) +
    table(
      [
        ['本期完成', '主要偏差', '下一节点'],
        ['[结果与证据]', '[偏差及影响]', '[节点及责任人]']
      ],
      [3099, 3099, 3100]
    ) +
    p('Heading2', '工作范围与依据') +
    p('Normal', '[说明本专项的目标、范围、牵头单位、报告周期及已核实的工作依据。]') +
    p('Heading2', '需会议研究的事项') +
    p(
      'Normal',
      '[写明需协调或决策的具体事项、建议方案及最迟决策时间；无此类事项时删除本节。正式报批另用请示。]'
    ) +
    page('Heading1', '二、目标完成情况') +
    p('Normal', '[说明目标完成情况及主要变化，不把计划值写成实际完成值。]') +
    table(
      [
        ['指标 / 单位', '本期目标', '本期完成', '差额', '来源'],
        ['[指标一]', '[数值]', '[数值]', '[实际－目标]', '[来源]'],
        ['[指标二]', '[数值]', '[数值]', '[实际－目标]', '[来源]'],
        ['[指标三]', '[数值]', '[数值]', '[实际－目标]', '[来源]']
      ],
      [2398, 1500, 1500, 2000, 1900]
    ) +
    p('Caption', '统计范围：[范围]　统计截至：[日期]　口径：[口径 / 调整原因]') +
    p('Heading2', '偏差分析') +
    p('Normal', '[对应未达标指标，区分外部约束、执行问题及口径变化，说明影响与纠偏措施。]') +
    page('Heading1', '三、重点任务进展') +
    table(
      [
        ['任务', '本期结果', '当前状态', '下一节点'],
        ['[重点任务一]', '[交付物 / 验收依据]', '[状态]', '[日期及产出]'],
        ['[重点任务二]', '[交付物 / 验收依据]', '[状态]', '[日期及产出]'],
        ['[重点任务三]', '[交付物 / 验收依据]', '[状态]', '[日期及产出]']
      ],
      [2000, 2898, 1600, 2800]
    ) +
    p('Heading2', '主要做法与成效') +
    p(
      'Normal',
      '[选取一项典型工作，说明采取的措施、形成的产出、受益对象及证据；未完成验收的写清当前阶段。]'
    ) +
    p('Heading2', '跨部门协同') +
    p('Normal', '[说明协作事项、已达成的共识及待落实的责任，避免只列会议次数。]') +
    page('Heading1', '四、问题与风险') +
    table(
      [
        ['问题 / 风险', '影响与依据', '处置措施', '责任 / 期限'],
        ['[事项一]', '[影响范围及证据]', '[措施及所需支持]', '[责任人 / 日期]'],
        ['[事项二]', '[影响范围及证据]', '[措施及所需支持]', '[责任人 / 日期]']
      ],
      [2100, 2498, 2400, 2300]
    ) +
    p('Heading2', '需协调事项') +
    p('Normal', '[列明牵头单位无法独立解决的事项、已沟通情况、备选方案及不解决的影响。]') +
    p('Heading2', '后续监测') +
    p('Normal', '[明确风险触发条件、监测频率、升级报告对象及退出条件。]') +
    page('Heading1', '五、下一步安排') +
    table(
      [
        ['行动', '责任人', '完成期限', '验收结果'],
        ['[行动一]', '[姓名 / 单位]', '[日期]', '[可核验产出]'],
        ['[行动二]', '[姓名 / 单位]', '[日期]', '[可核验产出]'],
        ['[行动三]', '[姓名 / 单位]', '[日期]', '[可核验产出]']
      ],
      [2798, 1800, 1800, 2900]
    ) +
    p('Heading2', '资源与决策') +
    p(
      'Normal',
      '[写明资源需求、现有保障、建议方案和需决策事项；涉及经费注明测算依据与资金来源。]'
    ) +
    p('Heading2', '附表与材料') +
    p('Normal', '[列出数据来源、会议纪要、验收材料等附件名称，并保持文内引用一致。]');
  return pack(body, reportStyles(), false);
}

// Shared OPC and typography primitives for shipped Word assets.
export { W, p, page, style, noIndent, spacing, pack, table };
