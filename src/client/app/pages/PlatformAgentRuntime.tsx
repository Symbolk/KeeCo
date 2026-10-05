import { Alert, Button, Card, Flex, Input, Tag, Typography } from 'antd';
import { LockKeyhole, Play, PlugZap, RefreshCcw, Unplug } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { ResolvedExperienceSurface } from '@tlaic/shared/agent';
import {
  useAgentExecution,
  useAgentExecutionPlugins,
  useAgentExecutionResult,
  useCancelAgentExecution,
  useReviseAgentExecutionPlugins,
  useTriggerAgentExecution
} from '@tlaic/shared/hooks';
import {
  createClientCorrelationToken,
  type ExecutionPluginCatalogView,
  type PlatformJsonValue
} from '@tlaic/shared/api';
import { WorkspaceSurfaceBody } from './WorkspaceSurfaceBody';
import { resolveArtifactWorkspace } from './artifactWorkspaceRoute';
import './PlatformAgentRuntime.css';

const { Paragraph, Text, Title } = Typography;

interface PlatformAgentRuntimeProps {
  title: string;
  runtimeRevisionId: string;
  runtimeRevisionDigest: string;
  runtimeSessionId: string;
  triggerId: string;
  triggerKind: 'conversation' | 'http' | 'manual';
  surface: ResolvedExperienceSurface;
}

const terminalStatuses = new Set(['succeeded', 'failed', 'cancelled', 'dead_letter']);

export function PlatformAgentRuntime({
  title,
  runtimeRevisionId,
  runtimeSessionId,
  triggerId,
  triggerKind,
  surface
}: PlatformAgentRuntimeProps) {
  const [question, setQuestion] = useState('');
  const [executionId, setExecutionId] = useState<string>();
  const [pluginActionMessage, setPluginActionMessage] = useState('');
  const trigger = useTriggerAgentExecution();
  const cancel = useCancelAgentExecution();
  const execution = useAgentExecution(executionId, {
    enabled: Boolean(executionId)
  });
  const plugins = useAgentExecutionPlugins(executionId, {
    enabled: Boolean(executionId)
  });
  const revisePlugins = useReviseAgentExecutionPlugins();
  const current = execution.data ?? trigger.data;
  const status = current?.status;
  const running = Boolean(status && !terminalStatuses.has(status));
  const canRevisePlugins = status === 'queued' || status === 'waiting';
  const terminalFailure = status === 'failed' || status === 'dead_letter';
  const cancelled = status === 'cancelled';
  const result = useAgentExecutionResult(executionId, {
    enabled: status === 'succeeded'
  });
  const artifactWorkspace = result.data
    ? resolveArtifactWorkspace(result.data.payload, surface)
    : null;

  async function run() {
    const prompt = question.trim();
    if (!prompt || trigger.isPending) return;
    const nonce = createClientCorrelationToken();
    const admitted = await trigger.mutateAsync({
      runtimeSessionId,
      triggerId,
      kind: triggerKind,
      requestKey: `app:${runtimeRevisionId}:${nonce}`,
      payload: { question: prompt }
    });
    setExecutionId(admitted.id);
  }

  async function cancelExecution() {
    if (!current || terminalStatuses.has(current.status) || cancel.isPending) return;
    await cancel.mutateAsync({
      executionId: current.id,
      expectedVersion: current.version
    });
  }

  async function reviseRuntimePlugins(
    attachPluginIds: string[],
    detachPluginIds: string[],
    successMessage: string
  ) {
    const catalog = plugins.data;
    if (!current || !catalog || !canRevisePlugins || revisePlugins.isPending) return;
    setPluginActionMessage('');
    await revisePlugins.mutateAsync({
      executionId: current.id,
      expectedRevision: catalog.revision,
      revisionToken: catalog.revisionToken,
      attachPluginIds,
      detachPluginIds
    });
    setPluginActionMessage(successMessage);
  }

  async function attachPlugin(pluginId: string, pluginName: string) {
    await reviseRuntimePlugins([pluginId], [], `已把“${pluginName}”插入本次协作`);
  }

  async function detachPlugin(pluginId: string, pluginName: string) {
    await reviseRuntimePlugins([], [pluginId], `已从本次协作拔下“${pluginName}”`);
  }

  async function replacePlugin(
    currentPluginId: string,
    nextPluginId: string,
    nextPluginName: string
  ) {
    await reviseRuntimePlugins([nextPluginId], [currentPluginId], `已换成“${nextPluginName}”`);
  }

  return (
    <Flex vertical gap={16} className="platform-agent-runtime">
      <Card className="platform-agent-runtime__card" variant="outlined">
        <Flex vertical gap={16}>
          <div>
            <Flex align="center" gap={8} wrap="wrap">
              <Title level={4} style={{ margin: 0 }}>
                {title}
              </Title>
              <Tag color="blue">平台原生</Tag>
            </Flex>
            <Paragraph type="secondary" style={{ margin: '8px 0 0' }}>
              这次协作先使用已经装好的插件；进入排队或等待时，可插拔插件会开放“插入、拔下、替换”。
            </Paragraph>
          </div>

          <Input.TextArea
            value={question}
            autoSize={{ minRows: 4, maxRows: 10 }}
            placeholder="输入要交给智能体处理的问题"
            aria-label="智能体输入"
            onChange={(event) => setQuestion(event.target.value)}
          />

          <Flex justify="space-between" align="center" gap={12} wrap="wrap">
            <Text type="secondary">插件变更只影响本次协作，不会改动制作中的智能体。</Text>
            <Flex gap={8}>
              {running && current ? (
                <Button danger loading={cancel.isPending} onClick={() => void cancelExecution()}>
                  取消执行
                </Button>
              ) : null}
              <Button
                type="primary"
                icon={<Play size={15} />}
                loading={trigger.isPending}
                disabled={!question.trim() || running}
                onClick={() => void run()}
              >
                运行智能体
              </Button>
            </Flex>
          </Flex>
        </Flex>
      </Card>

      {trigger.error ? (
        <Alert type="error" showIcon title="执行提交失败" description={trigger.error.message} />
      ) : null}

      {cancel.error ? (
        <Alert type="error" showIcon title="取消执行失败" description={cancel.error.message} />
      ) : null}

      {current ? (
        <Alert
          type={
            status === 'succeeded'
              ? 'success'
              : terminalFailure
                ? 'error'
                : cancelled
                  ? 'warning'
                  : 'info'
          }
          showIcon
          title={
            status === 'succeeded'
              ? '执行成功'
              : status === 'dead_letter'
                ? '执行进入死信'
                : status === 'failed'
                  ? '执行失败'
                  : status === 'waiting'
                    ? '正在等待关联工作完成'
                    : status === 'cancelling'
                      ? '正在停止执行'
                      : cancelled
                        ? '执行已取消'
                        : '执行中'
          }
          description={
            terminalFailure
              ? current.failureCode || 'Runtime Engine 返回失败状态。'
              : `Execution ${current.id} · ${status}`
          }
        />
      ) : null}

      {plugins.data ? (
        <Card
          className="platform-agent-runtime__plugins"
          title="本次协作的插件插槽"
          variant="outlined"
        >
          <Paragraph type="secondary" className="platform-agent-runtime__plugin-guide">
            协作骨架在本次协作中保持稳定；可插拔扩展可以在安全暂停时插入、拔下或替换。
          </Paragraph>
          <div className="platform-agent-runtime__plug-story" aria-label="本次协作的插件变化">
            <RuntimeStoryStep
              icon={<LockKeyhole size={16} />}
              title="已装好的骨架"
              detail="持续服务本次协作"
            />
            <RuntimeStoryStep
              icon={<PlugZap size={16} />}
              title="需要时插入"
              detail="排队或等待时操作"
            />
            <RuntimeStoryStep
              icon={<RefreshCcw size={16} />}
              title="不用就拔下或替换"
              detail="一次完成，不留半成品"
            />
          </div>
          {pluginActionMessage ? (
            <Alert
              className="platform-agent-runtime__plugin-success"
              type="success"
              showIcon
              title={pluginActionMessage}
            />
          ) : null}
          {plugins.data.items.length > 0 ? (
            <Flex vertical gap={12}>
              {plugins.data.items.map((plugin) => {
                const replacements = replacementCandidates(plugin, plugins.data.availableItems);
                return (
                  <div key={plugin.id} className="platform-agent-runtime__plugin">
                    <Flex align="center" justify="space-between" gap={12} wrap="wrap">
                      <div>
                        <Flex align="center" gap={7} wrap="wrap">
                          <Text strong>{plugin.name}</Text>
                          <Tag>{runtimePluginClassification(plugin)}</Tag>
                          <Tag color={plugin.removable ? 'purple' : 'default'}>
                            {plugin.removable ? '本次插入' : '协作骨架'}
                          </Tag>
                        </Flex>
                        <Paragraph
                          type="secondary"
                          className="platform-agent-runtime__plugin-summary"
                        >
                          {plugin.summary}
                        </Paragraph>
                      </div>
                      <Flex align="center" gap={8} wrap="wrap">
                        <Tag>{plugin.providerName}</Tag>
                        <Tag color={plugin.availability === 'ready' ? 'green' : 'orange'}>
                          {plugin.configurationStatus === 'unconfigured'
                            ? '未配置'
                            : plugin.availability === 'ready'
                              ? '可用'
                              : '暂不可用'}
                        </Tag>
                        {canRevisePlugins && plugin.removable ? (
                          <>
                            <select
                              className="platform-agent-runtime__replace"
                              aria-label={`替换${plugin.name}`}
                              value=""
                              disabled={revisePlugins.isPending || replacements.length === 0}
                              onChange={(event) => {
                                const nextId = event.target.value;
                                const next = replacements.find(
                                  (candidate) => candidate.id === nextId
                                );
                                if (next) void replacePlugin(plugin.id, next.id, next.name);
                              }}
                            >
                              <option value="" disabled>
                                {replacements.length ? '替换为…' : '暂无同类替换'}
                              </option>
                              {replacements.map((candidate) => (
                                <option key={candidate.id} value={candidate.id}>
                                  {candidate.name}
                                </option>
                              ))}
                            </select>
                            <Button
                              size="small"
                              icon={<Unplug size={14} />}
                              aria-label={`拔下${plugin.name}`}
                              disabled={revisePlugins.isPending}
                              onClick={() => void detachPlugin(plugin.id, plugin.name)}
                            >
                              拔下
                            </Button>
                          </>
                        ) : null}
                      </Flex>
                    </Flex>
                    <Flex gap={6} wrap="wrap">
                      {plugin.abilities.map((ability) => (
                        <Tag key={`${plugin.id}:${ability.kind}:${ability.id}`} color="blue">
                          {ability.succeededTitle || ability.pendingTitle || ability.id}
                        </Tag>
                      ))}
                    </Flex>
                    {plugin.statusDetail ? (
                      <Text type="secondary">{plugin.statusDetail}</Text>
                    ) : null}
                  </div>
                );
              })}
            </Flex>
          ) : (
            <Text type="secondary">本次协作还没有可显示的插件。</Text>
          )}
          {plugins.data.availableItems.length > 0 ? (
            <Flex vertical gap={10} className="platform-agent-runtime__available">
              <Text strong>待接入插件</Text>
              <Text type="secondary">
                这里只显示允许加入本次协作的扩展。排队或等待时可以插入；协作继续后，操作会暂时关闭。
              </Text>
              {plugins.data.availableItems.map((plugin) => (
                <Flex
                  key={`available:${plugin.id}`}
                  align="center"
                  justify="space-between"
                  gap={12}
                  wrap="wrap"
                  className="platform-agent-runtime__available-item"
                >
                  <div>
                    <Text>{plugin.name}</Text>
                    <Tag>{runtimePluginClassification(plugin)}</Tag>
                    <Text type="secondary"> · {plugin.providerName}</Text>
                    {plugin.statusDetail ? (
                      <div>
                        <Text type="secondary">{plugin.statusDetail}</Text>
                      </div>
                    ) : null}
                  </div>
                  <Button
                    size="small"
                    type="primary"
                    disabled={!plugin.selectable || !canRevisePlugins || revisePlugins.isPending}
                    onClick={() => void attachPlugin(plugin.id, plugin.name)}
                  >
                    {!plugin.selectable
                      ? plugin.configurationStatus === 'unconfigured'
                        ? '未配置 · 不可用'
                        : '暂不可用'
                      : canRevisePlugins
                        ? '插入本次协作'
                        : '当前状态不可接入'}
                  </Button>
                </Flex>
              ))}
            </Flex>
          ) : null}
        </Card>
      ) : null}

      {revisePlugins.error ? (
        <Alert
          type="warning"
          showIcon
          title="插件列表未更新"
          description="运行状态或插件清单刚刚发生变化，列表正在自动刷新，请稍后重试。"
        />
      ) : null}

      {plugins.error ? (
        <Alert
          type="warning"
          showIcon
          title="插件目录暂不可用"
          description="执行不受影响，稍后会自动重新读取。"
        />
      ) : null}

      {result.error ? (
        <Alert type="warning" showIcon title="结果读取失败" description={result.error.message} />
      ) : null}

      {status === 'succeeded' && result.data && artifactWorkspace?.ok ? (
        <WorkspaceSurfaceBody
          surface={surface}
          unifiedState="running"
          stableUrl={artifactWorkspace.stableUrl}
          embeddedUrl={artifactWorkspace.embeddedUrl}
          desiredRunning
          onActivity={() => execution.refetch()}
          onRetry={() => void result.refetch()}
        />
      ) : null}

      {status === 'succeeded' && result.data && artifactWorkspace && !artifactWorkspace.ok ? (
        <Alert
          type="error"
          showIcon
          title="沙箱展示面不可用"
          description={artifactWorkspace.message}
        />
      ) : null}

      {status === 'succeeded' && result.data && artifactWorkspace === null ? (
        <Card className="platform-agent-runtime__result" title="执行结果" variant="outlined">
          <Flex vertical gap={12}>
            <pre className="platform-agent-runtime__output">
              {readablePayload(result.data.payload)}
            </pre>
          </Flex>
        </Card>
      ) : null}
    </Flex>
  );
}

function RuntimeStoryStep({
  icon,
  title,
  detail
}: {
  icon: ReactNode;
  title: string;
  detail: string;
}) {
  return (
    <div>
      <span aria-hidden>{icon}</span>
      <strong>{title}</strong>
      <small>{detail}</small>
    </div>
  );
}

type ExecutionPluginItem = ExecutionPluginCatalogView['items'][number];

function replacementCandidates(
  current: ExecutionPluginItem,
  available: ExecutionPluginCatalogView['availableItems']
) {
  return available.filter(
    (candidate) =>
      candidate.availability === 'ready' &&
      candidate.selectable &&
      candidate.contract === current.contract
  );
}

function runtimePluginClassification(plugin: ExecutionPluginItem) {
  const category = plugin.category.trim() || '插件';
  const contract = plugin.contract.trim();
  return contract ? `${category} · ${contract}` : category;
}

function readablePayload(payload: PlatformJsonValue): string {
  if (typeof payload === 'string') return payload;
  if (payload && !Array.isArray(payload) && typeof payload === 'object') {
    for (const key of ['answer', 'output', 'content', 'text']) {
      const value = payload[key];
      if (typeof value === 'string') return value;
    }
  }
  return JSON.stringify(payload, null, 2);
}
