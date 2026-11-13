import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AppInstallation, AppVersion } from '@keeco/contracts';
import { Button, ConfirmActionButton, ContentState, Form, Select } from '@keeco/components/basic';
import { applicationsApi } from '@keeco/shared/api/applications';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { ApplicationConfiguration, configurationFields } from './ApplicationConfiguration';
import { applicationError } from './presentation';

export function ApplicationMaintenance({
  installation,
  version,
  scope
}: {
  installation: AppInstallation;
  version: AppVersion;
  scope: readonly string[];
}) {
  const client = useQueryClient();
  const [selected, setSelected] = useState(version.id);
  const [notice, setNotice] = useState('');
  const [form] = Form.useForm();
  const versions = useQuery({
    queryKey: [...scope, 'versions', installation.id, installation.controlRevision],
    queryFn: ({ signal }) => applicationsApi.versions(installation.id, signal)
  });
  const selectedVersion = versions.data?.find((row) => row.id === selected);
  const target = selectedVersion ?? version;
  useEffect(() => {
    form.resetFields();
  }, [form, target.id, installation.controlRevision]);
  const changingVersion = target.id !== version.id;
  const fields = configurationFields(target.definition.requirements.configurationSchema);
  const save = useMutation({
    mutationFn: async () => {
      const values = await form.validateFields();
      return changingVersion
        ? applicationsApi.changeVersion(
            installation.id,
            installation.controlRevision,
            target.id,
            values
          )
        : applicationsApi.configure(installation.id, installation.controlRevision, values);
    },
    onSuccess: async () => {
      setNotice(copy(changingVersion ? '版本已切换，请检查连接与访问权限。' : '配置已保存。'));
      await client.invalidateQueries({ queryKey: scope });
    }
  });
  if (['uninstalled', 'uninstalling'].includes(installation.desiredState)) return null;
  return (
    <section className="capability-detail-section" aria-label={copy('配置与版本')}>
      <h2>{copy('配置与版本')}</h2>
      {versions.isError && (
        <ContentState
          tone="error"
          title={copy('版本读取失败')}
          actions={<Button onClick={() => void versions.refetch()}>{copy('重试')}</Button>}
        />
      )}
      <div className="application-form">
        <label htmlFor="application-maintenance-version">{copy('安装版本')}</label>
        <Select
          id="application-maintenance-version"
          value={target.id}
          disabled={save.isPending}
          onChange={(value) => {
            setSelected(value);
            setNotice('');
          }}
          options={(versions.data?.length ? versions.data : [version]).map((row) => ({
            value: row.id,
            label: row.definition.version
          }))}
        />
      </div>
      <Form
        key={`${target.id}:${installation.controlRevision}`}
        form={form}
        layout="vertical"
        className="application-form"
        initialValues={
          changingVersion
            ? (selectedVersion?.installationConfiguration ?? {})
            : installation.configuration
        }
      >
        <ApplicationConfiguration schema={target.definition.requirements.configurationSchema} />
        {changingVersion && (
          <>
            <p>
              {copy(
                '切换版本会暂停当前能力并清除连接绑定。历史记录保留，新版本需要重新连接和授权；失败后可选择历史版本恢复。'
              )}
            </p>
            <h3>{copy('目标版本的功能')}</h3>
            <ul>
              {target.definition.capabilities.map((cap) => (
                <li key={cap.key}>{'title' in cap ? cap.title : copy('连接后发现功能')}</li>
              ))}
            </ul>
            {target.definition.permissions.length > 0 && (
              <>
                <h3>{copy('目标版本的权限声明')}</h3>
                <ul>
                  {target.definition.permissions.map((permission) => (
                    <li key={permission.key}>{permission.reason || permission.operation}</li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
        {(changingVersion || fields.entries.length > 0) && (
          <ConfirmActionButton
            danger={false}
            type="primary"
            disabled={save.isPending || !fields.supported || Boolean(target.revokedAt)}
            confirmTitle={copy(changingVersion ? '确认切换版本？' : '保存应用配置？')}
            confirmContent={copy(
              changingVersion
                ? '新增或变化的功能不会自动获授权。请确认上方的功能与权限声明。'
                : '保存后应用会重新准备，正在使用的能力可能暂时不可用。'
            )}
            describeError={applicationError}
            onConfirm={() => save.mutateAsync()}
          >
            {copy(changingVersion ? '切换版本' : '保存配置')}
          </ConfirmActionButton>
        )}
      </Form>
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
