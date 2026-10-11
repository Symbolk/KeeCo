import { useSearchParams } from 'react-router-dom';
import { List, User, Sparkles } from 'lucide-react';
import { ResourceExplorer } from '../../workspace/ResourceExplorer';
import { HighlightsList } from '../../session/HighlightsList';
import './HighlightsPage.css';
const sections = [
  { value: 'all' as const, label: '全部', icon: List },
  { value: 'mine' as const, label: '我标记的', icon: User },
  { value: 'system' as const, label: '系统发现', icon: Sparkles }
];
export default function HighlightsPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('origin');
  const origin = requested === 'mine' || requested === 'system' ? requested : 'all';
  return (
    <ResourceExplorer
      title="收藏夹"
      section={origin}
      sections={sections}
      onChange={(next) => setParams(next === 'all' ? {} : { origin: next })}
    >
      <div className="personal-highlights">
        <p className="sess-hl-source">汇总你当前有权查看的收藏内容，来源权限始终生效。</p>
        <HighlightsList scope={{ kind: 'personal' }} origin={origin} />
      </div>
    </ResourceExplorer>
  );
}
