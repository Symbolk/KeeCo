import { Flex } from '@keeco/components/basic';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AgentLaunchProgress, type AgentLaunchProgressProps } from './AgentLaunchProgress';
import './AgentLaunchStage.css';

export interface AgentLaunchStageProps extends Pick<
  AgentLaunchProgressProps,
  'title' | 'description' | 'busy' | 'currentStep' | 'status' | 'tone'
> {
  agentName: string;
  detail?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function AgentLaunchStage({
  agentName,
  detail,
  actions,
  className,
  ...progressProps
}: AgentLaunchStageProps) {
  const { t } = useTranslation();
  return (
    <section
      className={['agent-launch-stage', className].filter(Boolean).join(' ')}
      role="region"
      aria-label={t('pages.agentCenterAccess.launchStatusLabel', { agentName })}
      aria-busy={progressProps.busy ?? true}
    >
      <div className="agent-launch-stage-shell agent-launch-progress-shell">
        <Flex className="agent-launch-stage-content" vertical gap={20}>
          <AgentLaunchProgress {...progressProps} />
          {detail ? <div className="agent-launch-stage-detail">{detail}</div> : null}
          {actions ? (
            <Flex className="agent-launch-stage-actions" justify="center" gap={10} wrap="wrap">
              {actions}
            </Flex>
          ) : null}
        </Flex>
      </div>
    </section>
  );
}
