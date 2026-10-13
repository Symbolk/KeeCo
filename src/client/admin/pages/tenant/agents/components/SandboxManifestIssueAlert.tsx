import { Alert, Button, Flex, Typography } from '@keeco/components/basic';
import type { SandboxRuntimePackageDraftIssue } from '@keeco/shared/api';
import {
  resolveManifestPointer,
  type SandboxManifestTabKey
} from '@keeco/shared/authoring/agentWorkflow/model/sandboxManifestPointers';

const { Text } = Typography;

/**
 * Validation codes come from the sandbox package validator, whose messages are
 * English contract text. The localized copy leads, and the original message is
 * kept as detail so nothing more specific than the code is lost.
 */
const ISSUE_COPY: Record<string, string> = {
  PackageContractVersionUnsupported: '清单契约版本不受支持',
  PackageKindInvalid: '清单 kind 不合法',
  PackageFieldRequired: '必填字段缺失',
  PackageValueInvalid: '取值不合法',
  PackageImageDigestRequired: '需要有效的 sha256 镜像摘要（64 位十六进制）',
  PackageDuplicateName: '名称重复',
  PackageUnsafePath: '路径不安全',
  PackageUnsafeIdentity: '运行身份不安全',
  PackageSecretDisclosure: '存在明文密钥泄露风险',
  PackageUnsafeInitialization: '初始化配置不安全',
  PackageUnsafeMode: '文件权限模式不安全',
  PackageDataPreservationRequired: '需要声明数据保留策略',
  PackageProbeRequired: '需要声明健康探针',
  PackageWriteAuthorityConflict: '写入权限声明冲突'
};

export interface SandboxManifestIssueAlertProps {
  issue: SandboxRuntimePackageDraftIssue;
  onJump: (tab: SandboxManifestTabKey, field: string) => void;
  compact?: boolean;
}

export function SandboxManifestIssueAlert({
  issue,
  onJump,
  compact
}: SandboxManifestIssueAlertProps) {
  const target = resolveManifestPointer(issue.path);
  const reason = ISSUE_COPY[issue.code] ?? issue.message;
  const detail = issue.message === reason ? undefined : issue.message;

  return (
    <Alert
      type="error"
      showIcon
      title={`${target.label}：${reason}`}
      action={
        compact ? (
          <Button size="small" onClick={() => onJump(target.tab, target.field)}>
            去修复
          </Button>
        ) : undefined
      }
      description={
        compact ? undefined : (
          <Flex vertical gap={4}>
            {detail ? <Text type="secondary">{detail}</Text> : null}
            <Flex justify="space-between" align="center" wrap gap={8}>
              <Text type="secondary">
                {issue.code} · {issue.path || '/'}
              </Text>
              <Button size="small" type="link" onClick={() => onJump(target.tab, target.field)}>
                定位
              </Button>
            </Flex>
          </Flex>
        )
      }
    />
  );
}
