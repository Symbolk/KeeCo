import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as TextButton, Popover } from '@keeco/components/basic';
import { TextInput } from '@keeco/components/basic/TextFields';
import { Replace, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { OfficeSlide } from '@keeco/shared/api/types/office';
import type { OfficeSession } from './useOfficeSession';

/**
 * Search counts must match the kernel's searchDeckText exactly: non-overlapping
 * indexOf occurrences over each paragraph's text, restricted to shapes the
 * kernel reports as editableVerified. A mismatch makes the kernel reject the
 * whole transact with textPreconditionFailed, so the UI counts the same way
 * before offering "replace all".
 */
interface DeckSearch {
  matchCount: number;
  unsafe: boolean;
}

function countMatches(slides: OfficeSlide[], find: string): DeckSearch {
  if (!find || /[\r\n]/u.test(find)) return { matchCount: 0, unsafe: false };
  let matchCount = 0;
  let unsafe = false;
  for (const slide of slides) {
    for (const element of slide.elements) {
      const replaceable = element.kind === 'shape' && element.capability === 'editableVerified';
      for (const paragraph of element.paragraphs) {
        let cursor = 0;
        while (cursor <= paragraph.text.length - find.length) {
          const index = paragraph.text.indexOf(find, cursor);
          if (index < 0) break;
          matchCount += 1;
          if (!replaceable) unsafe = true;
          cursor = index + find.length;
        }
      }
    }
  }
  return { matchCount, unsafe };
}

export function OfficePptFindReplace({
  session,
  slide
}: {
  session: OfficeSession;
  slide: OfficeSlide;
}) {
  useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [scope, setScope] = useState<'deck' | 'slide'>('deck');
  const [notice, setNotice] = useState('');
  const inspect = session.document?.result?.inspect;
  const slides = inspect?.slides ?? [];
  const locked = Boolean(
    session.busy || session.conflict || session.uncertain || session.awaitingRefresh
  );
  const scopeSlides =
    scope === 'slide' ? slides.filter((item) => item.slideId === slide.slideId) : slides;
  const search = useMemo(() => countMatches(scopeSlides, query), [scopeSlides, query]);
  const tooLong = [...query].length > 256;
  const disabled = locked || session.dirty || !search.matchCount || search.unsafe || tooLong;

  const replaceAll = async () => {
    const document = session.document;
    if (!document || disabled) return;
    if (session.dirty) {
      setNotice(interfaceCopy('请先保存当前草稿，再执行整篇替换。'));
      return;
    }
    setNotice(interfaceCopy('正在核对命中并保存…'));
    const saved = await session.run('transact', {
      baseVersion: document.version,
      baseDigest: document.digest,
      commands: [
        {
          type: 'replaceAllText',
          find: query,
          replacement,
          expectedMatches: search.matchCount,
          ...(scope === 'slide' ? { slideId: slide.slideId } : {})
        }
      ]
    });
    setNotice(
      saved
        ? interfaceCopy('已保存替换 {{v0}} 处', { v0: search.matchCount })
        : interfaceCopy('替换未保存，请核对文档状态后重试。')
    );
  };

  const content = (
    <div className="office-ppt-find" role="search" aria-label={interfaceCopy('查找替换幻灯片文字')}>
      <TextInput
        aria-label={interfaceCopy('查找内容')}
        placeholder={interfaceCopy('查找幻灯片文字')}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setNotice('');
        }}
      />
      <TextInput
        aria-label={interfaceCopy('替换内容')}
        placeholder={interfaceCopy('替换为')}
        value={replacement}
        onChange={(event) => setReplacement(event.target.value)}
      />
      <TextButton
        type="text"
        size="small"
        aria-pressed={scope === 'slide'}
        onClick={() => setScope(scope === 'slide' ? 'deck' : 'slide')}
      >
        {scope === 'slide' ? interfaceCopy('当前页') : interfaceCopy('整份演示文稿')}
      </TextButton>
      <TextButton
        autoInsertSpace={false}
        htmlType="button"
        disabled={disabled}
        onClick={() => void replaceAll()}
        type="text"
      >
        <Replace size={14} />
        {interfaceCopy('全部替换 · ')}
        {search.matchCount}
      </TextButton>
      {tooLong ? <span role="status">{interfaceCopy('查找内容最多 256 个字符')}</span> : null}
      {search.unsafe ? (
        <span role="status">{interfaceCopy('命中包含不可安全替换的文字，请缩小范围')}</span>
      ) : null}
      {session.dirty ? <span role="status">{interfaceCopy('请先保存当前草稿')}</span> : null}
      {notice ? <span role="status">{notice}</span> : null}
    </div>
  );

  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      open={open}
      onOpenChange={setOpen}
      content={content}
    >
      <TextButton
        type="text"
        aria-label={interfaceCopy('查找替换')}
        title={interfaceCopy('查找和替换')}
        aria-pressed={open}
        onMouseDown={(event) => event.preventDefault()}
      >
        <Search size={14} />
      </TextButton>
    </Popover>
  );
}
