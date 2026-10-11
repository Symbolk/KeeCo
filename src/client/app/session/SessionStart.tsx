import { Link } from 'react-router-dom';
import { SessionRecommendations } from './SessionRecommendations';

export default function SessionStart({
  onSelect,
  disabled,
  projectId,
  sessionId,
  identityKey
}: {
  onSelect?: (text: string) => void;
  disabled?: boolean;
  identityKey?: string | undefined;
  projectId?: string | undefined;
  sessionId?: string | undefined;
}) {
  return (
    <section className="sess-start" aria-label="开始新会话">
      <header className="sess-start-greeting">
        <h2>今天有什么可以帮你？</h2>
        <Link className="sess-text-button" to="/session/heart-to-heart">
          交心
        </Link>
      </header>
      {onSelect ? (
        <SessionRecommendations
          onSelect={onSelect}
          disabled={disabled}
          projectId={projectId}
          sessionId={sessionId}
          identityKey={identityKey}
        />
      ) : null}
    </section>
  );
}
