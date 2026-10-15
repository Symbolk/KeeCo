import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { UnifiedSearchInput } from '../../basic/UnifiedSearchInput';
import { useId, useState } from 'react';
import { Search } from 'lucide-react';
import './SearchCard.css';

/** Fixed external destination. Model output supplies text, never a URL or script. */
export default function BaiduSearchCard({ query: initialQuery }: { query: string }) {
  const inputId = useId();
  const [query, setQuery] = useState(initialQuery);
  return (
    <section className="genui-search-card" aria-label="百度一下">
      <header>
        <Search size={20} aria-hidden />
        <strong>百度一下</strong>
      </header>
      <form
        action="https://www.baidu.com/s"
        method="get"
        target="_blank"
        rel="noopener noreferrer"
        onSubmit={(event) => {
          if (!query.trim()) event.preventDefault();
        }}
      >
        <label htmlFor={inputId}>搜索内容</label>
        <div className="genui-search-controls">
          <UnifiedSearchInput
            type="search"
            aria-label="搜索内容"
            id={inputId}
            name="wd"
            value={query}
            maxLength={500}
            required
            placeholder="输入你想了解的内容"
            onChange={setQuery}
          />
        </div>
        <p>将在新标签页打开百度，仅发送你提交的搜索词。</p>
        <footer className="genui-search-actions">
          <ControlButton htmlType="submit" color="primary" disabled={!query.trim()}>
            百度一下
          </ControlButton>
        </footer>
      </form>
    </section>
  );
}
