import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { App, Button, Checkbox, Input, Modal, Select, Switch, Tag } from 'antd';
import { Brain, Globe, Bot, Users, Folder } from 'lucide-react';
import type { MemoryScope, ScopedMemoryRecord } from '@keeco/contracts';
import { scopedMemoryApi } from '../../../shared/api/scopedMemory';
import { createClientIdempotencyKey } from '../../../shared/api/idempotency';
import { ContentState } from '../../../shared/ui/ContentState';
import { ResourceExplorer } from '../../workspace/ResourceExplorer';
import './MemoryPage.css';
import { ProjectMemory } from '../../session/ProjectMemory';

export const scopedMemorySections = [
  { value: 'global' as const, label: '全局记忆', icon: Globe },
  { value: 'team' as const, label: '团队记忆', icon: Users },
  { value: 'personal' as const, label: '个人记忆', icon: Brain },
  { value: 'agent' as const, label: '智能体记忆', icon: Bot },
  { value: 'project' as const, label: '项目记忆', icon: Folder }
];
const descriptions = {
  project: '项目的长期事实与工作约定，仅用于这个项目中自己独立参与的会话。',
  global: '经发布的公共信息，在各应用中共同使用。',
  team: '团队共同维护的内容，只在这个团队有权使用的工作中采用。',
  personal: '你的记忆随个人账号保留。加入或离开团队不会转移它。',
  agent: '服务于指定智能体的工作，归其原有个人或团队所有。'
};
export default function MemoryPage() {
  const { message } = App.useApp();
  const cache = useQueryClient();
  const [params, setParams] = useSearchParams();
  const requested = params.get('section');
  const section: MemoryScope = scopedMemorySections.some((item) => item.value === requested)
    ? (requested as MemoryScope)
    : 'personal';
  const requestedItem = params.get('itemId');
  const openedItem = useRef<string | null>(null);
  const [scopeId, setScopeId] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ScopedMemoryRecord | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [privateNote, setPrivate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [commandId, setCommandId] = useState(() => createClientIdempotencyKey('memory'));
  const scopes = useQuery({ queryKey: ['memory-scopes'], queryFn: scopedMemoryApi.scopes });
  const options = scopes.data?.filter((item) => item.kind === section) ?? [];
  const scope = options.find((item) => item.id === scopeId) ?? options[0];
  const records = useQuery({
    queryKey: ['memory-records', section, scope?.id],
    queryFn: () => scopedMemoryApi.list(scope!),
    enabled: Boolean(scope) && section !== 'project'
  });
  useEffect(() => {
    setSelected(null);
    setEditing(false);
    setSearch('');
  }, [section, scope?.id]);
  const resetCommand = () => setCommandId(createClientIdempotencyKey('memory'));
  const choose = useCallback((record: ScopedMemoryRecord | null) => {
    setSelected(record);
    setTitle(record?.title ?? '');
    setBody(record?.body ?? '');
    setEnabled(record?.enabled ?? true);
    setPrivate(record?.private ?? false);
    setEditing(true);
    setCommandId(createClientIdempotencyKey('memory'));
  }, []);
  useEffect(() => {
    if (!requestedItem || openedItem.current === requestedItem) return;
    const record = records.data?.find((item) => item.id === requestedItem);
    if (record) {
      openedItem.current = requestedItem;
      choose(record);
    }
  }, [requestedItem, records.data, choose]);
  const refresh = () => cache.invalidateQueries({ queryKey: ['memory-records'] });
  const save = async () => {
    if (!scope || !title.trim()) return;
    setSaving(true);
    try {
      const result = await scopedMemoryApi.save({
        commandId,
        ...(selected ? { id: selected.id } : {}),
        expectedRevision: selected?.revision ?? 0,
        scope: { kind: scope.kind, id: scope.id },
        title,
        body,
        enabled,
        private: privateNote
      });
      setSelected({
        id: result.id,
        scope: { kind: scope.kind, id: scope.id },
        title,
        body,
        revision: result.revision,
        enabled,
        private: privateNote,
        deleted: false,
        createdAt: selected?.createdAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      resetCommand();
      await refresh();
      void message.success('记忆已保存');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  };
  const forget = async () => {
    if (!scope || !selected) return;
    setSaving(true);
    try {
      await scopedMemoryApi.forget({
        commandId,
        id: selected.id,
        expectedRevision: selected.revision,
        scope: { kind: scope.kind, id: scope.id }
      });
      setSelected(null);
      setEditing(false);
      setDeleting(false);
      resetCommand();
      await refresh();
      void message.success('已删除，后续工作不再使用');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '删除失败。');
    } finally {
      setSaving(false);
    }
  };
  const visible = (records.data ?? []).filter((record) =>
    `${record.title}\n${record.body ?? ''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())
  );
  return (
    <ResourceExplorer
      title="记忆"
      section={section}
      sections={scopedMemorySections}
      onChange={(next) => {
        setScopeId('');
        setParams({ section: next });
      }}
      actions={
        section === 'project' ? null : (
          <Button type="primary" disabled={!scope?.writable || saving} onClick={() => choose(null)}>
            添加记忆
          </Button>
        )
      }
      footer={
        <span>
          {section === 'project' ? 'Markdown 文本' : `${records.data?.length ?? 0} 条记忆`}
          {scope && !scope.writable ? ' · 只读' : ''}
        </span>
      }
    >
      <div className="scoped-memory">
        <header className="scoped-memory-heading">
          <h1>{scopedMemorySections.find((item) => item.value === section)?.label}</h1>
          <p>{descriptions[section]}</p>
          {options.length > 0 &&
            (section === 'team' ||
              section === 'agent' ||
              section === 'project' ||
              options.length > 1) && (
              <Select
                aria-label={section === 'project' ? '所属项目' : '所属范围'}
                value={scope?.id}
                options={options.map((item) => ({ value: item.id, label: item.label }))}
                onChange={setScopeId}
              />
            )}
        </header>
        {scopes.isLoading ? (
          <ContentState busy title="正在读取记忆" />
        ) : scopes.isError ? (
          <ContentState
            tone="error"
            title="记忆范围读取失败"
            actions={
              <Button type="text" onClick={() => void scopes.refetch()}>
                重试
              </Button>
            }
          />
        ) : !scope ? (
          <ContentState
            title={
              section === 'team'
                ? '尚未加入团队，你仍可使用个人记忆。'
                : section === 'agent'
                  ? '创建智能体后，可在这里管理它的记忆。'
                  : section === 'project'
                    ? '创建项目后，可在这里管理项目记忆。'
                    : '当前没有可用的记忆范围。'
            }
          />
        ) : section === 'project' ? (
          <ProjectMemory key={scope.id} projectId={scope.id} active={scope.writable} />
        ) : (
          <div
            className={`scoped-memory-layout${!editing && !records.data?.length ? ' is-empty' : ''}`}
          >
            <aside className="scoped-memory-list">
              <Input.Search
                aria-label="搜索记忆"
                placeholder="搜索标题或正文"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {records.isLoading ? (
                <ContentState busy title="正在读取记忆" />
              ) : records.isError ? (
                <ContentState
                  tone="error"
                  title="记忆读取失败"
                  actions={
                    <Button type="text" onClick={() => void records.refetch()}>
                      重试
                    </Button>
                  }
                />
              ) : visible.length ? (
                visible.map((record) => (
                  <button
                    aria-label={record.title}
                    aria-pressed={selected?.id === record.id}
                    className={selected?.id === record.id ? 'selected' : ''}
                    key={record.id}
                    onClick={() => choose(record)}
                  >
                    <strong>{record.title}</strong>
                    <span>
                      {record.private ? '仅自己可见' : record.enabled ? '用于相关工作' : '已停用'}
                    </span>
                  </button>
                ))
              ) : (
                <ContentState title={search ? '没有匹配的记忆' : '还没有记忆'} />
              )}
            </aside>
            {(editing || Boolean(records.data?.length)) && (
              <section className="scoped-memory-editor" aria-label="记忆详情">
                {!editing ? (
                  <ContentState title="选择一条记忆，或添加新的记忆" />
                ) : (
                  <>
                    <Input
                      aria-label="记忆标题"
                      placeholder="标题，例如沟通偏好、报告约定"
                      maxLength={200}
                      value={title}
                      disabled={!scope.writable || saving}
                      onChange={(event) => {
                        setTitle(event.target.value);
                        resetCommand();
                      }}
                    />
                    <Input.TextArea
                      aria-label="记忆正文"
                      placeholder="写下希望保留的内容"
                      value={body}
                      disabled={!scope.writable || saving}
                      onChange={(event) => {
                        setBody(event.target.value);
                        resetCommand();
                      }}
                      autoSize={{ minRows: 12, maxRows: 28 }}
                    />
                    <div className="scoped-memory-settings">
                      <Switch
                        aria-label="用于相关工作"
                        checked={enabled}
                        disabled={!scope.writable || saving}
                        onChange={(value) => {
                          setEnabled(value);
                          resetCommand();
                        }}
                      />
                      <span>用于相关工作</span>
                      {section === 'personal' && (
                        <Checkbox
                          checked={privateNote}
                          disabled={!scope.writable || saving}
                          onChange={(event) => {
                            setPrivate(event.target.checked);
                            resetCommand();
                          }}
                        >
                          仅用于自己的私人任务
                        </Checkbox>
                      )}
                      {selected && <Tag>版本 {selected.revision}</Tag>}
                    </div>
                    {scope.writable && (
                      <div className="scoped-memory-actions">
                        <Button
                          type="primary"
                          loading={saving}
                          disabled={!title.trim()}
                          onClick={() => void save()}
                        >
                          保存
                        </Button>
                        {selected && (
                          <Button
                            type="text"
                            danger
                            disabled={saving}
                            onClick={() => {
                              resetCommand();
                              setDeleting(true);
                            }}
                          >
                            删除记忆
                          </Button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </section>
            )}
          </div>
        )}
      </div>
      <Modal
        open={deleting}
        title="删除这条记忆？"
        okText="删除"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        confirmLoading={saving}
        onOk={() => void forget()}
        onCancel={() => setDeleting(false)}
      >
        正文和历史版本将被清除，后续工作不再使用这条记忆。
      </Modal>
    </ResourceExplorer>
  );
}
