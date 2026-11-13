import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AppInstallation, ApplicationMcpApprovalView } from '@keeco/contracts';
import { Button, ContentState, Select } from '@keeco/components/basic';
import { applicationsApi } from '@keeco/shared/api/applications';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { applicationError } from './presentation';
import './McpToolSelection.css';

export function McpToolSelection({
  installation,
  componentKey,
  connectionKey,
  approval,
  scope,
  requiredTools
}: {
  installation: AppInstallation;
  componentKey: string;
  connectionKey: string;
  approval: ApplicationMcpApprovalView;
  scope: readonly string[];
  requiredTools: readonly string[];
}) {
  const client = useQueryClient();
  const [selected, setSelected] = useState<string[] | null>(null);
  const catalog = useQuery({
    queryKey: [...scope, 'mcp-tools', installation.id, componentKey, approval.revision],
    queryFn: ({ signal }) => applicationsApi.mcpTools(installation.id, componentKey, signal)
  });
  const save = useMutation({
    mutationFn: async () => {
      const saved = await applicationsApi.selectMcpTools(
        installation.id,
        componentKey,
        installation.controlRevision,
        approval.revision,
        selected ?? approval.tools
      );
      await applicationsApi.bindConnection(installation.id, {
        expectedRevision: installation.controlRevision,
        key: connectionKey,
        authority: { service: 'keeco.mcp', reference: saved.id },
        configuration: {}
      });
    },
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: scope });
      setSelected(null);
    }
  });
  return (
    <div className="application-form application-mcp-tool-selection">
      <label htmlFor={`mcp-tools-${componentKey}`}>{copy('服务提供的工具')}</label>
      {catalog.isError ? (
        <ContentState
          tone="error"
          title={copy('工具目录读取失败')}
          actions={<Button onClick={() => void catalog.refetch()}>{copy('重试')}</Button>}
        />
      ) : (
        <>
          <Select
            id={`mcp-tools-${componentKey}`}
            className="application-mcp-tool-select"
            mode="multiple"
            virtual={false}
            value={selected ?? approval.tools}
            loading={catalog.isPending}
            disabled={catalog.isPending || save.isPending}
            onChange={setSelected}
            options={(catalog.data ?? []).map((tool) => ({
              value: tool.name,
              disabled: requiredTools.includes(tool.name),
              label: tool.name,
              description: tool.description
            }))}
            optionRender={(option) => (
              <div className="application-mcp-tool-option">
                <span>{option.data.label}</span>
                {option.data.description && (
                  <span className="application-mcp-tool-description">
                    {option.data.description}
                  </span>
                )}
              </div>
            )}
          />
          <p>{copy('保存工具范围不会授予调用权限。请在下方访问权限中授权。')}</p>
          <Button
            disabled={selected === null || catalog.isPending}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {copy('保存工具范围')}
          </Button>
        </>
      )}
      {save.isError && <ContentState tone="error" title={applicationError(save.error)} />}
    </div>
  );
}
