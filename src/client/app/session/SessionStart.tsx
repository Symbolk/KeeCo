import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { localizedText, type ConversationSpec } from '@keeco/contracts';
import { useTranslation } from 'react-i18next';
import { Button } from '@keeco/components/basic';
import { Link } from 'react-router-dom';
import { SessionRecommendations } from './SessionRecommendations';

export default function SessionStart({
  onSelect,
  disabled,
  projectId,
  sessionId,
  identityKey,
  conversation
}: {
  conversation?: ConversationSpec;
  onSelect?: (text: string) => void;
  disabled?: boolean;
  identityKey?: string | undefined;
  projectId?: string | undefined;
  sessionId?: string | undefined;
}) {
  useInterfaceLanguage();
  const { i18n } = useTranslation();
  const questions =
    conversation?.suggestedQuestions
      ?.map((text) => localizedText(text, i18n.language))
      .filter(Boolean) ?? [];
  return (
    <section className="sess-start" aria-label={interfaceCopy('开始新会话')}>
      <header className="sess-start-greeting">
        <h2>
          {localizedText(conversation?.greeting, i18n.language) ||
            (i18n.language.startsWith('en')
              ? 'How can I help today?'
              : interfaceCopy('今天有什么可以帮你？'))}
        </h2>
        <Link className="sess-text-button" to="/session/heart-to-heart">
          {interfaceCopy('交心')}
        </Link>
      </header>
      {onSelect && questions.length ? (
        <div>
          {questions.map((text, index) => (
            <Button type="text" key={index} disabled={disabled} onClick={() => onSelect(text)}>
              {text}
            </Button>
          ))}
        </div>
      ) : null}
      {onSelect && !questions.length ? (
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
