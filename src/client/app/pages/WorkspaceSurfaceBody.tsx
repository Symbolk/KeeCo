import { Alert, Button, Flex, Result, Typography } from 'antd';
import type { ResolvedExperienceSurface, UnifiedWorkspaceRuntimeState } from '@tlaic/shared/agent';
import { ProPageContainer } from '@tlaic/shared/ui';
import { WorkspaceAuthorizedStream } from './WorkspaceAuthorizedStream';
import { WorkspaceEmbeddedFrame } from './WorkspaceEmbeddedFrame';

const { Paragraph, Text } = Typography;

type WorkspaceSurfaceBodyProps = {
  surface: ResolvedExperienceSurface;
  unifiedState: UnifiedWorkspaceRuntimeState;
  stableUrl: string;
  embeddedUrl: string;
  desiredRunning: boolean;
  onActivity: () => void | Promise<unknown>;
  onRetry: () => void;
};

/** Renders the existing closed ExperienceSpec presentation contracts. */
export function WorkspaceSurfaceBody({
  surface,
  unifiedState,
  stableUrl,
  embeddedUrl,
  desiredRunning,
  onActivity,
  onRetry
}: WorkspaceSurfaceBodyProps) {
  const frame = (
    <WorkspaceEmbeddedFrame
      title={surface.title}
      serviceName={surface.serviceName}
      stableUrl={stableUrl}
      embeddedUrl={embeddedUrl}
      presentation={surface.presentation}
      onActivity={onActivity}
    />
  );

  switch (surface.presentation) {
    case 'chat_panel':
      return (
        <Flex vertical gap="small" style={{ width: '100%', minWidth: 0 }}>
          <Alert
            role="status"
            type="info"
            showIcon
            title={surface.title}
            description={`对话表面经 ServiceRoute “${surface.serviceName}” 解析，路径 ${surface.servicePath}。`}
          />
          {frame}
        </Flex>
      );
    case 'api_contract':
      return (
        <ProPageContainer>
          <Paragraph>
            <Text strong>API 表面</Text>
          </Paragraph>
          <Paragraph>
            ServiceRoute <Text code>{surface.serviceName}</Text>
          </Paragraph>
          <Paragraph>
            服务相对路径 <Text code>{surface.servicePath}</Text>
          </Paragraph>
          <Paragraph type="secondary">统一状态 {unifiedState}</Paragraph>
          <Paragraph type="secondary">
            授权目标 <Text code>{embeddedUrl}</Text>
          </Paragraph>
          <Button onClick={onRetry}>刷新</Button>
        </ProPageContainer>
      );
    case 'terminal_session':
    case 'logs_stream':
      return (
        <WorkspaceAuthorizedStream
          title={surface.title}
          surface={surface}
          launchTargetUrl={stableUrl}
          desiredRunning={desiredRunning}
          onActivity={onActivity}
          onRetry={onRetry}
        />
      );
    case 'files_browser':
    case 'metrics_panel':
    case 'embedded_frame':
      return frame;
    case 'top_level_frame':
      return (
        <ProPageContainer>
          <Result
            status="info"
            title={surface.title}
            subTitle="此表面仅允许顶级呈现合同，不会回退为嵌入式 iframe。"
            extra={
              <Button href={embeddedUrl} target="_blank" rel="noreferrer">
                在新窗口打开
              </Button>
            }
          />
        </ProPageContainer>
      );
    default:
      return (
        <Result
          status="warning"
          title="未知展示合同"
          subTitle="ExperienceSpec 声明了无法识别的呈现模式。"
        />
      );
  }
}
