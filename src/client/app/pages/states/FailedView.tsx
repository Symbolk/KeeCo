import { Button, Card, Result, Typography } from 'antd';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const { Text } = Typography;

interface Props {
  degraded?: boolean;
  /** Problem code from the failing launch, when the server supplied one. */
  failureCode?: string;
}

// A launch the platform cannot perform at all must not be dressed up as a
// transient outage: "the platform is recovering, please wait" would send the
// app into a retry loop that can never succeed.
const launchUnwiredCode = 'aaas_installation_launch_unwired';

export default function FailedView({ degraded, failureCode }: Props) {
  const { t } = useTranslation();
  const unwired = failureCode === launchUnwiredCode;
  let title = t('pages.clawFailed.unavailableTitle');
  let subtitle = t('pages.clawFailed.unavailableSubtitle');
  if (unwired) {
    title = t('pages.clawFailed.launchUnwiredTitle');
    subtitle = t('pages.clawFailed.launchUnwiredSubtitle');
  } else if (degraded) {
    title = t('pages.clawFailed.degradedTitle');
    subtitle = t('pages.clawFailed.degradedSubtitle');
  }

  return (
    <Card className="panel">
      <Result
        status="warning"
        title={title}
        subTitle={subtitle}
        extra={
          <div style={{ marginTop: 16, textAlign: 'left' }}>
            {!unwired && (
              <Button
                type="primary"
                icon={<RefreshCw size={14} />}
                onClick={() => window.location.reload()}
              >
                {t('pages.clawFailed.refreshButton')}
              </Button>
            )}
            <Text type="secondary" style={{ display: 'block', marginTop: 8, fontSize: 12 }}>
              {t('pages.clawFailed.hint')}
            </Text>
          </div>
        }
      />
    </Card>
  );
}
