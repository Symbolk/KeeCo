import { useQueryClient } from '@tanstack/react-query';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { ConnectionDialogTitle } from '@keeco/components/basic/ConnectionDialogTitle';
import { apiCommand } from '@keeco/shared/api/client';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

export function RevokeMcpApproval({
  grant,
  name,
  disabled
}: {
  grant: {
    installationId: string;
    componentId: string;
    packageDigest: string;
    revision: number;
  };
  name: string;
  disabled?: boolean;
}) {
  const client = useQueryClient();
  return (
    <ConfirmActionButton
      type="primary"
      disabled={disabled}
      confirmTitle={
        <ConnectionDialogTitle disconnect>
          {copy('撤销「{{name}}」的授权？', { name })}
        </ConnectionDialogTitle>
      }
      confirmLabel={copy('撤销授权')}
      confirmContent={copy('撤销后，此插件将无法再通过这项授权访问 MCP 服务。')}
      onConfirm={async () => {
        await apiCommand('/api/v1/mcp/approvals/revoke', {
          installationId: grant.installationId,
          componentId: grant.componentId,
          packageDigest: grant.packageDigest,
          expectedRevision: grant.revision
        });
        await Promise.all(
          [
            'standard-plugin-management',
            'standard-plugin-mcp-access',
            'custom-mcp-connectors',
            'mcp-registry',
            'plugin-installations'
          ].map((key) => client.invalidateQueries({ queryKey: [key] }))
        );
      }}
    >
      {copy('撤销连接授权')}
    </ConfirmActionButton>
  );
}
