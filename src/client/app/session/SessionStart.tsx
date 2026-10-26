import { localizedAssetField } from '@keeco/contracts';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { type ConversationSpec } from '@keeco/contracts';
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
      ?.map((text, index) =>
        localizedAssetField(
          { ...conversation, [`suggestedQuestions.${index}`]: text },
          `suggestedQuestions.${index}`,
          i18n.language
        )
      )
      .filter(Boolean) ?? [];
  return (
    <section className="sess-start" aria-label={interfaceCopy('开始新会话')}>
      <header className="sess-start-greeting">
        <h2>
          {localizedAssetField(conversation, 'greeting', i18n.language) ||
            (i18n.language.startsWith('en')
              ? 'How can I help today?'
              : interfaceCopy('今天有什么可以帮你？'))}
        </h2>
        <Link className="sess-text-button" to="/session/companion">
          {interfaceCopy('知伴')}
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
