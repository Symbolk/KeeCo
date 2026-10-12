import { InboxOutlined } from '@ant-design/icons';
import { tenantSkillsApi, type TenantSkillView } from '@keeco/shared/api';
import { useCreateTenantSkillRevision, useUploadTenantSkillAsset } from '@keeco/shared/hooks';
import { useResponsiveModalWidth } from '@keeco/components/basic';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Alert, App, Button, Form, Input, Modal, Select, Upload } from '@keeco/components/basic';
import { useEffect, useRef, useState } from 'react';
import {
  SKILL_ASSET_MEDIA_TYPES,
  buildSkillRevisionManifest,
  inferSkillAssetDraft,
  skillRevisionUploadPlan,
  validateSkillRevisionDraft,
  type SkillRevisionDraftValues,
  type UploadedSkillAssetMeta
} from './skillRevisionDraft';

function revisionErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return '请稍后重试';
}

const KIND_LABELS: Record<'reference' | 'code', string> = {
  reference: '参考资料',
  code: '脚本'
};

interface SkillRevisionEditorModalProps {
  open: boolean;
  skill: TenantSkillView | null;
  onClose: () => void;
}

/**
 * Append one immutable revision: the draft uploads every blob through the
 * content-addressed asset channel, then submits the manifest v2 closure that
 * pins exactly those digests. The server recomputes the closure, so a
 * mid-flight edit can never publish a manifest that drifts from its bytes.
 */
export default function SkillRevisionEditorModal({
  open,
  skill,
  onClose
}: SkillRevisionEditorModalProps) {
  const { message } = App.useApp();
  const [form] = Form.useForm<SkillRevisionDraftValues>();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const loadedSkillId = useRef<string | undefined>(undefined);
  const uploadAsset = useUploadTenantSkillAsset();
  const createRevision = useCreateTenantSkillRevision();
  const modalWidth = useResponsiveModalWidth('60vw');

  useEffect(() => {
    if (!open || !skill) {
      loadedSkillId.current = undefined;
      form.resetFields();
      return;
    }
    if (loadedSkillId.current === skill.id) return;
    form.resetFields();
    setLoadError('');
    if (!skill.latestRevisionId) {
      loadedSkillId.current = skill.id;
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError('');
    void (async () => {
      const revision = await tenantSkillsApi.getSkillRevision(skill.latestRevisionId!);
      const manifest = revision.manifest;
      if (!manifest) throw new Error('技能正文尚未生成');
      const contents = new Map(
        await Promise.all(
          (manifest.assets ?? []).map(
            async (asset) =>
              [
                asset.contentDigest,
                await tenantSkillsApi.readSkillAsset(asset.contentDigest)
              ] as const
          )
        )
      );
      const read = async (digest: string) =>
        contents.get(digest) ?? (await tenantSkillsApi.readSkillAsset(digest));
      const instruction = manifest.assets?.find((asset) => asset.path === manifest.entry);
      const values: SkillRevisionDraftValues = {
        instruction: instruction
          ? await read(instruction.contentDigest)
          : (manifest.instructionTemplate ?? ''),
        inputSchema: await read(manifest.inputSchemaDigest),
        outputSchema: await read(manifest.outputSchemaDigest),
        pluginKeys: manifest.pluginKeys ?? [],
        operations: manifest.operations,
        assets: (manifest.assets ?? [])
          .filter(
            (asset) =>
              asset.kind !== 'instruction' &&
              asset.path !== 'schemas/input.json' &&
              asset.path !== 'schemas/output.json'
          )
          .map((asset) => ({
            path: asset.path,
            kind: asset.kind as 'reference' | 'code',
            mediaType: asset.mediaType,
            content: contents.get(asset.contentDigest)!
          }))
      };
      if (active) {
        form.setFieldsValue(values);
        loadedSkillId.current = skill.id;
      }
    })()
      .catch((error: unknown) => {
        if (active) setLoadError(revisionErrorMessage(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, skill, form]);

  function closeEditor() {
    if (submitting) return;
    onClose();
    form.resetFields();
  }

  async function submitRevision() {
    if (!skill || loading || loadError) return;
    let values: SkillRevisionDraftValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const draftError = validateSkillRevisionDraft(values);
    if (draftError) {
      void message.error(draftError);
      return;
    }

    setSubmitting(true);
    const progressKey = 'skill-revision-upload';
    try {
      const plan = skillRevisionUploadPlan(values);
      const uploaded: UploadedSkillAssetMeta[] = [];
      for (let index = 0; index < plan.length; index += 1) {
        const item = plan[index]!;
        void message.open({
          key: progressKey,
          type: 'loading',
          content: `正在上传 ${item.label}（${index + 1}/${plan.length}）`
        });
        const stored = await uploadAsset.mutateAsync({
          content: item.content,
          mediaType: item.mediaType
        });
        uploaded.push({ contentDigest: stored.contentDigest, sizeBytes: stored.sizeBytes });
      }
      const [instruction, inputSchema, outputSchema, ...assets] = uploaded;
      const manifest = buildSkillRevisionManifest(values, {
        instruction: instruction!,
        inputSchema: inputSchema!,
        outputSchema: outputSchema!,
        assets
      });
      await createRevision.mutateAsync({ skillId: skill.id, manifest });
      void message.open({
        key: progressKey,
        type: 'success',
        content: '技能内容已保存'
      });
      onClose();
      form.resetFields();
    } catch (error) {
      void message.open({
        key: progressKey,
        type: 'error',
        content: `创建失败：${revisionErrorMessage(error)}`
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={skill ? `编辑技能 · ${skill.name}` : '编辑技能'}
      open={open}
      width={modalWidth}
      okText="保存技能"
      cancelText="取消"
      confirmLoading={submitting || loading}
      okButtonProps={{ disabled: Boolean(loadError) }}
      mask={{ closable: !submitting }}
      onCancel={closeEditor}
      onOk={() => {
        void submitRevision();
      }}
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        title="保存技能内容后即可用于新的协作，历史内容会保留。"
      />
      {loadError ? <Alert type="error" title={loadError} /> : null}
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          pluginKeys: [],
          operations: ['invoke'],
          assets: [],
          inputSchema: '{"type":"object"}',
          outputSchema: '{"type":"object"}'
        }}
        disabled={submitting || loading || Boolean(loadError)}
      >
        <Form.Item
          name="instruction"
          label="指令正文（SKILL.md）"
          validateFirst
          rules={[
            { required: true, message: '请填写指令正文' },
            { max: 64 * 1024, message: '指令正文不能超过 64KB' }
          ]}
        >
          <Input.TextArea
            rows={10}
            placeholder={
              '面向模型的执行说明，建议包含：\n## 何时使用\n## 输入\n## 步骤\n## 输出\n## 边界'
            }
          />
        </Form.Item>
        <details>
          <summary>高级设置</summary>
          <Form.Item
            name="inputSchema"
            label="输入 Schema（JSON）"
            rules={[
              { required: true, message: '请填写输入 Schema' },
              {
                validator: (_, value: string) => {
                  if (!value) return Promise.resolve();
                  try {
                    JSON.parse(value);
                    return Promise.resolve();
                  } catch {
                    return Promise.reject(new Error('输入 Schema 必须是合法 JSON'));
                  }
                }
              }
            ]}
          >
            <Input.TextArea
              rows={5}
              placeholder='{"type":"object","properties":{},"required":[]}'
            />
          </Form.Item>
          <Form.Item
            name="outputSchema"
            label="输出 Schema（JSON）"
            rules={[
              { required: true, message: '请填写输出 Schema' },
              {
                validator: (_, value: string) => {
                  if (!value) return Promise.resolve();
                  try {
                    JSON.parse(value);
                    return Promise.resolve();
                  } catch {
                    return Promise.reject(new Error('输出 Schema 必须是合法 JSON'));
                  }
                }
              }
            ]}
          >
            <Input.TextArea rows={5} placeholder='{"type":"object","properties":{}}' />
          </Form.Item>
          <Form.Item
            name="operations"
            label="操作（operations）"
            extra="该技能对运行时暴露的操作名，至少一个，如 invoke、summarize"
            rules={[{ required: true, message: '至少声明一个操作' }]}
          >
            <Select mode="tags" placeholder="输入或选择操作名" tokenSeparators={[',', ' ']} />
          </Form.Item>
          <Form.Item
            name="pluginKeys"
            label="插件依赖（pluginKeys）"
            extra="可选：该技能运行所需的插件绑定键，发布解析时与 Agent 插件授权求交集"
          >
            <Select mode="tags" placeholder="如 web_search.query" tokenSeparators={[',', ' ']} />
          </Form.Item>
        </details>
        <Form.Item label="附加资产（参考资料 / 脚本）" style={{ marginBottom: 0 }}>
          <Form.List name="assets">
            {(fields, { add, remove }) => (
              <>
                {fields.map((field) => (
                  <AssetDraftRow
                    key={field.key}
                    field={field}
                    onRemove={() => remove(field.name)}
                  />
                ))}
                <Button type="dashed" block onClick={() => add()} style={{ marginTop: 8 }}>
                  + 添加资产
                </Button>
              </>
            )}
          </Form.List>
        </Form.Item>
      </Form>
    </Modal>
  );
}

function AssetDraftRow({
  field,
  onRemove
}: {
  field: { name: number; key: number };
  onRemove: () => void;
}) {
  const form = Form.useFormInstance();
  const kind = (Form.useWatch(['assets', field.name, 'kind'], form) ?? 'reference') as
    'reference' | 'code';
  const mediaOptions = SKILL_ASSET_MEDIA_TYPES[kind] ?? SKILL_ASSET_MEDIA_TYPES.reference;

  /** Read one text file into this row, inferring path/kind/media type. */
  function attachFile(file: File) {
    const hint = inferSkillAssetDraft(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? '');
      const currentPath = form.getFieldValue(['assets', field.name, 'path']);
      if (!currentPath) form.setFieldValue(['assets', field.name, 'path'], hint.path);
      form.setFieldValue(['assets', field.name, 'kind'], hint.kind);
      form.setFieldValue(['assets', field.name, 'mediaType'], hint.mediaType);
      form.setFieldValue(['assets', field.name, 'content'], content);
    };
    reader.readAsText(file);
  }

  return (
    <div style={{ border: '1px solid #f0f0f0', borderRadius: 8, padding: 12, marginBottom: 12 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <Form.Item
          name={[field.name, 'path']}
          style={{ flex: 2, minWidth: 0, marginBottom: 8 }}
          rules={[
            { required: true, message: '资产路径必填' },
            {
              pattern: /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/,
              message: '仅限字母、数字、点、下划线、短横线与目录分隔'
            }
          ]}
        >
          <Input placeholder="如 references/api.md 或 scripts/render.py" />
        </Form.Item>
        <Form.Item
          name={[field.name, 'kind']}
          style={{ width: 130, marginBottom: 8 }}
          rules={[{ required: true, message: '请选择种类' }]}
          initialValue="reference"
        >
          <Select
            style={{ width: '100%' }}
            options={[
              { value: 'reference', label: KIND_LABELS.reference },
              { value: 'code', label: KIND_LABELS.code }
            ]}
          />
        </Form.Item>
        <Form.Item
          name={[field.name, 'mediaType']}
          style={{ width: 190, marginBottom: 8 }}
          rules={[{ required: true, message: '请选择媒体类型' }]}
          initialValue="text/markdown"
        >
          <Select
            style={{ width: '100%' }}
            options={mediaOptions.map((value) => ({ value, label: value }))}
          />
        </Form.Item>
        <ConfirmActionButton type="text" onConfirm={onRemove} style={{ marginTop: 4 }}>
          移除
        </ConfirmActionButton>
      </div>
      <Form.Item
        name={[field.name, 'content']}
        style={{ marginBottom: 8 }}
        rules={[{ required: true, message: '资产内容必填' }]}
      >
        <Input.TextArea rows={4} placeholder="粘贴资产正文，或通过下方区域导入文本文件" />
      </Form.Item>
      <Upload.Dragger
        multiple={false}
        maxCount={1}
        showUploadList={false}
        beforeUpload={(file) => {
          attachFile(file);
          return false;
        }}
      >
        <p className="ant-upload-drag-icon">
          <InboxOutlined />
        </p>
        <p className="ant-upload-text">点击或拖入文本文件，自动填充路径、类型与正文</p>
      </Upload.Dragger>
    </div>
  );
}
