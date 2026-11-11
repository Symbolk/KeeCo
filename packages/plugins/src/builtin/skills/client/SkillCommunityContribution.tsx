import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button, Drawer, Form, Input, Select, Typography } from '@keeco/components/basic';
import { useSelfSkills } from '@keeco/plugins/builtin/skills/client/hooks/skills';
import { useSkillHubSources } from '@keeco/plugins/builtin/skills/client/hooks/skillHub';
import { apiCommand } from '@keeco/shared/api/client';
import { localizedAsset } from '@keeco/contracts';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

interface PublicationForm {
  sourceKey: string;
  skillId: string;
  token: string;
  slug: string;
  version: string;
  changelog: string;
  operatingSystems: string[];
  clientTypes: string[];
  forkOfSkillId?: string;
  forkOfVersion?: string;
}
interface PublicationResult {
  mode: 'create' | 'update' | 'fork';
  publisher?: string;
  version: string;
  slug: string;
  files?: Array<{ path: string; bytes: number }>;
  remoteAssetId?: string;
  reviewStatus?: string;
  isListed?: boolean;
}

export function SkillCommunityContribution({ skillId }: { skillId?: string }) {
  const language = useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm<PublicationForm>();
  const [review, setReview] = useState<{
    input: Record<string, unknown>;
    result: PublicationResult;
  }>();
  const skills = useSelfSkills({ enabled: open });
  const sources = useSkillHubSources({ enabled: open });
  const sourceKey = Form.useWatch('sourceKey', form);
  const tokenSettingsUrl = sources.data?.find(
    (source) => source.key === sourceKey
  )?.tokenSettingsUrl;
  const mutation = useMutation({
    mutationFn: async (input: Record<string, unknown>) =>
      (await apiCommand<{ data: PublicationResult }>('/api/v1/skills/hub/contributions', input))
        .data
  });
  const choices = (skills.data ?? []).filter(
    (skill) => skill.status === 'active' && skill.latestRevisionId
  );
  const submit = async (values: PublicationForm) => {
    const skill = choices.find((item) => item.id === values.skillId);
    if (!skill?.latestRevisionId) return;
    const input = {
      sourceKey: values.sourceKey,
      token: values.token,
      skillId: skill.id,
      revisionId: skill.latestRevisionId,
      slug: values.slug,
      version: values.version,
      changelog: values.changelog ?? '',
      compatibility: { operatingSystems: values.operatingSystems, clientTypes: values.clientTypes },
      ...(values.forkOfSkillId?.trim()
        ? {
            forkOfSkillId: values.forkOfSkillId.trim(),
            forkOfVersion: values.forkOfVersion?.trim()
          }
        : {}),
      confirm: false
    };
    mutation.mutate(input, { onSuccess: (result) => setReview({ input, result }) });
  };
  const close = () => {
    setOpen(false);
    setReview(undefined);
    form.setFieldValue('token', '');
    mutation.reset();
  };
  return (
    <>
      <Button
        type="text"
        onClick={() => {
          setOpen(true);
          if (skillId) form.setFieldValue('skillId', skillId);
        }}
      >
        {interfaceCopy('发布到社区')}
      </Button>
      <Drawer
        open={open}
        onClose={close}
        overlaySize="standard"
        title={interfaceCopy('发布到社区')}
      >
        {skills.error || sources.error ? (
          <Typography.Paragraph type="danger" role="alert">
            {(skills.error ?? sources.error)?.message}
          </Typography.Paragraph>
        ) : null}
        <Form
          form={form}
          layout="vertical"
          onFinish={submit}
          onValuesChange={() => {
            setReview(undefined);
            mutation.reset();
          }}
          initialValues={{ skillId, sourceKey: 'community', version: '1.0.0', changelog: '' }}
        >
          <Form.Item
            name="sourceKey"
            label={interfaceCopy('技能来源')}
            rules={[{ required: true }]}
          >
            <Select
              options={(sources.data ?? []).map((source) => ({
                value: source.key,
                label: source.key === 'community' ? interfaceCopy('灵玑社区') : source.key
              }))}
            />
          </Form.Item>
          <Form.Item name="skillId" label={interfaceCopy('技能')} rules={[{ required: true }]}>
            <Select
              loading={skills.isLoading}
              showSearch
              optionFilterProp="label"
              options={choices.map((skill) => ({
                value: skill.id,
                label: localizedAsset(skill, language).name
              }))}
            />
          </Form.Item>
          <Form.Item
            name="token"
            label={interfaceCopy('社区 Token')}
            rules={[{ required: true }]}
            extra={interfaceCopy('Token 仅用于本次发布，不保存在浏览器中。')}
          >
            <Input.Password autoComplete="off" />
          </Form.Item>
          {tokenSettingsUrl ? (
            <Typography.Paragraph>
              <a href={tokenSettingsUrl} target="_blank" rel="noreferrer">
                {interfaceCopy('管理社区 Token')}
              </a>
            </Typography.Paragraph>
          ) : null}
          <Form.Item
            name="slug"
            label={interfaceCopy('技能标识')}
            rules={[{ required: true }, { pattern: /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/ }]}
          >
            <Input minLength={3} maxLength={64} />
          </Form.Item>
          <Form.Item
            name="version"
            label={interfaceCopy('版本')}
            rules={[{ required: true }, { pattern: /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/ }]}
          >
            <Input />
          </Form.Item>
          <Form.Item name="changelog" label={interfaceCopy('版本更新记录')}>
            <Input.TextArea rows={3} maxLength={8000} />
          </Form.Item>
          <Form.Item
            name="operatingSystems"
            label={interfaceCopy('支持平台')}
            rules={[{ required: true }]}
          >
            <Select
              mode="multiple"
              optionFilterProp="label"
              options={[
                ['darwin', 'macOS'],
                ['win32', 'Windows'],
                ['linux', 'Linux'],
                ['android', 'Android'],
                ['ios', 'iOS']
              ].map(([value, label]) => ({ value, label }))}
            />
          </Form.Item>
          <Form.Item
            name="clientTypes"
            label={interfaceCopy('客户端')}
            rules={[{ required: true }]}
          >
            <Select
              mode="multiple"
              optionFilterProp="label"
              options={[
                ['desktop', interfaceCopy('桌面端')],
                ['web', 'Web'],
                ['mobile', interfaceCopy('移动端')]
              ].map(([value, label]) => ({ value, label }))}
            />
          </Form.Item>
          <Form.Item name="forkOfSkillId" label={interfaceCopy('来源技能 ID（可选）')}>
            <Input />
          </Form.Item>
          <Form.Item name="forkOfVersion" label={interfaceCopy('来源版本')}>
            <Input />
          </Form.Item>
          {!review ? (
            <Button color="primary" htmlType="submit" loading={mutation.isPending}>
              {interfaceCopy('预览')}
            </Button>
          ) : null}
        </Form>
        {mutation.error ? (
          <Typography.Paragraph type="danger" role="alert">
            {mutation.error.message}
          </Typography.Paragraph>
        ) : null}
        {review ? (
          <div>
            <Typography.Paragraph>
              {review.result.publisher} · {review.result.slug} · v{review.result.version} ·{' '}
              {review.result.mode === 'fork'
                ? 'Fork'
                : review.result.mode === 'update'
                  ? interfaceCopy('更新')
                  : interfaceCopy('新建')}
            </Typography.Paragraph>
            <ul>
              {review.result.files?.map((file) => (
                <li key={file.path}>
                  {file.path} · {file.bytes} B
                </li>
              ))}
            </ul>
            <Typography.Paragraph>
              {interfaceCopy('提交后将按社区规则审核并公开技能包。')}
            </Typography.Paragraph>
            {mutation.data?.reviewStatus ? (
              <Typography.Paragraph role="status">
                {interfaceCopy(
                  mutation.data.isListed
                    ? '已发布到社区'
                    : mutation.data.reviewStatus === 'rejected'
                      ? '社区审核未通过'
                      : '提交成功，等待社区审核'
                )}{' '}
                · {mutation.data.remoteAssetId}
              </Typography.Paragraph>
            ) : (
              <Button
                type="primary"
                loading={mutation.isPending}
                onClick={() =>
                  mutation.mutate(
                    { ...review.input, confirm: true },
                    {
                      onSuccess: () => {
                        form.setFieldValue('token', '');
                        setReview((current) =>
                          current ? { ...current, input: { ...current.input, token: '' } } : current
                        );
                      }
                    }
                  )
                }
              >
                {interfaceCopy('公开提交')}
              </Button>
            )}
          </div>
        ) : null}
      </Drawer>
    </>
  );
}
