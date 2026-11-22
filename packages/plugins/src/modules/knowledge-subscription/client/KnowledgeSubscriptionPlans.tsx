import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import './knowledgeSubscriptionPlans.css';
import { KnowledgeSourceDialog } from './KnowledgeSourceDialog';
import { Check, Clock3, MessageSquare, Pencil, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAutomationResourceChoices } from '@keeco/plugins/automation/client/hooks';
import { knowledgePlanSelection } from '@keeco/contracts';
import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SubscriptionPlan, SubscriptionPlanDirectory } from '@keeco/contracts';
import {
  Alert,
  Button,
  BrandLoading,
  Form,
  Input,
  Modal,
  SaveButton,
  Select,
  TextArea,
  Disclosure
} from '@keeco/components/basic';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

const path = '/api/v1/knowledge-subscription/plans';
export function useKnowledgePlans(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [path, authSubjectId(user), user?.tenantId],
    queryFn: ({ signal }) => apiGet<SubscriptionPlanDirectory>(path, { signal }),
    enabled: enabled && user?.kind === 'local-owner',
    retry: false
  });
}

export function KnowledgePlanPicker({
  value,
  onChange
}: {
  value?: string | undefined;
  onChange(id: string | undefined): void;
}) {
  const plans = useKnowledgePlans();
  const label = useId();
  return (
    <div className="knowledge-plan-picker">
      <label id={label}>{copy('订阅方案')}</label>
      <Select
        aria-labelledby={label}
        value={value ?? ''}
        onChange={(id) => onChange(id || undefined)}
        loading={plans.isLoading}
        disabled={plans.isLoading}
        options={[
          { value: '', label: copy('使用默认来源') },
          ...(value && !plans.data?.plans.some((p) => p.id === value)
            ? [{ value, label: copy('已选方案暂不可用'), disabled: true }]
            : []),
          ...(plans.data?.plans ?? []).map((p) => ({ value: p.id, label: p.name }))
        ]}
      />
      {plans.isError ? <PlanLoadError retry={() => void plans.refetch()} /> : null}
      {plans.data?.plans.length === 0 ? (
        <StatusNotice as="small" tone="neutral">
          {copy('尚未保存订阅方案')}
        </StatusNotice>
      ) : null}
    </div>
  );
}

function PlanLoadError({ retry }: { retry(): void }) {
  return (
    <Alert
      type="error"
      title={copy('订阅方案读取失败')}
      action={
        <Button type="text" onClick={retry}>
          {copy('重试')}
        </Button>
      }
    />
  );
}

type Draft = Pick<SubscriptionPlan, 'name' | 'sources' | 'focus'>;
export function KnowledgePlanManager() {
  const plans = useKnowledgePlans();
  const { user } = useAuth();
  const client = useQueryClient();
  const go = useNavigate();
  const choices = useAutomationResourceChoices(Boolean(plans.data?.plans.length));
  const [addingSource, setAddingSource] = useState(false);
  const [editing, setEditing] = useState<SubscriptionPlan>();
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const formId = useId();
  const start = (plan?: SubscriptionPlan) => {
    setEditing(plan);
    setDraft(
      plan
        ? { name: plan.name, sources: [...plan.sources], focus: plan.focus }
        : { name: '', sources: [], focus: '' }
    );
    setError('');
  };
  const save = async () => {
    if (!draft || !draft.name.trim() || !draft.sources.length || saving) return;
    setSaving(true);
    setError('');
    try {
      const plan = await apiCommand<SubscriptionPlan>(
        editing ? path + '/' + editing.id + '/update' : path,
        editing ? { ...draft, version: editing.version } : draft
      );
      const key = [path, authSubjectId(user), user?.tenantId];
      client.setQueryData<SubscriptionPlanDirectory>(
        key,
        (old) =>
          old && {
            ...old,
            plans: [...old.plans.filter((p) => p.id !== plan.id), plan].sort((a, b) =>
              a.name.localeCompare(b.name)
            )
          }
      );
      void client.invalidateQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: ['automation-resource-choices'] });
      setDraft(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : copy('保存失败，请重试。'));
    } finally {
      setSaving(false);
    }
  };
  const available = plans.data?.sources ?? [];
  return (
    <section className="knowledge-plans" aria-label={copy('订阅方案')}>
      <div className="knowledge-plans-heading">
        <h2>{copy('订阅方案')}</h2>
        <div className="knowledge-plan-controls">
          <Button
            icon={<MessageSquare size={16} />}
            disabled={!plans.data}
            onClick={() =>
              go('/session', {
                state: {
                  launchPrompt: copy('帮我配置知识订阅方案，先看看有哪些新闻来源和已有方案。'),
                  sessionPlugins: [
                    {
                      cordis: { sourceNamespace: 'bundled', packageKey: 'knowledge-subscription' },
                      operations: [
                        'knowledge.plans.list',
                        'knowledge.plans.save',
                        'knowledge.sources.preview',
                        'knowledge.sources.add'
                      ]
                    }
                  ]
                }
              })
            }
          >
            {copy('在会话中配置')}
          </Button>
          <Button disabled={!plans.data} onClick={() => setAddingSource(true)}>
            {copy('添加来源')}
          </Button>
          <Button
            variant="outlined"
            icon={<Plus size={16} />}
            disabled={!plans.data}
            onClick={() => start()}
          >
            {copy('新建方案')}
          </Button>
        </div>
      </div>
      {plans.isLoading && <BrandLoading variant="inline" showLogo={false} tip={copy('加载中')} />}
      {plans.isError && <PlanLoadError retry={() => void plans.refetch()} />}
      {plans.data && !plans.isError && (
        <>
          {!!plans.data.customSources?.length && (
            <Disclosure className="knowledge-saved-sources">
              <Disclosure.Summary>
                {copy('已添加的来源（{{v0}}）', { v0: plans.data.customSources.length })}
              </Disclosure.Summary>
              <ul className="knowledge-source-preview">
                {plans.data.customSources.map((source) => (
                  <li key={source.id}>
                    <a href={source.listing} target="_blank" rel="noreferrer">
                      {source.name}
                    </a>{' '}
                    · {new URL(source.listing).host}
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
          {!available.length && <Alert type="warning" title={copy('暂无已授权的数据源')} />}
          {!plans.data.plans.length && (
            <StatusNotice as="p" tone="neutral" className="knowledge-plans-empty">
              {copy('尚未保存订阅方案')}
            </StatusNotice>
          )}
          {plans.data.plans.map((plan) => (
            <article className="knowledge-plan-card" key={plan.id} aria-label={plan.name}>
              <div className="knowledge-plan-content">
                <div className="knowledge-plan-heading">
                  <strong>{plan.name}</strong>
                  <Button
                    type="text"
                    size="small"
                    icon={<Pencil size={15} />}
                    aria-label={copy('编辑 {{v0}}', { v0: plan.name })}
                    onClick={() => start(plan)}
                  >
                    {copy('编辑')}
                  </Button>
                </div>
                <dl className="knowledge-plan-fields">
                  <dt>{copy('数据源')}</dt>
                  <dd className="knowledge-plan-tags">
                    {plan.sources.map((source) => (
                      <span key={source}>{source}</span>
                    ))}
                  </dd>
                  {plan.focus && (
                    <>
                      <dt>{copy('关注点')}</dt>
                      <dd>{plan.focus}</dd>
                    </>
                  )}
                </dl>
              </div>
              <div className="knowledge-plan-actions">
                <Button
                  variant="outlined"
                  icon={<MessageSquare size={16} />}
                  onClick={() =>
                    go('/session', {
                      state: {
                        launchPrompt: copy('用「{{v0}}」生成本期简报。', { v0: plan.name }),
                        sessionPlugins: [
                          knowledgePlanSelection(plan.id, plans.data?.videoAvailable)
                        ]
                      }
                    })
                  }
                >
                  {copy('在会话中使用')}
                </Button>
                {choices.data?.some(
                  (choice) =>
                    choice.ref.provider === 'knowledge-subscription' && choice.ref.id === plan.id
                ) && (
                  <Button
                    type="text"
                    icon={<Clock3 size={16} />}
                    onClick={() =>
                      go('/?purpose=automation', {
                        state: {
                          purpose: 'automation',
                          launchPrompt: copy('我想定时运行订阅方案「{{v0}}」。', { v0: plan.name })
                        }
                      })
                    }
                  >
                    {copy('设置定时任务')}
                  </Button>
                )}
              </div>
            </article>
          ))}
        </>
      )}
      {addingSource && (
        <KnowledgeSourceDialog
          onCancel={() => setAddingSource(false)}
          onAdded={(name) => {
            const key = [path, authSubjectId(user), user?.tenantId];
            client.setQueryData<SubscriptionPlanDirectory>(
              key,
              (old) =>
                old && {
                  ...old,
                  sources: [...new Set([...old.sources, name])]
                }
            );
            void client.invalidateQueries({ queryKey: key });
            setDraft(
              (current) =>
                current && {
                  ...current,
                  sources:
                    current.sources.length < 12
                      ? [...new Set([...current.sources, name])]
                      : current.sources
                }
            );
            setAddingSource(false);
          }}
        />
      )}
      {draft && !addingSource && (
        <Modal
          open
          onCancel={() => {
            if (!saving) setDraft(undefined);
          }}
          title={copy(editing ? '编辑订阅方案' : '新建订阅方案')}
          overlaySize="compact"
          footer={
            <>
              <Button type="text" disabled={saving} onClick={() => setDraft(undefined)}>
                {copy('取消')}
              </Button>
              <SaveButton
                variant="solid"
                icon={null}
                htmlType="submit"
                form={formId}
                loading={saving}
                disabled={
                  !draft.name.trim() ||
                  !draft.sources.length ||
                  draft.sources.some((s) => !available.includes(s))
                }
              >
                {copy('保存')}
              </SaveButton>
            </>
          }
        >
          <Form id={formId} layout="vertical" onFinish={() => void save()} disabled={saving}>
            <Form.Item label={copy('方案名称')} htmlFor={formId + '-name'} required>
              <Input
                id={formId + '-name'}
                autoFocus
                maxLength={80}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </Form.Item>
            <fieldset className="knowledge-plan-sources">
              <legend>{copy('数据源')}</legend>
              <div className="knowledge-source-options">
                {[...new Set([...available, ...draft.sources])].map((source) => {
                  const selected = draft.sources.includes(source);
                  return (
                    <Button
                      key={source}
                      htmlType="button"
                      color={selected ? 'primary' : 'default'}
                      variant={selected ? 'filled' : 'outlined'}
                      disabled={!selected && draft.sources.length >= 12}
                      aria-pressed={selected}
                      icon={selected ? <Check size={14} /> : undefined}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          sources: selected
                            ? draft.sources.filter((s) => s !== source)
                            : [...draft.sources, source]
                        })
                      }
                    >
                      {source}
                      {!available.includes(source) && ' · ' + copy('不可用')}
                    </Button>
                  );
                })}
                <Button type="text" icon={<Plus size={14} />} onClick={() => setAddingSource(true)}>
                  {copy('添加来源')}
                </Button>
              </div>
              {draft.sources.length >= 12 && <small>{copy('每个方案最多选择 12 个来源')}</small>}
            </fieldset>
            <Form.Item label={copy('关注点')} htmlFor={formId + '-focus'}>
              <TextArea
                id={formId + '-focus'}
                maxLength={1200}
                rows={3}
                value={draft.focus}
                onChange={(e) => setDraft({ ...draft, focus: e.target.value })}
              />
            </Form.Item>
            {error && <Alert type="error" title={error} />}
          </Form>
        </Modal>
      )}
    </section>
  );
}
