import { StatusSteps, Typography } from '@keeco/components/basic';
import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BrandLoading } from '@keeco/components/basic';
import './AgentLaunchProgress.css';

const { Paragraph } = Typography;

export interface AgentLaunchProgressProps {
  title: string;
  description?: string;
  busy?: boolean;
  currentStep?: number;
  status?: 'wait' | 'process' | 'finish' | 'error';
  tone?: 'default' | 'warning' | 'error' | 'success';
}

export function AgentLaunchProgress({
  title,
  description,
  busy = true,
  currentStep,
  status = 'process',
  tone = 'default'
}: AgentLaunchProgressProps) {
  const { t } = useTranslation();
  const launchSteps = [
    { title: t('pages.agentCenterAccess.confirmAgent') },
    { title: t('pages.agentCenterAccess.prepareEntry') },
    { title: t('pages.agentCenterAccess.enterAgent') }
  ];
  const stepItems =
    tone === 'warning' && currentStep !== undefined
      ? launchSteps.map((step, index) =>
          index === currentStep
            ? { ...step, icon: <TriangleAlert className="agent-launch-step-warning-icon" /> }
            : step
        )
      : launchSteps;

  return (
    <div
      className={[
        'agent-launch-progress',
        `agent-launch-progress-${status}`,
        tone === status ? null : `agent-launch-progress-${tone}`
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <BrandLoading
        className="agent-launch-progress-loading"
        variant="inline"
        tip={title}
        label={title}
        aria-busy={busy}
      />

      {currentStep === undefined ? null : (
        <StatusSteps
          tone={tone}
          className="agent-launch-progress-steps"
          aria-label={t('pages.agentCenterAccess.launchProgressLabel')}
          current={currentStep}
          status={status}
          responsive
          items={stepItems}
        />
      )}

      {description ? (
        <Paragraph className="agent-launch-progress-description" type="secondary">
          {description}
        </Paragraph>
      ) : null}
    </div>
  );
}
