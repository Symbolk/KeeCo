import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  App,
  Empty,
  Form,
  Input,
  Switch,
  Upload,
  type FormInstance
} from '@keeco/components/basic';
import { ImagePlus } from 'lucide-react';
import { GlobalTagSelect } from '../basic/GlobalTags';
import './AgentProfileForm.css';

export interface AgentProfileFormValues {
  name: string;
  subtitle: string;
  avatarUrl: string;
  description: string;
  tags: string[];
  status: 'enabled' | 'disabled' | 'suspended';
  systemPrompt: string;
  availablePlugins: string[];
  availableSkills: string[];
}

export interface AgentExtensionOption {
  id: string;
  title: string;
  description?: string;
}

export interface AgentProfileFormProps {
  form: FormInstance<AgentProfileFormValues>;
  pluginOptions: AgentExtensionOption[];
  skillOptions: AgentExtensionOption[];
  loadingPlugins?: boolean;
  loadingSkills?: boolean;
  showStatus?: boolean;
}

export interface AgentExtensionToggleListProps {
  title: string;
  fieldName: 'availablePlugins' | 'availableSkills';
  options: AgentExtensionOption[];
  loading?: boolean;
  form: FormInstance<AgentProfileFormValues>;
}

const DEFAULT_PROMPT =
  '你是企业 AI 中台中的 Agent，请遵守租户隔离、数据脱敏和工具审批策略。回答前先判断用户意图，并在需要时调用已授权工具。';

const AGENT_AVATAR_SOURCES = [
  '/agent-avatars/office-avatar-01.png',
  '/agent-avatars/office-avatar-02.png',
  '/agent-avatars/office-avatar-03.png',
  '/agent-avatars/office-avatar-04.png',
  '/agent-avatars/office-avatar-05.png',
  '/agent-avatars/office-avatar-06.png',
  '/agent-avatars/office-avatar-07.png',
  '/agent-avatars/office-avatar-08.png',
  '/agent-avatars/office-avatar-09.png',
  '/agent-avatars/office-avatar-10.png',
  '/agent-avatars/office-avatar-11.png',
  '/agent-avatars/office-avatar-12.png',
  '/agent-avatars/office-avatar-13.png',
  '/agent-avatars/office-avatar-14.png',
  '/agent-avatars/office-avatar-15.png',
  '/agent-avatars/office-avatar-16.png',
  '/agent-avatars/office-avatar-17.png',
  '/agent-avatars/office-avatar-18.png',
  '/agent-avatars/office-avatar-19.png',
  '/agent-avatars/office-avatar-20.png',
  '/agent-avatars/office-avatar-21.png',
  '/agent-avatars/office-avatar-22.png',
  '/agent-avatars/office-avatar-23.png',
  '/agent-avatars/office-avatar-24.png'
];

export const DEFAULT_AGENT_AVATARS = AGENT_AVATAR_SOURCES.map((src, index) => ({
  id: `agent-avatar-${index + 1}`,
  label: interfaceCopy('办公头像 {{v0}}', { v0: String(index + 1).padStart(2, '0') }),
  src
}));

export function AgentProfileForm({
  form,
  pluginOptions,
  skillOptions,
  loadingPlugins,
  loadingSkills,
  showStatus = true
}: AgentProfileFormProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { message } = App.useApp();
  const avatarUrl = Form.useWatch('avatarUrl', form);

  function uploadAvatar(file: File) {
    if (!file.type.startsWith('image/')) {
      message.warning('请选择图片文件');
      return false;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        form.setFieldsValue({ avatarUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
    return false;
  }

  return (
    <Form
      form={form}
      layout="vertical"
      className="agent-profile-form"
      initialValues={{
        avatarUrl: DEFAULT_AGENT_AVATARS[0].src,
        status: 'enabled',
        systemPrompt: DEFAULT_PROMPT,
        availablePlugins: [],
        availableSkills: []
      }}
    >
      <div className="agent-profile-avatar-row">
        <div className="agent-profile-avatar-current">
          <Upload
            accept="image/*"
            className="agent-profile-avatar-uploader"
            listType="picture-card"
            showUploadList={false}
            beforeUpload={uploadAvatar}
          >
            <span
              className="agent-profile-avatar-upload-tile"
              aria-label={interfaceCopy('上传自定义头像')}
            >
              <img src={avatarUrl || DEFAULT_AGENT_AVATARS[0].src} alt="" />
              <span className="agent-profile-avatar-upload-overlay">
                <ImagePlus size={18} aria-hidden />
              </span>
            </span>
          </Upload>
        </div>

        <div className="agent-profile-avatar-library">
          <div className="agent-profile-avatar-grid">
            {DEFAULT_AGENT_AVATARS.map((avatar) => (
              <button
                key={avatar.id}
                type="button"
                className={avatarUrl === avatar.src ? 'active' : ''}
                title={avatar.label}
                aria-label={avatar.label}
                aria-pressed={avatarUrl === avatar.src}
                onClick={() => form.setFieldsValue({ avatarUrl: avatar.src })}
              >
                <span className="agent-profile-avatar-option-image">
                  <img src={avatar.src} alt="" />
                </span>
                <span className="agent-profile-avatar-option-label">{avatar.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <Form.Item name="avatarUrl" hidden>
        <Input />
      </Form.Item>

      <div className="agent-profile-fields">
        <div className="agent-profile-name-row">
          <Form.Item label={interfaceCopy('Agent 名称')} name="name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          {showStatus ? (
            <Form.Item
              className="agent-profile-status-item"
              label={interfaceCopy('状态')}
              name="status"
              valuePropName="checked"
              getValueProps={(value) => ({ checked: value === 'enabled' })}
              normalize={(checked) => (checked ? 'enabled' : 'disabled')}
            >
              <Switch checkedChildren="启用" unCheckedChildren="停用" />
            </Form.Item>
          ) : null}
        </div>
        <div className="agent-profile-title-fields">
          <Form.Item label={interfaceCopy('副标题')} name="subtitle">
            <Input
              maxLength={80}
              placeholder={interfaceCopy('卡片标题下展示的一句话定位')}
              showCount
            />
          </Form.Item>
        </div>
        <Form.Item label={interfaceCopy('描述')} name="description">
          <Input.TextArea rows={4} showCount maxLength={1000} />
        </Form.Item>
      </div>

      <Form.Item label={interfaceCopy('标签')} name="tags">
        <GlobalTagSelect
          type="agent"
          placeholder={interfaceCopy('选择或新增 Agent 标签')}
          allowCreate
        />
      </Form.Item>

      <Form.Item label={interfaceCopy('系统提示词')} name="systemPrompt">
        <Input.TextArea rows={8} showCount maxLength={8000} />
      </Form.Item>

      <div className="agent-profile-section">
        <AgentExtensionToggleList
          title={interfaceCopy('可用插件列表')}
          fieldName="availablePlugins"
          options={pluginOptions}
          loading={loadingPlugins}
          form={form}
        />
        <AgentExtensionToggleList
          title={interfaceCopy('可用技能列表')}
          fieldName="availableSkills"
          options={skillOptions}
          loading={loadingSkills}
          form={form}
        />
      </div>
    </Form>
  );
}

export function AgentExtensionToggleList({
  title,
  fieldName,
  options,
  loading,
  form
}: AgentExtensionToggleListProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const selected = Form.useWatch(fieldName, form) ?? [];
  const selectedSet = new Set(selected);

  function toggle(id: string, enabled: boolean) {
    const next = enabled ? [...new Set([...selected, id])] : selected.filter((item) => item !== id);
    form.setFieldValue(fieldName, next);
  }

  return (
    <div className="agent-extension-toggle-list">
      <strong>{title}</strong>
      {options.length > 0 ? (
        options.map((option) => {
          const enabled = selectedSet.has(option.id);
          return (
            <article
              key={option.id}
              className={`agent-extension-toggle-row${enabled ? ' enabled' : ''}`}
            >
              <div className="agent-extension-toggle-copy">
                <strong>{option.title}</strong>
                {option.description ? <p>{option.description}</p> : null}
              </div>
              <Switch
                checked={enabled}
                checkedChildren="启用"
                unCheckedChildren="停用"
                loading={loading}
                onChange={(checked) => toggle(option.id, checked)}
              />
            </article>
          );
        })
      ) : (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={loading ? '正在加载' : '暂无可用项'}
        />
      )}
    </div>
  );
}
