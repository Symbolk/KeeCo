import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Button, Drawer, Form, Input, Select } from '@keeco/components/basic';
import { linkeeCommunitySubmissionUrl, linkeePublicationStatementVersion } from '@keeco/contracts';
import { apiCommand } from '@keeco/shared/api/client';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { communityPath } from './connection';
import { CommunityPublishConsent } from './CommunityPublishConsent';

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
  submissionsUrl?: string | undefined;
  onClose(): void;
  /** The community refused the submission: the connection may have changed. */
  onError?(): void;
  /** What the work already says about itself. */
  defaults?: Partial<CapabilityContribution>;
  sourceId?: string;
  review?: ReactNode;
};

function Submission({
  kind,
  publisherId,
  attribution,
  submissionsUrl,
  onError,
  defaults,
  sourceId,
  review
}: Props) {
  const client = useQueryClient();
  const publish = useMutation({
    mutationFn: (fields: Record<string, unknown>) =>
      apiCommand<{ id: string; reviewStatus: string; isListed?: boolean }>(
        communityPath + '/contributions',
        {
          ...fields,
          expectedPublisherId: publisherId,
          ...(sourceId ? { sourceId } : {}),
          authorization: { agreed: true, statementVersion: linkeePublicationStatementVersion },
          kind: kind === 'agents' ? 'agent' : 'plugin'
        }
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: ['linkee-work-review'] }),
    onError: () => onError?.()
  });
  const receipt = publish.data;
  if (receipt) {
    if (review) return null;
    const status = receipt.reviewStatus;
    return (
      <>
        <StatusNotice as="p" tone={status === 'rejected' ? 'warning' : 'success'} role="status">
          {copy(
            status === 'pending'
              ? '提交成功，等待社区审核'
              : status === 'approved' && receipt.isListed
                ? '已发布到社区'
                : status === 'rejected'
                  ? '社区审核未通过'
                  : '投稿已提交'
          )}{' '}
          · {receipt.id}
        </StatusNotice>
        {submissionsUrl && (
          <Button
            href={linkeeCommunitySubmissionUrl(submissionsUrl, receipt.id)}
            target="_blank"
            rel="noreferrer"
          >
            {copy('查看社区投稿')}
          </Button>
        )}
      </>
    );
  }
  return (
    <Form
      layout="vertical"
      disabled={publish.isPending}
      onFinish={({ consent, ...fields }) => {
        if (consent === true) publish.mutate(fields);
      }}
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
      <Form.Item
        name="consent"
        rules={[
          {
            validator: (_, value: unknown) =>
              value === true
                ? Promise.resolve()
                : Promise.reject(new Error(copy('请先同意内容授权声明')))
          }
        ]}
      >
        <CommunityPublishConsent />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={publish.isPending}>
        {copy('提交社区审核')}
      </Button>
      {submissionsUrl && (
        <Button href={submissionsUrl} target="_blank" rel="noreferrer">
          {copy('查看社区投稿')}
        </Button>
      )}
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
  return (
    <Drawer open={open} overlaySize="standard" title={copy('向社区投稿')} onClose={props.onClose}>
      {open && props.review}
      {open && <Submission key={JSON.stringify([props.kind, props.publisherId])} {...props} />}
    </Drawer>
  );
}
