import { Button, Drawer, Flex, Segmented, Space, Tag, Typography } from '@keeco/components/basic';
import { useMemo, useState } from 'react';
import type {
  SandboxPackageManifest,
  SandboxRuntimePackageDraftValidation
} from '@keeco/shared/api';
import { useResponsiveDrawerWidth } from '@keeco/components/basic';
import {
  diffCanonicalJsonLines,
  formatCanonicalJson
} from '@keeco/shared/authoring/agentWorkflow/model/sandboxManifestDiff';
import { serializeManifestYaml } from '@keeco/shared/authoring/agentWorkflow/model/sandboxManifestYaml';
import type { SandboxManifestTabKey } from '@keeco/shared/authoring/agentWorkflow/model/sandboxManifestPointers';
import { SandboxManifestIssueAlert } from './SandboxManifestIssueAlert';

const { Text } = Typography;

export interface SandboxManifestPreviewDrawerProps {
  open: boolean;
  onClose: () => void;
  current: SandboxPackageManifest;
  baseline: SandboxPackageManifest;
  validation?: SandboxRuntimePackageDraftValidation;
  validating?: boolean;
  digest?: string;
  onJumpToIssue: (tab: SandboxManifestTabKey, field: string) => void;
}

type PreviewMode = 'diff' | 'yaml' | 'json';

export function SandboxManifestPreviewDrawer({
  open,
  onClose,
  current,
  baseline,
  validation,
  validating,
  digest,
  onJumpToIssue
}: SandboxManifestPreviewDrawerProps) {
  const drawerSize = useResponsiveDrawerWidth('56vw');
  const [mode, setMode] = useState<PreviewMode>('diff');

  const currentJson = useMemo(() => formatCanonicalJson(current), [current]);
  const baselineJson = useMemo(() => formatCanonicalJson(baseline), [baseline]);
  const yamlText = useMemo(
    () => serializeManifestYaml(current as unknown as Parameters<typeof serializeManifestYaml>[0]),
    [current]
  );
  const diffRows = useMemo(
    () => diffCanonicalJsonLines(baselineJson, currentJson),
    [baselineJson, currentJson]
  );
  const issues = validation?.issues ?? [];
  const shownDigest = validation?.digest || digest || '—';

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="运行包清单预览"
      size={drawerSize}
      destroyOnHidden
      className="agent-sandbox-manifest-preview-drawer"
      footer={
        <Flex justify="space-between" align="center" wrap gap={8}>
          <Space size={8} wrap>
            <Text type="secondary">摘要</Text>
            <Text copyable={{ text: shownDigest }} code>
              {shownDigest}
            </Text>
            {validation ? (
              <Tag color={validation.valid ? 'success' : 'error'}>
                {validation.valid ? '校验通过' : '校验失败'}
              </Tag>
            ) : null}
            {validating ? <Tag>校验中…</Tag> : null}
          </Space>
          <Button onClick={onClose}>关闭</Button>
        </Flex>
      }
    >
      <Space orientation="vertical" size={12} className="agent-sandbox-list-stack">
        <Segmented
          value={mode}
          options={[
            { label: '相对基线差异', value: 'diff' },
            { label: 'YAML', value: 'yaml' },
            { label: '规范 JSON', value: 'json' }
          ]}
          onChange={(value) => setMode(value as PreviewMode)}
        />

        {issues.length > 0 ? (
          <Space orientation="vertical" size={8} className="agent-sandbox-list-stack">
            {issues.map((issue) => (
              <SandboxManifestIssueAlert
                key={`${issue.path}:${issue.code}`}
                issue={issue}
                onJump={onJumpToIssue}
              />
            ))}
          </Space>
        ) : null}

        {mode === 'yaml' ? <PreviewBlock label="YAML" text={yamlText} /> : null}
        {mode === 'json' ? (
          <PreviewBlock label="规范 JSON" text={validation?.canonicalJson || currentJson} />
        ) : null}
        {mode === 'diff' ? (
          <div className="agent-sandbox-manifest-preview-shell">
            <Flex
              justify="space-between"
              align="center"
              className="agent-sandbox-manifest-preview-toolbar"
            >
              <Text type="secondary">相对已安装/基线清单</Text>
              <Text
                copyable={{
                  text: diffRows.map((row) => row.text).join('\n')
                }}
                type="secondary"
              >
                复制
              </Text>
            </Flex>
            <pre className="agent-sandbox-manifest-preview">
              {diffRows.map((row, index) => (
                <div
                  key={`${row.kind}-${index}`}
                  className={`agent-sandbox-diff-line agent-sandbox-diff-${row.kind}`}
                >
                  {row.text}
                </div>
              ))}
            </pre>
          </div>
        ) : null}
      </Space>
    </Drawer>
  );
}

function PreviewBlock({ label, text }: { label: string; text: string }) {
  return (
    <div className="agent-sandbox-manifest-preview-shell">
      <Flex
        justify="space-between"
        align="center"
        className="agent-sandbox-manifest-preview-toolbar"
      >
        <Text type="secondary">{label}</Text>
        <Text copyable={{ text }} type="secondary">
          复制
        </Text>
      </Flex>
      <pre className="agent-sandbox-manifest-preview">{text}</pre>
    </div>
  );
}
