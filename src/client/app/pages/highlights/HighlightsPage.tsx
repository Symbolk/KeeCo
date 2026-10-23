import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useSearchParams } from 'react-router-dom';
import { List, User, Sparkles } from 'lucide-react';
import { ResourceExplorer } from '../../workspace/ResourceExplorer';
import { HighlightsList } from '../../session/HighlightsList';
import './HighlightsPage.css';
const sections = [
  {
    value: 'all' as const,
    get label() {
      return interfaceCopy('全部');
    },
    icon: List
  },
  {
    value: 'mine' as const,
    get label() {
      return interfaceCopy('我标记的');
    },
    icon: User
  },
  {
    value: 'system' as const,
    get label() {
      return interfaceCopy('系统发现');
    },
    icon: Sparkles
  }
];
export default function HighlightsPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [params, setParams] = useSearchParams();
  const requested = params.get('origin');
  const origin = requested === 'mine' || requested === 'system' ? requested : 'all';
  return (
    <ResourceExplorer
      title={interfaceCopy('收藏夹')}
      section={origin}
      sections={sections}
      onChange={(next) => setParams(next === 'all' ? {} : { origin: next })}
    >
      <div className="personal-highlights">
        <p className="sess-hl-source">
          {interfaceCopy('汇总你当前有权查看的收藏内容，来源权限始终生效。')}
        </p>
        <HighlightsList scope={{ kind: 'personal' }} origin={origin} />
      </div>
    </ResourceExplorer>
  );
}
