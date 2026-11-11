import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Modal, Select, Tag, Typography } from '@keeco/components/basic';
import { BookOpen } from 'lucide-react';
import { useId } from 'react';
import { Link } from 'react-router-dom';
import { knowledgeBaseCanRetrieve } from '@keeco/plugins/builtin/knowledge/client/api/knowledge';
import { useKnowledgeBases } from '@keeco/plugins/builtin/knowledge/client/hooks';
import './KnowledgeSourcePicker.css';

export function KnowledgeSourcePicker({
  value,
  onChange,
  open,
  onOpenChange,
  disabled = false
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const id = useId();
  const enabled = !disabled && (open || value.length > 0);
  const tenant = useKnowledgeBases('tenant', { enabled });
  const self = useKnowledgeBases('self', { enabled });
  const error = tenant.error || self.error;
  const bases = [...(tenant.data ?? []), ...(self.data ?? [])];
  const options = [
    { label: interfaceCopy('企业知识库'), data: tenant.data ?? [] },
    { label: interfaceCopy('个人知识库'), data: self.data ?? [] }
  ].map(({ label, data }) => ({
    label,
    options: data.map((base) => ({
      value: base.id,
      label: knowledgeBaseCanRetrieve(base)
        ? base.name
        : interfaceCopy('{{v0}}（暂不可检索）', { v0: base.name }),
      disabled: !knowledgeBaseCanRetrieve(base)
    }))
  }));

  return (
    <>
      {value.length ? (
        <div className="knowledge-source-references" aria-label={interfaceCopy('已选知识库')}>
          {value.map((baseId) => (
            <Tag
              key={baseId}
              icon={<BookOpen size={12} aria-hidden />}
              closeIcon={
                disabled ? (
                  false
                ) : (
                  <span
                    aria-label={interfaceCopy('移除知识库 {{v0}}', {
                      v0: bases.find((base) => base.id === baseId)?.name ?? baseId
                    })}
                  >
                    ×
                  </span>
                )
              }
              onClose={(event) => {
                event.preventDefault();
                onChange(value.filter((id) => id !== baseId));
              }}
            >
              <ControlButton
                htmlType="button"
                disabled={disabled}
                onClick={() => onOpenChange(true)}
              >
                {bases.find((base) => base.id === baseId)?.name ?? baseId}
              </ControlButton>
            </Tag>
          ))}
        </div>
      ) : null}
      <Modal
        title={interfaceCopy('选择知识库')}
        open={open}
        onCancel={() => onOpenChange(false)}
        onOk={() => onOpenChange(false)}
        okText={interfaceCopy('完成')}
        cancelButtonProps={{ style: { display: 'none' } }}
        overlaySize="compact"
      >
        <div className="knowledge-source-picker">
          <Typography.Paragraph type="secondary">
            {interfaceCopy(
              '未选择时，AI 会根据任务决定是否检索可访问的知识库。选择后，仅使用所选知识库，最多 8 个。'
            )}
          </Typography.Paragraph>
          <Select
            id={`knowledge-source-${id}`}
            aria-label={interfaceCopy('本次对话使用的知识库')}
            mode="multiple"
            allowClear
            maxCount={8}
            maxTagCount={2}
            maxTagTextLength={24}
            placeholder={interfaceCopy('自动 · 由 AI 按需检索')}
            value={value}
            options={options}
            optionFilterProp="label"
            loading={enabled && (tenant.isLoading || self.isLoading)}
            disabled={disabled}
            onChange={onChange}
            notFoundContent={error ? '知识库加载失败' : '暂无可用知识库'}
          />
          <Link to="/knowledge">{interfaceCopy('管理知识库')}</Link>
          {error ? (
            <Typography.Link
              onClick={() => {
                void tenant.refetch();
                void self.refetch();
              }}
            >
              {interfaceCopy('重新加载')}
            </Typography.Link>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
