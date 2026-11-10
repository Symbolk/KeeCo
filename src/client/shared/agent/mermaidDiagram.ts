import { type MessageAppearance, messageAppearance } from './messageAppearance';

const flowchartFence = 'flowchart';
const mermaidFence = 'mermaid';

export function isDiagramFenceLanguage(language: string) {
  const normalized = language.toLowerCase();
  return normalized === mermaidFence || normalized === flowchartFence;
}

export function mermaidDefinition(language: string, code: string) {
  if (language.toLowerCase() !== flowchartFence) return code;
  if (/^\s*(?:flowchart|graph)\b/i.test(code)) return code;
  return `flowchart LR\n${code}`;
}

let mermaidModule: Promise<typeof import('mermaid').default> | undefined;
let renderSeq = 0;

async function loadMermaid(appearance: MessageAppearance) {
  mermaidModule ??= import('mermaid').then((mod) => mod.default);
  const mermaid = await mermaidModule;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const fontFamily = read('--tlaic-font-family', 'sans-serif');
  const fontSize = parseFloat(read('--tlaic-font-size', '14px'));
  const dark = appearance === 'dark';
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    fontFamily,
    fontSize,
    themeVariables: {
      darkMode: dark,
      fontFamily,
      fontSize: `${fontSize}px`,
      primaryColor: read('--tlaic-color-bg-container', dark ? '#171717' : '#ffffff'),
      primaryTextColor: read('--tlaic-color-text-body', dark ? '#ededed' : '#171717'),
      primaryBorderColor: read('--tlaic-color-primary', '#3264d6'),
      lineColor: read('--tlaic-color-primary', '#3264d6')
    },
    flowchart: {
      htmlLabels: true,
      nodeSpacing: 24,
      padding: 8,
      rankSpacing: 28,
      useMaxWidth: false
    }
  });
  return mermaid;
}

function viewBoxWidth(attrs: string) {
  const raw = /\bviewBox=(["'])([\d.\s-]+)\1/i.exec(attrs)?.[2];
  if (!raw) return undefined;
  const width = Number(raw.trim().split(/\s+/)[2]);
  return Number.isFinite(width) && width > 0 ? String(width) : undefined;
}

export function fitMermaidSvg(svg: string) {
  return svg.replace(/<svg\b([^>]*)>/i, (_match, rawAttrs: string) => {
    const intrinsicWidth = viewBoxWidth(rawAttrs);
    let attrs = String(rawAttrs)
      .replace(/\sheight(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '')
      .replace(/\swidth(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '');
    if (/style=/i.test(attrs)) {
      attrs = attrs.replace(
        /style=(["'])([\s\S]*?)\1/i,
        (_unused, quote: string, style: string) => {
          const cleaned = style
            .split(';')
            .map((part) => part.trim())
            .filter((part) => part && !/^(?:height|max-width|width)\s*:/i.test(part))
            .join('; ');
          return cleaned ? `style=${quote}${cleaned}${quote}` : '';
        }
      );
    }
    return `<svg${attrs}${intrinsicWidth ? ` width="${intrinsicWidth}"` : ''}>`;
  });
}

export async function renderMermaidSvg(
  definition: string,
  appearance: MessageAppearance = messageAppearance()
) {
  const mermaid = await loadMermaid(appearance);
  renderSeq += 1;
  const { svg } = await mermaid.render(`agentMermaid${renderSeq}`, definition);
  return fitMermaidSvg(svg);
}
