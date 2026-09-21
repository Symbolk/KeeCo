import { Alert, Button, Card, Result, Spin } from 'antd';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface Props {
  starting?: boolean;
  errorMessage?: string;
  onRetry?: () => void;
}

export default function StartingView({ starting = true, errorMessage, onRetry }: Props) {
  const { t } = useTranslation();
  const title = errorMessage
    ? t('pages.clawStarting.failedTitle')
    : t('pages.clawStarting.startingTitle');
  const subtitle = errorMessage
    ? t('pages.clawStarting.failedSubtitle')
    : t('pages.clawStarting.startingSubtitle');
  const buttonText = errorMessage
    ? t('pages.clawStarting.retryButton')
    : t('pages.clawStarting.startingButton');

  return (
    <Card className="panel">
      <Result
        icon={
          errorMessage ? (
            <AlertTriangle size={48} style={{ color: 'var(--app-warning)' }} />
          ) : (
            <Spin size="large" />
          )
        }
        title={title}
        subTitle={subtitle}
        extra={
          <div className="agent-startup-view">
            {errorMessage && (
              <Alert
                type="warning"
                showIcon
                title={errorMessage}
                style={{ marginBottom: 16, textAlign: 'left' }}
              />
            )}
            <Button
              type="primary"
              icon={<RefreshCw size={14} />}
              loading={starting && !errorMessage}
              onClick={onRetry}
            >
              {buttonText}
            </Button>
          </div>
        }
      />
    </Card>
  );
}
