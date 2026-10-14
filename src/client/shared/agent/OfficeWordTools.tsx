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
  /** W-07: every write names its scope — whole document, or the paragraph
   * currently active in the editor (the engine scopes replaceAllText by
   * blockIds, and the button label repeats the scope it will write). */
  const [scope, setScope] = useState<'document' | 'paragraph'>('document');
  const [cursor, setCursor] = useState(0);
  const inspect = session.document?.result?.inspect;
  const blocks = inspect?.blocks ?? [];
  const layout = inspect?.pageLayout;
  const locked = Boolean(
    session.busy || session.conflict || session.uncertain || session.awaitingRefresh
  );
  const textOf = (block: DocxBlock) => session.values[`block:${block.blockId}`] ?? block.text ?? '';
  const allOccurrences = query
    ? blocks.flatMap((block) => {
        if (block.text === undefined) return [];
        const text = textOf(block);
        const found: Array<{ blockId: string; start: number; end: number }> = [];
        let from = 0;
        while (from <= text.length - query.length) {
          const start = text.indexOf(query, from);
          if (start < 0) break;
          found.push({ blockId: block.blockId, start, end: start + query.length });
          from = start + query.length;
        }
        return found;
      })
    : [];
  const scopedOccurrences =
    scope === 'paragraph' && activeBlock
      ? allOccurrences.filter((occurrence) => occurrence.blockId === activeBlock)
      : allOccurrences;
  const occurrenceBlocks = new Map(
    scopedOccurrences.map((occurrence) => [
      occurrence.blockId,
      blocks.find((block) => block.blockId === occurrence.blockId)
    ])
  );
  const matchCount = scopedOccurrences.length;
  const unsafeMatch = [...occurrenceBlocks.values()].some(
    (block) => block?.editable === false || block?.truncated
  );
  const stepOccurrence = (delta: number) => {
    if (!scopedOccurrences.length) return;
    const next = (cursor + delta + scopedOccurrences.length) % scopedOccurrences.length;
    setCursor(next);
    onFocusBlock(scopedOccurrences[next]!.blockId);
  };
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
      commands: [
        {
          type: 'replaceAllText',
          find: query,
          replacement,
          expectedMatches: matchCount,
          ...(scope === 'paragraph' && activeBlock ? { blockIds: [activeBlock] } : {})
        }
      ]
    });
    setNotice(
      saved
        ? `已保存替换 ${matchCount} 处${scope === 'paragraph' ? '（选中段落）' : ''}`
        : '替换未保存，请核对文档状态后重试。'
    );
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
                setCursor(0);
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
            {readOnly ? null : (
              <AntSelect
                aria-label="替换范围"
                disabled={locked}
                value={scope}
                onChange={(selectedValue) => {
                  setScope(selectedValue as 'document' | 'paragraph');
                  setCursor(0);
                }}
                options={[
                  { value: 'document', label: <>全文</> },
                  { value: 'paragraph', disabled: !activeBlock, label: <>选中段落</> }
                ]}
              />
            )}
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="上一处匹配"
              disabled={!scopedOccurrences.length}
              onClick={() => stepOccurrence(-1)}
              type="text"
            >
              上一处
            </TextButton>
            <TextButton
              autoInsertSpace={false}
              htmlType="button"
              aria-label="下一处匹配"
              disabled={!scopedOccurrences.length}
              onClick={() => stepOccurrence(1)}
              type="text"
            >
              下一处
            </TextButton>
            <span className="office-word-match-position" role="status">
              {scopedOccurrences.length
                ? `第 ${Math.min(cursor + 1, scopedOccurrences.length)} / ${scopedOccurrences.length} 处`
                : query
                  ? '无匹配'
                  : ''}
            </span>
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
                {scope === 'paragraph' ? '替换选中段落' : '全部替换（全文）'} · {matchCount}
              </TextButton>
            )}
            {session.dirty ? <span role="status">请先保存当前段落草稿</span> : null}
            {unsafeMatch ? <span role="status">包含不可安全替换或未完整读取的段落</span> : null}
            {notice ? <span role="status">{notice}</span> : null}
            {scopedOccurrences.map((occurrence, index) => {
              const block = occurrenceBlocks.get(occurrence.blockId);
              const text = block ? textOf(block) : '';
              return (
                <TextButton
                  autoInsertSpace={false}
                  key={`${occurrence.blockId}:${occurrence.start}`}
                  htmlType="button"
                  className="office-word-search-result"
                  aria-label={`定位第 ${index + 1} 处`}
                  aria-current={index === cursor ? 'true' : undefined}
                  onClick={() => {
                    setCursor(index);
                    onFocusBlock(occurrence.blockId);
                  }}
                  type="text"
                >
                  {text.slice(Math.max(0, occurrence.start - 16), occurrence.end + 60)}
                </TextButton>
              );
            })}
          </div>
        ) : null}
        {children}
      </div>
    </>
  );
}
