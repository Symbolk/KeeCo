import { TextInput } from '@keeco/components/basic/TextFields';
import { Select as AntSelect, Button as TextButton, OutlineButton } from '@keeco/components/basic';
import { ListTree, Replace, Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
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
  readOnly = false,
  children
}: {
  session: OfficeSession;
  onFocusBlock: (id: string) => void;
  activeBlock?: string;
  showLayout?: boolean;
  /** Reading mode keeps find/outline but offers no document-writing entry. */
  readOnly?: boolean;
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
      <div
        className="office-edit-toolbar office-word-navigation office-context-actions office-hover-actions"
        aria-label="文档导航与页面布局"
      >
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          aria-pressed={panel === 'outline'}
          onClick={() => setPanel(panel === 'outline' ? undefined : 'outline')}
          type="text"
        >
          <ListTree size={14} />
          大纲
        </TextButton>
        <TextButton
          autoInsertSpace={false}
          htmlType="button"
          aria-pressed={panel === 'find'}
          onClick={() => setPanel(panel === 'find' ? undefined : 'find')}
          type="text"
        >
          <Search size={14} />
          查找替换
        </TextButton>
        <span className="office-word-layout-options" hidden={!showLayout || readOnly}>
          <AntSelect
            aria-label="纸张大小"
            disabled={locked}
            value={String(layout?.pageSize ?? 'A4')}
            onChange={(selectedValue) =>
              void session.run('transact', {
                commands: [{ type: 'setPageLayout', pageLayout: { pageSize: selectedValue } }]
              })
            }
            options={[
              { value: 'A4', label: <>A4</> },
              { value: 'Letter', label: <>Letter</> },
              ...[
                layout?.pageSize === 'custom' ? { value: 'custom', label: <>自定义纸张</> } : null
              ].filter((option) => option !== null)
            ]}
          />
          <AntSelect
            aria-label="页面方向"
            disabled={locked}
            value={String(layout?.orientation ?? 'portrait')}
            onChange={(selectedValue) =>
              void session.run('transact', {
                commands: [{ type: 'setPageLayout', pageLayout: { orientation: selectedValue } }]
              })
            }
            options={[
              { value: 'portrait', label: <>纵向</> },
              { value: 'landscape', label: <>横向</> }
            ]}
          />
          <AntSelect
            aria-label="页边距"
            disabled={locked}
            value=""
            onChange={(selectedValue) => {
              const margin = Number(selectedValue);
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
            options={[
              { value: '', label: <>页边距</> },
              { value: '72', label: <>常规 · 上下 2.54 / 左右 3.18 cm</> },
              { value: '36', label: <>窄 · 1.27 cm</> },
              { value: '108', label: <>宽 · 3.81 cm</> }
            ]}
          />
        </span>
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
                <OutlineButton
                  autoInsertSpace={false}
                  htmlType="button"
                  key={block.blockId}
                  aria-current={activeBlock === block.blockId ? 'location' : undefined}
                  depth={
                    block.outlineLevel ??
                    Math.max(0, Number(block.style?.match(/Heading([1-6])/i)?.[1] ?? 1) - 1)
                  }
                  onClick={() => onFocusBlock(block.blockId)}
                  type="text"
                >
                  {textOf(block) || '空标题'}
                </OutlineButton>
              ))}
          </nav>
        ) : null}
        {panel === 'find' ? (
          <div
            className="office-word-find"
            role="search"
            aria-label={readOnly ? '查找文档文字' : '查找替换文档文字'}
          >
            <TextInput
              aria-label="查找内容"
              placeholder="查找文档文字"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setNotice('');
              }}
            />
            {readOnly ? null : (
              <TextInput
                aria-label="替换内容"
                placeholder="替换为"
                value={replacement}
                onChange={(event) => setReplacement(event.target.value)}
              />
            )}
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              disabled={!matches.length}
              onClick={() => onFocusBlock(matches[0]!.blockId)}
              type="text"
            >
              定位结果 · {matches.length}
            </TextButton>
            {readOnly ? null : (
              <TextButton
                autoInsertSpace={false}
                htmlType="button"
                disabled={
                  locked || session.dirty || !matchCount || unsafeMatch || [...query].length > 256
                }
                onClick={() => void replaceAll()}
                type="text"
              >
                <Replace size={14} />
                全部替换 · {matchCount}
              </TextButton>
            )}
            {session.dirty ? <span role="status">请先保存当前段落草稿</span> : null}
            {unsafeMatch ? <span role="status">包含不可安全替换或未完整读取的段落</span> : null}
            {notice ? <span role="status">{notice}</span> : null}
            {matches.map((block) => (
              <TextButton
                autoInsertSpace={false}
                key={block.blockId}
                htmlType="button"
                className="office-word-search-result"
                onClick={() => onFocusBlock(block.blockId)}
                type="text"
              >
                {textOf(block).slice(
                  Math.max(0, textOf(block).indexOf(query) - 16),
                  textOf(block).indexOf(query) + query.length + 60
                )}
              </TextButton>
            ))}
          </div>
        ) : null}
        {children}
      </div>
    </>
  );
}
