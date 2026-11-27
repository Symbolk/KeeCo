import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button, Drawer, Form, Input, Select } from '@keeco/components/basic';
import { apiCommand } from '@keeco/shared/api/client';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { communityPath } from './connection';

export type CapabilityContribution = {
  name: string;
  key: string;
  version: string;
  protocol: 'native' | 'http' | 'mcp' | 'agent' | 'genui';
  summary: string;
  description?: string;
};

type Props = {
  kind: 'agents' | 'plugins';
  /** The linked community account that submits. Another account needs to look at the submission again. */
  publisherId: string;
  attribution: string;
  onClose(): void;
  /** The community refused the submission: the connection may have changed. */
  onError?(): void;
  /** What the work already says about itself. */
  defaults?: Partial<CapabilityContribution>;
};

function Submission({ kind, publisherId, attribution, onError, defaults }: Props) {
  const [receipt, setReceipt] = useState('');
  const [form] = Form.useForm();
  const publish = useMutation({
    mutationFn: (fields: Record<string, unknown>) =>
      apiCommand<{ id: string; reviewStatus: string }>(communityPath + '/contributions', {
        ...fields,
        expectedPublisherId: publisherId,
        kind: kind === 'agents' ? 'agent' : 'plugin'
      }),
    onError: () => onError?.(),
    onSuccess: (result) => {
      setReceipt(result.id);
      form.resetFields();
    }
  });
  return receipt ? (
    <StatusNotice as="p" tone="success" role="status">
      {copy('提交成功，等待社区审核')} · {receipt}
    </StatusNotice>
  ) : (
    <Form
      form={form}
      layout="vertical"
      onFinish={(fields) => publish.mutate(fields)}
      initialValues={{
        version: '1.0.0',
        protocol: kind === 'agents' ? 'agent' : 'native',
        ...defaults
      }}
    >
      <Form.Item name="name" label={copy('名称')} rules={[{ required: true, whitespace: true }]}>
        <Input maxLength={100} />
      </Form.Item>
      <Form.Item
        name="key"
        label={copy('社区标识')}
        extra={copy('更新已上架条目时，沿用原社区标识和协议，填写新版本号。')}
        rules={[{ required: true, pattern: /^[a-z0-9][a-z0-9._-]{2,63}$/ }]}
      >
        <Input placeholder="my.community-item" />
      </Form.Item>
      <Form.Item name="version" label={copy('版本')} rules={[{ required: true }]}>
        <Input />
      </Form.Item>
      <Form.Item name="protocol" label={copy('协议')} rules={[{ required: true }]}>
        <Select
          options={['native', 'http', 'mcp', 'agent', 'genui'].map((value) => ({
            value,
            label: value
          }))}
        />
      </Form.Item>
      <Form.Item name="summary" label={copy('摘要')} rules={[{ required: true, whitespace: true }]}>
        <Input.TextArea maxLength={300} />
      </Form.Item>
      <Form.Item name="description" label={copy('说明')}>
        <Input.TextArea maxLength={20000} />
      </Form.Item>
      <p>
        {copy('公开投稿署名')} · {attribution}
      </p>
      <Button type="primary" htmlType="submit" loading={publish.isPending}>
        {copy('提交社区审核')}
      </Button>
      {publish.isError && (
        <StatusNotice as="p" tone="error" role="alert">
          {publish.error.message}
        </StatusNotice>
      )}
    </Form>
  );
}

/** An agent or a plugin offered to the community for review, signed by the account that submits it. */
export function CommunityCapabilityContribution({ open, ...props }: Props & { open: boolean }) {
  // Every opening is a submission of its own.
  const [session, setSession] = useState(0);
  useEffect(() => {
    if (open) setSession((current) => current + 1);
  }, [open]);
  return (
    <Drawer open={open} overlaySize="standard" title={copy('向社区投稿')} onClose={props.onClose}>
      <Submission key={session} {...props} />
    </Drawer>
  );
}
