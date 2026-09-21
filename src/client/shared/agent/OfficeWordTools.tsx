import { useState, type ReactNode } from 'react';
import { ListTree, Replace, Search } from 'lucide-react';
import type { DocxBlock } from '../api/office';
import type { OfficeSession } from './useOfficeSession';

export function officeWordPages(blocks: DocxBlock[]): DocxBlock[][] {
  const pages: DocxBlock[][] = [[]];
  for (const block of blocks) {
    if (block.pageBreakBefore && pages.at(-1)!.length) pages.push([]);
    pages.at(-1)!.push(block);
  }
  return pages;
}

export function OfficeWordTools({
  session,
  onFocusBlock,
  activeBlock,
  showLayout,
  children
}: {
  session: OfficeSession;
  onFocusBlock: (id: string) => void;
  activeBlock?: string;
  showLayout?: boolean;
  children?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [panel, setPanel] = useState<'find' | 'outline' | undefined>();
  const [notice, setNotice] = useState('');
  const inspect = session.document?.result?.inspect;
  const blocks = inspect?.blocks ?? [];
  const layout = inspect?.pageLayout;
  const locked = Boolean(
    session.busy || session.conflict || session.uncertain || session.awaitingRefresh
  );
  const textOf = (block: DocxBlock) => session.values[`block:${block.blockId}`] ?? block.text ?? '';
  const matches = query
    ? blocks.filter((block) => block.text !== undefined && textOf(block).includes(query))
    : [];
  const matchCount = matches.reduce((total, block) => {
    const text = textOf(block);
    return total + (text.length - text.split(query).join('').length) / query.length;
  }, 0);
  const unsafeMatch = matches.some((block) => block.editable === false || block.truncated);
  const replaceAll = async () => {
    const document = session.document;
    if (!document || !query || !matchCount || locked) return;
    if (session.dirty) {
      setNotice('请先保存当前段落草稿，再执行整篇替换。');
      return;
    }
    if (unsafeMatch) {
      setNotice('命中包含不可安全替换或未完整读取的段落，请缩小范围。');
      return;
    }
    setNotice('正在核对命中并保存…');
    const saved = await session.run('transact', {
      baseVersion: document.version,
      baseDigest: document.digest,
      commands: [{ type: 'replaceAllText', find: query, replacement, expectedMatches: matchCount }]
    });
    setNotice(saved ? `已保存替换 ${matchCount} 处` : '替换未保存，请核对文档状态后重试。');
  };
  return (
    <>
      <div className="office-edit-toolbar office-word-navigation" aria-label="文档导航与页面布局">
        <button
          type="button"
          aria-pressed={panel === 'outline'}
          onClick={() => setPanel(panel === 'outline' ? undefined : 'outline')}
        >
          <ListTree size={14} />
          大纲
        </button>
        <button
          type="button"
          aria-pressed={panel === 'find'}
          onClick={() => setPanel(panel === 'find' ? undefined : 'find')}
        >
          <Search size={14} />
          查找替换
        </button>
        <span className="office-word-layout-options" hidden={!showLayout}>
          <select
            aria-label="纸张大小"
            disabled={locked}
            value={layout?.pageSize ?? 'A4'}
            onChange={(event) =>
              void session.run('transact', {
                commands: [{ type: 'setPageLayout', pageLayout: { pageSize: event.target.value } }]
              })
            }
          >
            <option value="A4">A4</option>
            <option value="Letter">Letter</option>
            {layout?.pageSize === 'custom' ? <option value="custom">自定义纸张</option> : null}
          </select>
          <select
            aria-label="页面方向"
            disabled={locked}
            value={layout?.orientation ?? 'portrait'}
            onChange={(event) =>
              void session.run('transact', {
                commands: [
                  { type: 'setPageLayout', pageLayout: { orientation: event.target.value } }
                ]
              })
            }
          >
            <option value="portrait">纵向</option>
            <option value="landscape">横向</option>
          </select>
          <select
            aria-label="页边距"
            disabled={locked}
            value=""
            onChange={(event) => {
              const margin = Number(event.target.value);
              void session.run('transact', {
                commands: [
                  {
                    type: 'setPageLayout',
                    pageLayout: {
                      marginTopPt: margin,
                      marginBottomPt: margin,
                      marginLeftPt: margin === 72 ? 90 : margin,
                      marginRightPt: margin === 72 ? 90 : margin
                    }
                  }
                ]
              });
            }}
          >
            <option value="">页边距</option>
            <option value="72">常规 · 上下 2.54 / 左右 3.18 cm</option>
            <option value="36">窄 · 1.27 cm</option>
            <option value="108">宽 · 3.81 cm</option>
          </select>
        </span>
        <small>
          {blocks.reduce(
            (count, block) => count + [...textOf(block)].filter((char) => !/\s/u.test(char)).length,
            0
          )}{' '}
          字 · {officeWordPages(blocks).length} 个内容页
        </small>
      </div>
      <div className="office-word-workspace">
        {panel === 'outline' ? (
          <nav className="office-word-outline" aria-label="文档大纲">
            <strong>目录</strong>
            {!blocks.some((block) =>
              block.outlineLevel !== undefined
                ? block.outlineLevel < 9
                : /^(Title|Heading[1-6])$/i.test(block.style ?? '')
            ) ? (
              <p>暂无目录。将段落设为标题样式后，会在这里显示。</p>
            ) : null}
            {blocks
              .filter((block) =>
                block.outlineLevel !== undefined
                  ? block.outlineLevel < 9
                  : /^(Title|Heading[1-6])$/i.test(block.style ?? '')
              )
              .map((block) => (
                <button
                  type="button"
                  key={block.blockId}
                  aria-current={activeBlock === block.blockId ? 'location' : undefined}
                  style={{
                    paddingInlineStart:
                      12 +
                      Math.min(
                        6,
                        block.outlineLevel ??
                          Math.max(0, Number(block.style?.match(/Heading([1-6])/i)?.[1] ?? 1) - 1)
                      ) *
                        12
                  }}
                  onClick={() => onFocusBlock(block.blockId)}
                >
                  {textOf(block) || '空标题'}
                </button>
              ))}
          </nav>
        ) : null}
        {panel === 'find' ? (
          <div className="office-word-find" role="search" aria-label="查找替换文档文字">
            <input
              aria-label="查找内容"
              placeholder="查找文档文字"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setNotice('');
              }}
            />
            <input
              aria-label="替换内容"
              placeholder="替换为"
              value={replacement}
              onChange={(event) => setReplacement(event.target.value)}
            />
            <button
              type="button"
              disabled={!matches.length}
              onClick={() => onFocusBlock(matches[0]!.blockId)}
            >
              定位结果 · {matches.length}
            </button>
            <button
              type="button"
              disabled={
                locked || session.dirty || !matchCount || unsafeMatch || [...query].length > 256
              }
              onClick={() => void replaceAll()}
            >
              <Replace size={14} />
              全部替换 · {matchCount}
            </button>
            {session.dirty ? <span role="status">请先保存当前段落草稿</span> : null}
            {unsafeMatch ? <span role="status">包含不可安全替换或未完整读取的段落</span> : null}
            {notice ? <span role="status">{notice}</span> : null}
            {matches.map((block) => (
              <button
                key={block.blockId}
                type="button"
                className="office-word-search-result"
                onClick={() => onFocusBlock(block.blockId)}
              >
                {textOf(block).slice(
                  Math.max(0, textOf(block).indexOf(query) - 16),
                  textOf(block).indexOf(query) + query.length + 60
                )}
              </button>
            ))}
          </div>
        ) : null}
        {children}
      </div>
    </>
  );
}
