import { useHostFeature } from '@keeco/shared/host/useHostFeature';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import './SessionRecommendations.css';
import { apiGet } from '@keeco/shared/api';

interface Recommendation {
  id: string;
  title: string;
  prompt: string;
  source: '重点';
}
export function SessionRecommendations({
  onSelect,
  disabled,
  projectId,
  sessionId,
  identityKey
}: {
  onSelect: (text: string) => void;
  disabled?: boolean;
  identityKey?: string | undefined;
  projectId?: string | undefined;
  sessionId?: string | undefined;
}) {
  useInterfaceLanguage();
  const available = useHostFeature('sessionRecommendations');
  const key = JSON.stringify([identityKey, projectId, sessionId]);
  const [result, setResult] = useState<{ key: string; cards: Recommendation[] }>({
    key,
    cards: []
  });
  const cards = available && !disabled && result.key === key ? result.cards : [];
  useEffect(() => {
    let active = true;
    let generation = 0;
    setResult({ key, cards: [] });
    if (disabled || !available) return;
    const refresh = () => {
      const current = ++generation;
      void apiGet<{ recommendations: Recommendation[] }>('/api/v1/session-recommendations', {
        query: { projectId, sessionId }
      })
        .then((result) => {
          if (active && current === generation) setResult({ key, cards: result.recommendations });
        })
        .catch(() => {
          if (active && current === generation) setResult({ key, cards: [] });
        });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, [disabled, projectId, sessionId, key, available]);
  if (!cards.length) return null;
  return (
    <div className="session-recommendations" role="group" aria-label={interfaceCopy('为你推荐')}>
      {cards.map((card) => (
        <ControlButton
          key={card.id}
          htmlType="button"
          disabled={disabled}
          onClick={() => onSelect(card.prompt)}
        >
          <span>
            <Sparkles size={18} aria-hidden />
          </span>
          <span>
            <strong>{card.title}</strong>
            <small>{card.source}</small>
          </span>
        </ControlButton>
      ))}
    </div>
  );
}
