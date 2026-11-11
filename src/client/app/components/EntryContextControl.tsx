import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Select, Tag } from '@keeco/components/basic';
import { BookOpen, Layers } from 'lucide-react';
import { getEntryContextOptions, type EntryContextOption } from '@keeco/shared/api';
import { knowledgeBaseCanRetrieve } from '@keeco/plugins/builtin/knowledge/client/api/knowledge';
import { useKnowledgeBases } from '@keeco/plugins/builtin/knowledge/client/hooks';
import './EntryModeControl.css';

export function EntryContextControl({
  value,
  onChange,
  knowledgeIds,
  onKnowledgeChange,
  open,
  onOpenChange,
  disabled = false
}: {
  value: EntryContextOption[];
  onChange: (value: EntryContextOption[]) => void;
  knowledgeIds: string[];
  onKnowledgeChange: (ids: string[]) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [items, setItems] = useState<EntryContextOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [reload, setReload] = useState(0);
  const enabled = open && !disabled;
  const tenant = useKnowledgeBases('tenant', { enabled });
  const self = useKnowledgeBases('self', { enabled });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void getEntryContextOptions(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setItems(result.items);
          setTruncated(result.truncated);
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : '上下文加载失败');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [enabled, reload]);
  const key = (ref: EntryContextOption) => `${ref.kind}:${ref.id}`;
  const options = [...new Map([...value, ...items].map((item) => [key(item), item])).values()];
  const bases = [...(tenant.data ?? []), ...(self.data ?? [])];
  return (
    <>
      <ControlButton
        htmlType="button"
        className="entry-toolbar-action"
        onClick={() => onOpenChange(true)}
        disabled={disabled}
      >
        <Layers size={15} aria-hidden />
        {interfaceCopy('选择上下文')}
        {value.length + knowledgeIds.length ? ` · ${value.length + knowledgeIds.length}` : ''}
      </ControlButton>
      {value.map((ref) => (
        <Tag
          key={key(ref)}
          closable={!disabled}
          onClose={() => onChange(value.filter((item) => key(item) !== key(ref)))}
        >
          {ref.title || ref.id}
        </Tag>
      ))}
      <Modal
        title={interfaceCopy('选择上下文')}
        open={open}
        onCancel={() => onOpenChange(false)}
        onOk={() => onOpenChange(false)}
        okText={interfaceCopy('完成')}
        cancelButtonProps={{ style: { display: 'none' } }}
        overlaySize="standard"
      >
        <p className="entry-context-help">
          {interfaceCopy(
            '选择事项、会话或知识库作为参考。资料中的内容只用于本次需求；也可以在输入框添加文件。'
          )}
        </p>
        {error ? (
          <Alert
            type="error"
            showIcon
            title={error}
            action={
              <Button size="small" onClick={() => setReload((count) => count + 1)}>
                {interfaceCopy('重试')}
              </Button>
            }
          />
        ) : null}
        <label className="entry-context-label" htmlFor="entry-reference-select">
          {interfaceCopy('事项与会话')}
        </label>
        <Select
          id="entry-reference-select"
          aria-label={interfaceCopy('事项与会话上下文')}
          style={{ width: '100%' }}
          mode="multiple"
          value={value.map(key)}
          maxCount={8}
          loading={loading}
          disabled={disabled || loading}
          placeholder={interfaceCopy('搜索并选择参考内容')}
          optionFilterProp="label"
          options={(['matter', 'collaboration'] as const).map((kind) => ({
            label: kind === 'matter' ? interfaceCopy('事项') : interfaceCopy('会话'),
            options: options
              .filter((item) => item.kind === kind)
              .map((item) => ({ value: key(item), label: item.title || item.id }))
          }))}
          onChange={(keys) =>
            onChange(
              keys.flatMap((id: string) => {
                const item = options.find((ref) => key(ref) === id);
                return item ? [item] : [];
              })
            )
          }
          notFoundContent={loading ? '正在加载…' : error ? '加载失败，请重试' : '暂无可用上下文'}
        />
        {truncated ? (
          <p className="entry-context-help">
            {interfaceCopy('显示最近可访问的事项与会话；更早的内容可从对应页面打开后继续。')}
          </p>
        ) : null}
        <label className="entry-context-label" htmlFor="entry-knowledge-select">
          <BookOpen size={14} aria-hidden />
          {interfaceCopy('知识库')}
        </label>
        <Select
          id="entry-knowledge-select"
          aria-label={interfaceCopy('知识库上下文')}
          style={{ width: '100%' }}
          mode="multiple"
          maxCount={8}
          value={knowledgeIds}
          onChange={onKnowledgeChange}
          disabled={disabled}
          loading={tenant.isLoading || self.isLoading}
          optionFilterProp="label"
          placeholder={interfaceCopy('选择需要参考的知识库')}
          options={bases.map((base) => ({
            value: base.id,
            label: base.name,
            disabled: !knowledgeBaseCanRetrieve(base)
          }))}
        />
        {tenant.error || self.error ? (
          <Alert
            type="error"
            title={interfaceCopy('知识库加载失败')}
            action={
              <Button
                size="small"
                onClick={() => {
                  void tenant.refetch();
                  void self.refetch();
                }}
              >
                {interfaceCopy('重试')}
              </Button>
            }
          />
        ) : null}
      </Modal>
    </>
  );
}
