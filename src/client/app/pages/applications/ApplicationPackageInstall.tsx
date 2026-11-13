import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AppInstallationDetail, AppInstallRequest } from '@keeco/contracts';
import {
  Button,
  ContentState,
  Form,
  Input,
  Select,
  Upload,
  type UploadFile
} from '@keeco/components/basic';
import { applicationsApi } from '@keeco/shared/api/applications';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { packageFromFiles, manifestIssues } from './ApplicationContributions';
import { ApplicationConfiguration, configurationFields } from './ApplicationConfiguration';
import { applicationError } from './presentation';

/** Installation is a consumer flow; authoring and release management live elsewhere. */
export function ApplicationPackageInstall({
  scope,
  onInstalled,
  plugin = false,
  skill = false
}: {
  scope: readonly string[];
  onInstalled(detail: AppInstallationDetail): void;
  plugin?: boolean;
  skill?: boolean;
}) {
  const client = useQueryClient();
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [format, setFormat] = useState<'application' | 'agent-plugins' | 'skill'>(
    skill ? 'skill' : plugin ? 'agent-plugins' : 'application'
  );
  const [key, setKey] = useState('');
  const [version, setVersion] = useState(skill ? '1.0.0' : '');
  const intent = useRef<{ key: string; configuration: string } | null>(null);
  const submitting = useRef(false);
  const inspect = useMutation({
    mutationFn: async () => {
      const source = await packageFromFiles(
        files.map((file) => file.originFileObj!).filter(Boolean),
        format
      );
      const imported =
        format === 'agent-plugins'
          ? await applicationsApi.importAgentPlugin({ key, version, package: source })
          : undefined;
      const upload =
        format === 'skill'
          ? await applicationsApi.importSkill({ package: source, version })
          : (imported?.package ?? source);
      const definition = await applicationsApi.inspectPackage(upload);
      return { upload, definition, diagnostics: imported?.diagnostics ?? [] };
    }
  });
  const install = useMutation({
    mutationFn: async (configuration: AppInstallRequest['configuration']) => {
      if (!inspect.data) throw new Error(copy('请先检查安装包。'));
      const serialized = JSON.stringify(configuration);
      if (!intent.current || intent.current.configuration !== serialized)
        intent.current = {
          configuration: serialized,
          key: `import-${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
        };
      return applicationsApi.installPackage({
        package: inspect.data.upload,
        requestKey: intent.current.key,
        configuration
      });
    },
    onSuccess: async (detail) => {
      onInstalled(detail);
      await client.invalidateQueries({ queryKey: scope });
    }
  });
  const reset = () => {
    inspect.reset();
    install.reset();
    intent.current = null;
  };
  const busy = inspect.isPending || install.isPending;
  const definition = inspect.data?.definition;
  const diagnostics = [
    ...new Set(
      (inspect.data?.diagnostics ?? [])
        .filter(
          (item) =>
            ![
              'platform_installation_not_connected',
              'mcp_runtime_not_connected',
              'filesystem_containment_unverified'
            ].includes(item.code)
        )
        .map((item) => item.message)
    )
  ];
  return (
    <section className="application-contributions" aria-label={copy('从本地安装')}>
      <h2>{copy('从本地安装')}</h2>
      <p>
        {copy('选择完整的安装包，检查内容后安装到当前设备。连接与访问权限将在设置中单独管理。')}
      </p>
      <div className="application-form">
        <label htmlFor="package-install-format">{copy('安装包格式')}</label>
        <Select
          id="package-install-format"
          value={format}
          disabled={busy}
          options={[
            { value: 'application', label: 'app.yaml' },
            { value: 'agent-plugins', label: 'Agent Plugins' },
            { value: 'skill', label: 'SKILL.md' }
          ]}
          onChange={(value) => {
            setFormat(value);
            if (value === 'skill' && !version) setVersion('1.0.0');
            setFiles([]);
            reset();
          }}
        />
        {format === 'agent-plugins' && (
          <>
            <label htmlFor="package-install-key">{copy('插件标识')}</label>
            <Input
              id="package-install-key"
              value={key}
              disabled={busy}
              placeholder="publisher.plugin-name"
              onChange={(event) => {
                setKey(event.target.value);
                reset();
              }}
            />
            <label htmlFor="package-install-version">{copy('安装版本')}</label>
            <Input
              id="package-install-version"
              value={version}
              disabled={busy}
              placeholder="1.0.0"
              onChange={(event) => {
                setVersion(event.target.value);
                reset();
              }}
            />
          </>
        )}
        {format === 'skill' && (
          <>
            <label htmlFor="skill-install-version">{copy('安装版本')}</label>
            <Input
              id="skill-install-version"
              value={version}
              disabled={busy}
              onChange={(event) => {
                setVersion(event.target.value);
                reset();
              }}
            />
          </>
        )}
        <Upload
          directory
          multiple
          fileList={files}
          beforeUpload={() => false}
          showUploadList={false}
          disabled={busy}
          onChange={({ fileList }) => {
            setFiles(fileList);
            reset();
          }}
        >
          <Button disabled={busy}>{copy('选择安装包文件夹')}</Button>
        </Upload>
        {format === 'skill' && (
          <Upload
            accept=".md"
            maxCount={1}
            fileList={files}
            beforeUpload={() => false}
            showUploadList={false}
            disabled={busy}
            onChange={({ fileList }) => {
              setFiles(fileList);
              reset();
            }}
          >
            <Button disabled={busy}>{copy('选择 SKILL.md 文件')}</Button>
          </Upload>
        )}
        {files.length > 0 && (
          <>
            <p role="status">{copy('已选择 {{v0}} 个文件', { v0: files.length })}</p>
            <Button
              disabled={busy}
              onClick={() => {
                setFiles([]);
                reset();
              }}
            >
              {copy('清空文件')}
            </Button>
          </>
        )}
        <Button
          loading={inspect.isPending}
          disabled={
            busy ||
            !files.length ||
            (format === 'agent-plugins' && (!key.trim() || !version.trim())) ||
            (format === 'skill' && !version.trim())
          }
          onClick={() => inspect.mutate()}
        >
          {copy('检查安装包')}
        </Button>
      </div>
      {inspect.isError && (
        <ContentState
          tone="error"
          title={applicationError(inspect.error)}
          description={
            manifestIssues(inspect.error).join(' ') ||
            (inspect.error instanceof Error ? inspect.error.message : undefined)
          }
        />
      )}
      {definition && (
        <>
          <h2>{definition.meta.name}</h2>
          <p>{definition.meta.summary}</p>
          <p>
            {copy('版本')} {definition.version} · {definition.key}
          </p>
          <h3>{copy('包含的功能')}</h3>
          <ul>
            {definition.capabilities.map((capability) => (
              <li key={capability.key}>
                {'title' in capability ? capability.title : copy('MCP 工具（连接后读取）')}
              </li>
            ))}
          </ul>
          {definition.requirements.connections.length > 0 && (
            <>
              <h3>{copy('安装后需要连接')}</h3>
              <ul>
                {definition.requirements.connections.map((connection) => (
                  <li key={connection.key}>
                    {connection.adapter === 'mcp' ? copy('MCP 服务') : connection.adapter}
                  </li>
                ))}
              </ul>
            </>
          )}
          {diagnostics.length > 0 && (
            <ul>
              {diagnostics.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          )}
          <Form
            layout="vertical"
            className="application-form"
            onFinish={async (values) => {
              if (submitting.current) return;
              submitting.current = true;
              try {
                await install.mutateAsync(values as AppInstallRequest['configuration']);
              } catch {
                /* Keep source and intent for retry. */
              } finally {
                submitting.current = false;
              }
            }}
          >
            <ApplicationConfiguration schema={definition.requirements.configurationSchema} />
            <Button
              htmlType="submit"
              type="primary"
              loading={install.isPending}
              disabled={
                busy || !configurationFields(definition.requirements.configurationSchema).supported
              }
            >
              {copy('安装到当前设备')}
            </Button>
          </Form>
        </>
      )}
      {install.isError && (
        <ContentState
          tone="error"
          title={applicationError(install.error)}
          description={copy('所选文件仍保留在页面中，可以重试。连接和访问权限不会自动授予。')}
        />
      )}
    </section>
  );
}
