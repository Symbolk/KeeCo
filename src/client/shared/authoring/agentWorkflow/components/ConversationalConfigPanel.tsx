import { App, Button, Form, Input, Popover, Select, Upload } from 'antd';
import { ImagePlus, Rocket, Save } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { AgentSpec } from '@tlaic/shared/agent-lifecycle';
import type {
  AuthorizedModelAuthoringView,
  AgentPluginView,
  TenantSkillView
} from '@tlaic/shared/api';
import { DEFAULT_AGENT_AVATARS } from '@tlaic/shared/ui';
import {
  applySystemPromptToGraph,
  isUnresolvedStudioModelDependency,
  readModelDependencyId
} from '../model/conversationalTemplate';
import { PluginConfigSection } from './PluginConfigSection';
import { RuntimeConfigSection } from './RuntimeConfigSection';

const { TextArea } = Input;

export interface ConversationalConfigPanelProps {
  spec: AgentSpec;
  agentName: string;
  syncKey: string;
  tenantId: string;
  currentAgentId?: string;
  boundWorkflowId?: string;
  models: AuthorizedModelAuthoringView[];
  modelsLoading?: boolean;
  plugins: AgentPluginView[];
  skills: TenantSkillView[];
  pluginsLoading?: boolean;
  skillsLoading?: boolean;
  avatarUrl: string;
  disabled?: boolean;
  dirty?: boolean;
  saveLoading?: boolean;
  saveDisabled?: boolean;
  publishLoading?: boolean;
  /** Gate the secondary action (e.g. runtime package must validate before apply). */
  publishDisabled?: boolean;
  workflowEditorHref: (workflowId?: string) => string;
  headerExtra?: ReactNode;
  /**
   * Model dependency currently bound by the spec. Conversational specs resolve it
   * from the graph; the sandbox ArtifactExecution path reads a different node, so
   * the owning page supplies it.
   */
  modelDependencyId?: string;
  /** Used for local IM channel / workflow draft persistence until backend lands. */
  studioStorageKey?: string;
  onPluginCatalogRequest: (kind: 'plugin' | 'skill') => void;
  onAvatarChange: (avatarUrl: string) => void;
  onChange: (spec: AgentSpec) => void;
  onModelChange: (modelCatalogId?: string) => Promise<void> | void;
  onSave: () => void;
  /** Strong publish path (model / AgentSpec gates); always shown next to 保存. */
  onPublish: () => void;
  /** Hide workflow bind controls (sandbox-package Workspace). */
  hideWorkflow?: boolean;
  /** Hide system prompt editor (sandbox-package Workspace). */
  hideSystemPrompt?: boolean;
  /** Hide conversational model picker (sandbox ArtifactExecution path). */
  hideModel?: boolean;
  /** Hide plugin/skill/workflow plugin section. */
  hidePlugins?: boolean;
  /** Force sandbox on and disable the switch. */
  sandboxLocked?: boolean;
  /** Label for the secondary action button (default 发布). */
  publishLabel?: string;
  /** Extra rows rendered inside runtime config (e.g. sandbox workspace entry service). */
  runtimeRows?: ReactNode;
  /** Extra section rendered before runtime config (e.g. tenant-editable settings). */
  beforeRuntime?: ReactNode;
  /** Extra section rendered after runtime config (e.g. read-only package materials). */
  afterRuntime?: ReactNode;
}

interface ConfigFormValues {
  name: string;
  description: string;
  systemPrompt: string;
  modelCatalogId?: string;
  sandbox: boolean;
}

function valuesFromSpec(
  spec: AgentSpec,
  agentName: string,
  models: AuthorizedModelAuthoringView[],
  boundModelDependencyId?: string
) {
  const modelDependencyId = boundModelDependencyId ?? readModelDependencyId(spec);
  const selectedModel = isUnresolvedStudioModelDependency(modelDependencyId)
    ? undefined
    : (models.find(({ modelCatalogId }) => modelCatalogId?.toLowerCase() === modelDependencyId) ??
      models.find(({ modelCatalogId }) => modelCatalogId === modelDependencyId));
  return {
    name: spec.metadata.name || agentName,
    description: spec.metadata.description ?? '',
    systemPrompt: spec.instructions.system,
    modelCatalogId: selectedModel?.modelCatalogId,
    sandbox: Boolean(spec.executionRequirements.sandbox)
  } satisfies ConfigFormValues;
}

export function ConversationalConfigPanel({
  spec,
  agentName,
  syncKey,
  tenantId,
  currentAgentId,
  boundWorkflowId,
  models,
  modelsLoading,
  plugins,
  skills,
  pluginsLoading,
  skillsLoading,
  avatarUrl,
  disabled,
  dirty,
  saveLoading,
  saveDisabled,
  publishLoading,
  publishDisabled = false,
  workflowEditorHref,
  headerExtra,
  modelDependencyId,
  studioStorageKey = 'create-draft',
  onPluginCatalogRequest,
  onAvatarChange,
  onChange,
  onModelChange,
  onSave,
  onPublish,
  hideWorkflow = false,
  hideSystemPrompt = false,
  hideModel = false,
  hidePlugins = false,
  sandboxLocked = false,
  publishLabel = '发布',
  runtimeRows,
  beforeRuntime,
  afterRuntime
}: ConversationalConfigPanelProps) {
  const { message } = App.useApp();
  const [form] = Form.useForm<ConfigFormValues>();
  const [modelChanging, setModelChanging] = useState(false);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);

  useEffect(() => {
    const resolved = valuesFromSpec(spec, agentName, models, modelDependencyId);
    const current = form.getFieldValue('modelCatalogId') as string | undefined;
    // Keep model changes made from the debug panel and late-loaded catalog
    // options synchronized with this form without inventing a default.
    const patch: Partial<ConfigFormValues> = {};
    if (resolved.modelCatalogId !== current) {
      patch.modelCatalogId = resolved.modelCatalogId;
    }
    if (sandboxLocked && form.getFieldValue('sandbox') !== true) {
      patch.sandbox = true;
    }
    if (Object.keys(patch).length > 0) {
      form.setFieldsValue(patch);
    }
  }, [agentName, form, modelDependencyId, models, sandboxLocked, spec]);

  function commit(changed: Partial<ConfigFormValues>) {
    const values = {
      ...valuesFromSpec(spec, agentName, models, modelDependencyId),
      ...form.getFieldsValue(),
      ...changed,
      ...(sandboxLocked ? { sandbox: true } : {})
    };
    const sandbox = sandboxLocked ? true : values.sandbox;
    const systemPrompt = hideSystemPrompt ? spec.instructions.system : values.systemPrompt;
    let next: AgentSpec = {
      ...spec,
      metadata: {
        ...spec.metadata,
        name: values.name.trim() || spec.metadata.name,
        description: values.description.trim(),
        key: spec.metadata.key
      },
      instructions: {
        system: systemPrompt,
        guardrails: spec.instructions.guardrails
      },
      executionRequirements: {
        ...spec.executionRequirements,
        sandbox,
        networkPolicy: sandbox ? 'declared' : 'denied'
      },
      experience: {
        ...spec.experience,
        surfaces: spec.experience.surfaces.map((surface) =>
          surface.kind === 'chat' || surface.kind === 'workspace'
            ? { ...surface, title: values.name.trim() || surface.title }
            : surface
        )
      }
    };
    if (next.conversation !== undefined) {
      delete next.conversation;
    }

    if (!hideSystemPrompt) {
      next = applySystemPromptToGraph(next, systemPrompt);
    }

    onChange(next);
  }

  async function changeModel(modelCatalogId?: string) {
    const previous = valuesFromSpec(spec, agentName, models, modelDependencyId).modelCatalogId;
    setModelChanging(true);
    try {
      await onModelChange(modelCatalogId);
    } catch {
      form.setFieldValue('modelCatalogId', previous);
    } finally {
      setModelChanging(false);
    }
  }

  function uploadAvatar(file: File) {
    if (!file.type.startsWith('image/')) {
      void message.warning('请选择图片文件');
      return false;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onAvatarChange(reader.result);
      }
    };
    reader.readAsDataURL(file);
    return false;
  }

  return (
    <section className="agent-conversation-config" aria-label="配置智能体">
      <Form
        key={syncKey}
        form={form}
        layout="vertical"
        size="middle"
        requiredMark={false}
        disabled={disabled}
        className="agent-conversation-form-shell"
        initialValues={{
          ...valuesFromSpec(spec, agentName, models),
          ...(sandboxLocked ? { sandbox: true } : {})
        }}
        onValuesChange={(changed) => {
          if ('modelCatalogId' in changed) {
            void changeModel(changed.modelCatalogId);
            return;
          }
          if (sandboxLocked && 'sandbox' in changed) {
            form.setFieldValue('sandbox', true);
            return;
          }
          commit(changed);
        }}
      >
        <header className="agent-conversation-pane-header">
          <Form.Item
            name="name"
            rules={[{ required: true, whitespace: true, message: '请输入名称' }]}
            className="agent-conversation-header-name-item"
          >
            <Input
              className="agent-conversation-header-name"
              variant="borderless"
              maxLength={256}
              placeholder="未命名智能体"
              aria-label="智能体名称"
            />
          </Form.Item>
          <div className="agent-conversation-header-actions">
            {dirty ? <span className="agent-conversation-header-dirty">未保存</span> : null}
            {headerExtra}
            <Button
              type="primary"
              htmlType="button"
              icon={<Save size={15} />}
              loading={saveLoading}
              disabled={saveDisabled || modelChanging}
              onClick={onSave}
            >
              保存
            </Button>
            <Button
              htmlType="button"
              icon={<Rocket size={15} />}
              loading={publishLoading}
              disabled={disabled || modelChanging || publishDisabled}
              onClick={onPublish}
            >
              {publishLabel}
            </Button>
          </div>
        </header>

        <div className="agent-conversation-form">
          <div className="agent-conversation-primary">
            <div className="agent-studio-avatar-block">
              <Upload
                accept="image/*"
                className="agent-studio-avatar-uploader"
                showUploadList={false}
                beforeUpload={uploadAvatar}
                disabled={disabled}
              >
                <button
                  type="button"
                  className="agent-studio-avatar-current"
                  aria-label="上传自定义头像"
                  disabled={disabled}
                >
                  <img src={avatarUrl || DEFAULT_AGENT_AVATARS[0].src} alt="" />
                  <span className="agent-studio-avatar-upload-overlay">
                    <ImagePlus size={16} aria-hidden />
                  </span>
                </button>
              </Upload>
              <Popover
                trigger="click"
                placement="bottomLeft"
                open={avatarPickerOpen && !disabled}
                onOpenChange={setAvatarPickerOpen}
                content={
                  <div className="agent-studio-avatar-library" role="listbox" aria-label="选择头像">
                    {DEFAULT_AGENT_AVATARS.map((avatar) => (
                      <button
                        key={avatar.id}
                        type="button"
                        role="option"
                        aria-selected={avatarUrl === avatar.src}
                        aria-label={avatar.label}
                        title={avatar.label}
                        className={avatarUrl === avatar.src ? 'is-active' : undefined}
                        disabled={disabled}
                        onClick={() => {
                          onAvatarChange(avatar.src);
                          setAvatarPickerOpen(false);
                        }}
                      >
                        <img src={avatar.src} alt="" />
                      </button>
                    ))}
                  </div>
                }
              >
                <Button type="text" disabled={disabled} aria-expanded={avatarPickerOpen}>
                  选择头像
                </Button>
              </Popover>
            </div>

            <Form.Item label="简介" name="description">
              <Input maxLength={2_000} placeholder="一句话说明用途" />
            </Form.Item>

            {hideSystemPrompt ? null : (
              <Form.Item
                label="系统提示词"
                name="systemPrompt"
                className="agent-conversation-prompt"
              >
                <TextArea
                  autoSize={{ minRows: 8, maxRows: 18 }}
                  maxLength={8_000}
                  placeholder="定义角色、任务与回答方式"
                />
              </Form.Item>
            )}

            {hideModel ? null : (
              <Form.Item label="默认模型" name="modelCatalogId">
                <Select
                  allowClear
                  showSearch={{ optionFilterProp: 'label' }}
                  loading={modelsLoading || modelChanging}
                  placeholder="选择默认模型（发布前必选）"
                  options={models.map((model) => ({
                    value: model.modelCatalogId,
                    label: model.displayName || model.modelId,
                    disabled: !model.modelCatalogId
                  }))}
                />
              </Form.Item>
            )}
          </div>

          {hidePlugins ? null : (
            <PluginConfigSection
              spec={spec}
              tenantId={tenantId}
              studioStorageKey={studioStorageKey}
              currentAgentId={currentAgentId}
              boundWorkflowId={boundWorkflowId}
              plugins={plugins}
              skills={skills}
              pluginsLoading={pluginsLoading}
              skillsLoading={skillsLoading}
              disabled={disabled}
              workflowEditorHref={workflowEditorHref}
              hideWorkflow={hideWorkflow}
              onPluginCatalogRequest={onPluginCatalogRequest}
              onChange={onChange}
            />
          )}

          {beforeRuntime}
          <RuntimeConfigSection disabled={disabled} sandboxLocked={sandboxLocked}>
            {runtimeRows}
          </RuntimeConfigSection>
          {afterRuntime}
        </div>
      </Form>
    </section>
  );
}
