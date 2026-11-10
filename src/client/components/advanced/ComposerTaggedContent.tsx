import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { ReactNode } from 'react';
import { parseComposerTags, type ComposerTagKind } from './composerTags';
import './ComposerTaggedContent.css';

const COMPOSER_TAG_KIND_LABEL: Record<ComposerTagKind, string> = {
  get agent() {
    return interfaceCopy('智能体');
  },
  get skill() {
    return interfaceCopy('技能');
  },
  get mode() {
    return interfaceCopy('模式');
  },
  get command() {
    return interfaceCopy('指令');
  }
};

export function ComposerTaggedContent({ content, rest }: { content: string; rest?: ReactNode }) {
  useInterfaceLanguage();
  const tags = parseComposerTags(content);
  if (!tags.length) return rest ?? null;
  return (
    <div className="composer-tagged-content">
      <div className="composer-tag-chips" aria-label={interfaceCopy('所选标签')}>
        {tags.map((tag, index) => (
          <span
            key={`${tag.token}:${index}`}
            className={`composer-tag-chip is-${tag.kind}`}
            aria-label={`${COMPOSER_TAG_KIND_LABEL[tag.kind]} ${tag.label}`}
          >
            {tag.token}
          </span>
        ))}
      </div>
      {rest}
    </div>
  );
}
