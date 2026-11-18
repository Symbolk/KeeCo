/** Author sample decks as native objects on the plugin's existing layouts. */
import { readFileSync } from 'node:fs';
import { TextDecoder, TextEncoder } from 'node:util';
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
import { createNodeHost } from '../dist/node-host.js';
import { attachTemplateChartWorkbook } from '../dist/package-ops.js';
import { emu, esc, slideObjects } from './presentation-shapes.mjs';
import { weekly } from './product-release-presentation.mjs';
import { pitch } from './gift-packaging-presentation.mjs';
import { specialReport } from './report-presentation.mjs';

const host = createNodeHost();
const enc = new TextEncoder();
const dec = new TextDecoder();

const decks = { weekly, pitch, 'special-report': specialReport };

function seedDeck(deck) {
  let bytes = deckFromTheme(officeThemePackage(deck.theme), deck.title);
  for (const page of deck.pages) {
    const opened = openDocument(bytes, host);
    bytes = applyCommands(
      opened,
      [
        {
          type: 'insertSlide',
          afterSlideId: inspectDocument(opened).slides.at(-1).slideId,
          title: page.title,
          layout: page.layout,
          clientRef: page.title,
          theme: deck.theme
        }
      ],
      host
    ).output;
  }
  return bytes;
}

function composePage(deck, page, addPhoto) {
  const colors = { ...deck.colors, white: 'FFFFFF' };
  const { text, table, picture } = slideObjects(colors);
  const photo = (name, role, x, y, width, height) => {
    const asset = deck.photos[role];
    const relId = addPhoto(role, asset.filename);
    return picture(name, relId, asset.aspect, x, y, width, height);
  };
  let elements;
  let background;
  if (!page) {
    background = colors.cover;
    const title = (x, y, w, h, size, lines = deck.title) =>
      text('Title', x, y, w, h, lines, size, {
        color: colors.coverInk,
        bold: true,
        placeholder: 'title'
      });
    const subtitle = (x, y, w, h, size) =>
      text('Body 副题', x, y, w, h, deck.subtitle, size, {
        color: colors.coverInk,
        placeholder: 'body'
      });
    const credit = (x, y, w) =>
      text('署名', x, y, w, 48, deck.byline + '　·　示例稿', 15, { color: colors.coverInk });
    elements = deck.cover({ title, subtitle, credit, photo });
  } else {
    background = page.dark ? colors.ink : colors.paper;
    const titleColor = page.dark ? colors.white : colors.ink;
    const lead = (value) =>
      text('Body 摘要', 54, 111, 852, 57, value, 22, { color: colors.accent, placeholder: 'body' });
    const note = (value) =>
      text('说明与来源', 54, 468, 852, 49, value, 15, { color: colors.muted });
    elements =
      text('Title', 54, 42, 850, 65, page.title, 35, {
        color: titleColor,
        bold: true,
        placeholder: 'title'
      }) + page.content({ text, table, colors, lead, note, photo });
  }
  return `<p:cSld name="${esc(page?.title ?? deck.title)}"><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${background}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${elements}</p:spTree></p:cSld>`;
}

export function editorialPresentation(kind) {
  const deck = decks[kind];
  const parts = Object.fromEntries(
    parseZip(seedDeck(deck)).entries.map((entry) => [entry.name, readPartBytes(entry, host)])
  );
  const rewrite = (path, change) => {
    parts[path] = enc.encode(change(dec.decode(parts[path])));
  };
  rewrite('ppt/presentation.xml', (xml) =>
    xml.replace(/<p:sldSz\b[^>]*\/>/, '<p:sldSz cx="12192000" cy="6858000" type="screen16x9"/>')
  );
  // Keep real layout placeholders for duplication. The sample pages own their artwork.
  for (const path of Object.keys(parts).filter((name) =>
    /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(name)
  )) {
    rewrite(path, (xml) =>
      xml.replace(/<p:sp>[\s\S]*?<\/p:sp>/g, (shape) => (shape.includes('<p:ph') ? shape : ''))
    );
  }
  const { ink, paper, accent, chartReference } = deck.colors;
  const chartColors = { dk1: ink, lt2: paper, accent1: chartReference, accent3: accent };
  if (kind === 'pitch') {
    chartColors.accent1 = accent;
    chartColors.accent3 = ink;
  }
  rewrite('ppt/theme/theme1.xml', (xml) =>
    xml.replace(
      /<a:(dk1|lt2|accent1|accent3)>[\s\S]*?<\/a:\1>/g,
      (_element, slot) => `<a:${slot}><a:srgbClr val="${chartColors[slot]}"/></a:${slot}>`
    )
  );
  rewrite('[Content_Types].xml', (xml) =>
    /Extension="jpg"/.test(xml)
      ? xml
      : xml.replace('</Types>', '<Default Extension="jpg" ContentType="image/jpeg"/></Types>')
  );
  const coverDir = new URL('../../client/assets/template-covers/', import.meta.url);
  [undefined, ...deck.pages].forEach((page, index) => {
    const photos = new Map();
    const addPhoto = (role, filename) => {
      const id = 'rIdPhoto' + role;
      photos.set(id, filename);
      const path = 'ppt/media/' + filename;
      parts[path] ??= readFileSync(new URL(filename, coverDir));
      return id;
    };
    const contents = composePage(deck, page, addPhoto);
    rewrite(`ppt/slides/slide${index + 1}.xml`, (xml) =>
      xml.replace(/<p:cSld\b[^>]*>[\s\S]*?<\/p:cSld>/, contents)
    );
    if (photos.size) {
      const relationships = Array.from(
        photos,
        ([id, filename]) =>
          `<Relationship Id="${esc(id)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${esc(filename)}"/>`
      ).join('');
      rewrite(`ppt/slides/_rels/slide${index + 1}.xml.rels`, (xml) =>
        xml.replace('</Relationships>', relationships + '</Relationships>')
      );
    }
  });
  const doc = openDocument(zipFromParts(parts), host);
  const withChart = applyCommands(
    doc,
    [
      {
        type: 'insertChart',
        slideId: inspectDocument(doc).slides[3].slideId,
        clientRef: '数据对照',
        chartType: 'column',
        ...deck.chart,
        xEmu: emu(48),
        yEmu: emu(128),
        cxEmu: emu(565),
        cyEmu: emu(310)
      }
    ],
    host
  ).output;
  // A zero baseline keeps column heights proportional in PowerPoint and Impress.
  const output = openDocument(withChart, host).parts;
  const chartPart = 'ppt/charts/chart1.xml';
  attachTemplateChartWorkbook(output, chartPart, deck.chart.categories, deck.chart.series);
  output.set(
    chartPart,
    enc.encode(
      dec
        .decode(output.get(chartPart))
        .replace('<a:defRPr>', '<a:defRPr sz="1450">')
        .replace(
          '<c:gapWidth',
          '<c:dLbls><c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/></c:dLbls><c:gapWidth'
        )
        .replace(/(<c:valAx>[\s\S]*?<c:scaling>[\s\S]*?)(<\/c:scaling>)/, '$1<c:min val="0"/>$2')
    )
  );
  return zipFromParts(Object.fromEntries(output));
}
