/** Author actual, editable slide content on top of the existing deck/layout relationships. */
import { readFileSync } from 'node:fs';
import { TextDecoder, TextEncoder } from 'node:util';
import {
  applyCommands,
  inspectDocument,
  openDocument,
  parseZip,
  readPartBytes,
  zipFromParts
} from '../dist/index.js';
import { createNodeHost } from '../dist/node-host.js';
import { emu, slideObjects } from './presentation-shapes.mjs';

const host = createNodeHost();
const enc = new TextEncoder();
const dec = new TextDecoder();
const styles = {
  pitch: {
    ink: '102642',
    paper: 'F3F6FA',
    accent: '255C89',
    soft: 'DFEBF4',
    cover: '041126',
    coverInk: 'FFFFFF'
  },
  weekly: {
    ink: '193F36',
    paper: 'F7F8F2',
    accent: '315F4D',
    soft: 'DFEBDF',
    cover: 'E0E5D7',
    coverInk: '1F493D'
  },
  'special-report': {
    ink: '502F25',
    paper: 'FBF3EC',
    accent: '9B492E',
    soft: 'F5E5D7',
    cover: 'EACFBC',
    coverInk: '563122'
  }
};

function picture() {
  // Crop the source photograph to the right-hand panel. Its focal point is on that side.
  return `<p:pic><p:nvPicPr><p:cNvPr id="500" name="封面摄影"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdEditorialPhoto"/><a:srcRect l="44000"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${emu(422.4)}" y="0"/><a:ext cx="${emu(537.6)}" cy="${emu(540)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}

const titles = {
  pitch: ['路演', '问题', '方案', '进展', '计划', '谢谢'],
  weekly: ['本周工作', '目录', '本周完成', '关键数字', '下周安排', '谢谢']
};

function composePage(kind, index) {
  const style = styles[kind];
  const { box, table } = slideObjects({ ...style, white: 'FFFFFF' });
  const pitch = kind === 'pitch';
  const report = kind === 'special-report';
  const cover = index === 0 || index === 5;
  const title = report ? '[专项名称]专项汇报' : titles[kind][index];
  const text = (name, x, y, w, h, value, size = 18, color = style.ink, bold = false, placeholder) =>
    box(name, x, y, w, h, value, size, color, undefined, bold, placeholder);
  let elements = text(
    'Title',
    48,
    cover ? 174 : 38,
    cover ? 360 : 864,
    cover ? 92 : 56,
    title,
    cover ? (pitch ? 34 : 32) : 30,
    cover ? style.coverInk : style.ink,
    true,
    'title'
  );
  if (cover) {
    const subtitle =
      index === 5
        ? pitch
          ? '[希望对接的伙伴与资源]'
          : '[需要团队关注的事项]'
        : pitch
          ? '[产品名称]  /  [目标客户]'
          : report
            ? '[汇报单位]  /  [报告周期]'
            : '[团队名称]  /  [报告周期]';
    elements +=
      picture() +
      text('Body 1', 48, 280, 344, 75, subtitle, 20, style.coverInk, false, 'body') +
      text(
        '汇报信息',
        48,
        452,
        340,
        50,
        pitch ? '[团队名称]  ·  [联系方式]' : '[汇报人]  ·  [日期]',
        15,
        style.coverInk
      );
  } else if (!pitch && index === 1) {
    elements +=
      box(
        'Body 1',
        48,
        152,
        414,
        264,
        '本周回顾\n\n[交付成果与验收证据]\n[关键指标与变化原因]',
        23,
        style.ink,
        style.soft,
        false,
        'body'
      ) +
      box(
        'Body 2',
        498,
        152,
        414,
        264,
        '下周重点\n\n[优先任务与完成标准]\n[依赖、负责人及截止日]',
        23,
        style.ink,
        'FFFFFF',
        false,
        'body'
      );
  } else if (pitch && index === 1) {
    elements +=
      text(
        'Body 1',
        48,
        128,
        380,
        190,
        '[谁在什么场景下遇到了问题？]',
        32,
        style.ink,
        true,
        'body'
      ) +
      text('验证线索', 48, 375, 375, 72, '[访谈对象 / 时间 / 样本范围]', 16, style.accent) +
      box(
        '当前做法',
        472,
        118,
        440,
        137,
        '当前做法\n[用户怎样完成这项任务？]',
        22,
        style.ink,
        style.soft
      ) +
      box(
        '未满足需求',
        472,
        279,
        440,
        137,
        '付出的代价\n[时间、成本或失误的证据]',
        22,
        style.ink,
        'FFFFFF'
      );
  } else if (pitch && index === 2) {
    elements += text(
      'Body 1',
      48,
      109,
      850,
      70,
      '[一句话说明产品带来的可验证变化]',
      25,
      style.accent,
      true,
      'body'
    );
    for (const [i, [label, body]] of [
      ['输入', '[使用者提供什么信息]'],
      ['处理', '[核心机制或产品差异]'],
      ['结果', '[交付物及验收方法]']
    ].entries()) {
      const x = 48 + i * 295;
      elements +=
        box(label, x, 217, 271, 173, label, 26, style.ink, i === 1 ? style.soft : 'FFFFFF', true) +
        text(label + '内容', x + 12, 294, 245, 75, body, 17, style.ink);
    }
  } else if (index === 3) {
    elements +=
      text(
        'Body 1',
        48,
        105,
        850,
        59,
        pitch ? '[用一项指标说明方案已经得到怎样的验证]' : '[本周最值得解释的指标变化]',
        23,
        style.accent,
        true,
        'body'
      ) +
      box(
        '读数结论',
        662,
        186,
        250,
        215,
        '数据解读\n\n[变化原因]\n\n[下一项验证动作]',
        18,
        style.ink,
        style.soft
      ) +
      text(
        '数据来源',
        48,
        478,
        850,
        31,
        '[数据口径 / 来源 / 统计区间]　·　图中为示例数据',
        13,
        style.ink
      );
  } else {
    const plan = index === 4;
    const rows = plan
      ? [
          ['里程碑', '交付与验收', '责任人 / 日期'],
          ['[阶段一]', '[可核验的完成条件]', '[负责人 / 日期]'],
          ['[阶段二]', '[依赖条件与交付结果]', '[负责人 / 日期]'],
          ['[阶段三]', '[复盘或决策节点]', '[负责人 / 日期]']
        ]
      : [
          ['交付事项', '完成结果', '验收依据'],
          ['[重点工作一]', '[实际交付及影响]', '[验收记录 / 链接]'],
          ['[重点工作二]', '[实际交付及影响]', '[验收记录 / 链接]'],
          ['[尚未完成项]', '[当前阻碍与调整]', '[下次核对日期]']
        ];
    elements +=
      text(
        'Body 1',
        48,
        108,
        864,
        76,
        plan ? '[下一阶段优先完成的目标]' : '[本周最重要的交付成果]',
        25,
        style.accent,
        true,
        'body'
      ) + table(plan ? '里程碑计划' : '交付记录', 48, 199, [213, 382, 269], rows, 61);
  }
  const background = cover ? style.cover : style.paper;
  return `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${background}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${elements}</p:spTree></p:cSld>`;
}

export function editorialPresentation(seed, kind) {
  const parts = Object.fromEntries(
    parseZip(seed).entries.map((entry) => [entry.name, readPartBytes(entry, host)])
  );
  const rewrite = (path, change) => {
    parts[path] = enc.encode(change(dec.decode(parts[path])));
  };
  rewrite('ppt/presentation.xml', (xml) =>
    xml.replace(/<p:sldSz\b[^>]*\/>/, '<p:sldSz cx="12192000" cy="6858000" type="screen16x9"/>')
  );
  // The authored pages supply their own artwork. Keep native layout placeholders
  // for editing, and remove the seed layouts' decorative shapes behind them.
  for (const path of Object.keys(parts).filter((name) =>
    /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(name)
  )) {
    rewrite(path, (xml) =>
      xml.replace(/<p:sp>[\s\S]*?<\/p:sp>/g, (shape) => (shape.includes('<p:ph') ? shape : ''))
    );
  }
  const photo = `editorial-${kind}.jpg`;
  parts['ppt/media/' + photo] = readFileSync(
    new URL(`../../client/assets/template-covers/${kind}.jpg`, import.meta.url)
  );
  rewrite('[Content_Types].xml', (xml) =>
    /Extension="jpg"/.test(xml)
      ? xml
      : xml.replace('</Types>', '<Default Extension="jpg" ContentType="image/jpeg"/></Types>')
  );
  for (const index of kind === 'special-report' ? [0] : [0, 1, 2, 3, 4, 5]) {
    const path = `ppt/slides/slide${index + 1}.xml`;
    rewrite(path, (xml) =>
      xml.replace(/<p:cSld\b[^>]*>[\s\S]*?<\/p:cSld>/, composePage(kind, index))
    );
    if (index === 0 || index === 5)
      rewrite(`ppt/slides/_rels/slide${index + 1}.xml.rels`, (xml) =>
        xml.replace(
          '</Relationships>',
          `<Relationship Id="rIdEditorialPhoto" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${photo}"/></Relationships>`
        )
      );
  }
  const bytes = zipFromParts(parts);
  if (kind === 'special-report') return bytes;
  const doc = openDocument(bytes, host);
  return applyCommands(
    doc,
    [
      {
        type: 'insertChart',
        slideId: inspectDocument(doc).slides[3].slideId,
        clientRef: '指标对照',
        chartType: 'column',
        title: kind === 'pitch' ? '验证进展（示例）' : '本周与上周（示例）',
        categories: ['指标 A', '指标 B', '指标 C'],
        series: [
          { name: '上期（示例）', values: [22, 36, 48] },
          { name: '本期（示例）', values: [29, 44, 55] }
        ],
        xEmu: emu(48),
        yEmu: emu(181),
        cxEmu: emu(573),
        cyEmu: emu(268)
      }
    ],
    host
  ).output;
}
