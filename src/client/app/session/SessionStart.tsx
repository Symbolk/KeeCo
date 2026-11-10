import { localizedAssetField } from '@keeco/contracts';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { type ConversationSpec } from '@keeco/contracts';
import { useTranslation } from 'react-i18next';
import { Button } from '@keeco/components/basic';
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
  const greeting = localizedAssetField(conversation, 'greeting', i18n.language)?.trim();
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
      {greeting ? (
        <header className="sess-start-greeting">
          <h2>{greeting}</h2>
        </header>
      ) : null}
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
