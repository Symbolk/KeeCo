import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Input,
  ContentState,
  Select,
  Upload,
  type UploadFile,
  type UploadProps
} from '@keeco/components/basic';
import { encodeBase64Text } from '@keeco/contracts/base64';
import { type AppPackageUpload } from '@keeco/contracts';
import { applicationsApi } from '@keeco/shared/api/applications';
import { ApiError } from '@keeco/shared/api/errors';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { applicationError } from './presentation';

/** Browser files are bytes only; the server's standard parser owns all manifest interpretation. */
export async function packageFromFiles(
  files: File[],
  format: 'application' | 'agent-plugins' | 'skill' = 'application'
): Promise<AppPackageUpload> {
  if (
    !files.length ||
    files.length > 4096 ||
    files.reduce((sum, file) => sum + file.size, 0) > 64 * 1024 * 1024
  )
    throw new Error(copy('请选择不超过 64 MiB、4096 个文件的应用包。'));
  const packed = await Promise.all(
    files.map(async (file) => {
      const relative = file.webkitRelativePath;
      const path = relative ? relative.slice(relative.indexOf('/') + 1) : file.name;
      return { path, base64: encodeBase64Text(new Uint8Array(await file.arrayBuffer())) };
    })
  );
  const manifest =
    format === 'application' ? 'app.yaml' : format === 'skill' ? 'SKILL.md' : 'plugin.json';
  if (!packed.some((file) => file.path === manifest))
    throw new Error(copy('应用包根目录需要包含 {{v0}}。', { v0: manifest }));
  return { files: packed };
}
export function manifestIssues(error: unknown): string[] {
  if (!(error instanceof ApiError)) return [];
  const body = error.body as
    | {
        error?: {
          issues?: { path?: unknown[]; line?: number; column?: number; message?: string }[];
        };
      }
    | undefined;
  return Array.isArray(body?.error?.issues)
    ? body.error.issues.map((issue) =>
        `${issue.line ? `${issue.line}:${issue.column ?? 1} ` : ''}${issue.path?.join('.') ?? ''} ${issue.message ?? ''}`.trim()
      )
    : [];
}
export function ApplicationContributions({ scope }: { scope: readonly string[] }) {
  const client = useQueryClient();
  const inventory = useQuery({
    queryKey: [...scope, 'contributions'],
    queryFn: ({ signal }) => applicationsApi.contributions(signal)
  });
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [format, setFormat] = useState<'application' | 'agent-plugins'>('application');
  const [packageKey, setPackageKey] = useState('');
  const [version, setVersion] = useState('1.0.0');
  const preview = useMutation({
    mutationFn: async () =>
      applicationsApi.importAgentPlugin({
        key: packageKey,
        version,
        package: await packageFromFiles(
          files.map((file) => file.originFileObj!).filter(Boolean),
          'agent-plugins'
        )
      })
  });
  const [destination, setDestination] = useState<string>('new');
  const [notice, setNotice] = useState('');
  const [fileError, setFileError] = useState('');
  const submitting = useRef(false);
  const save = useMutation({
    mutationFn: async () => {
      const source =
        format === 'agent-plugins'
          ? preview.data?.package
          : await packageFromFiles(files.map((file) => file.originFileObj!).filter(Boolean));
      if (!source) throw new Error(copy('请先检查插件接入。'));
      return destination === 'new'
        ? applicationsApi.create(source)
        : applicationsApi.appendVersion(destination, source);
    },
    onSuccess: async () => {
      setFiles([]);
      preview.reset();
      setNotice(copy('应用包已保存。可将版本加入个人目录，或从本地安装入口安装。'));
      await client.invalidateQueries({ queryKey: scope });
    }
  });
  const publish = useMutation({
    mutationFn: ({
      appId,
      versionId,
      revision
    }: {
      appId: string;
      versionId: string;
      revision: number;
    }) => applicationsApi.publish(appId, versionId, revision),
    onSuccess: async () => {
      setNotice(copy('此版本已加入个人目录，可以从详情页安装。'));
      await client.invalidateQueries({ queryKey: scope });
    }
  });
  const upload: UploadProps = {
    multiple: true,
    fileList: files,
    beforeUpload: () => false,
    disabled: save.isPending || preview.isPending,
    onChange: ({ fileList }) => {
      setFiles(fileList);
      setFileError('');
      setNotice('');
      save.reset();
      preview.reset();
    },
    onRemove: () => !save.isPending && !preview.isPending
  };
  return (
    <section className="application-contributions">
      <header>
        <h2>{copy('保存本地包')}</h2>
        <p>
          {copy(
            '选择包含 app.yaml 的应用文件夹。只包含声明的应用也可以单独选择 app.yaml。此处只管理个人包及版本，不会保存到公共目录。'
          )}
        </p>
      </header>
      <div className="application-form">
        <label htmlFor="application-contribution-format">{copy('接入格式')}</label>
        <Select
          id="application-contribution-format"
          value={format}
          disabled={save.isPending || preview.isPending}
          onChange={(value) => {
            setFormat(value);
            setFiles([]);
            preview.reset();
            save.reset();
            setFileError('');
          }}
          options={[
            { value: 'application', label: 'app.yaml' },
            { value: 'agent-plugins', label: 'Agent Plugins' }
          ]}
        />
        {format === 'agent-plugins' && (
          <>
            <label htmlFor="application-contribution-key">{copy('应用标识')}</label>
            <Input
              id="application-contribution-key"
              value={packageKey}
              disabled={save.isPending || preview.isPending}
              onChange={(event) => {
                setPackageKey(event.target.value);
                preview.reset();
              }}
            />
            <label htmlFor="application-contribution-version">{copy('应用版本')}</label>
            <Input
              id="application-contribution-version"
              value={version}
              disabled={save.isPending || preview.isPending}
              onChange={(event) => {
                setVersion(event.target.value);
                preview.reset();
              }}
            />
            <p>
              {copy(
                '选择包含 plugin.json 的完整插件文件夹。检查后保存为应用，原始文件会保留，MCP 连接需单独配置和授权。'
              )}
            </p>
          </>
        )}
        <label htmlFor="application-contribution-target">{copy('保存到')}</label>
        <Select
          id="application-contribution-target"
          value={destination}
          disabled={save.isPending || preview.isPending || inventory.isPending || inventory.isError}
          onChange={(value) => {
            setDestination(value);
            const target = inventory.data?.find(({ app }) => app.id === value);
            if (target) setPackageKey(target.app.key);
            preview.reset();
            save.reset();
          }}
          options={[
            { label: copy('新应用'), value: 'new' },
            ...(inventory.data ?? []).map(({ app }) => ({ label: app.meta.name, value: app.id }))
          ]}
        />
        <div className="application-actions">
          <Upload {...upload} directory showUploadList={false}>
            <Button disabled={save.isPending || preview.isPending}>{copy('选择应用文件夹')}</Button>
          </Upload>
          {format === 'application' && (
            <Upload {...upload} accept=".yaml" showUploadList={false}>
              <Button disabled={save.isPending || preview.isPending}>
                {copy('选择 app.yaml')}
              </Button>
            </Upload>
          )}
          {files.length > 0 && (
            <Button
              disabled={save.isPending || preview.isPending}
              onClick={() => {
                setFiles([]);
                preview.reset();
              }}
            >
              {copy('清空文件')}
            </Button>
          )}
        </div>
        {files.length > 0 && (
          <p role="status">
            {copy('已选择 {{v0}} 个文件', { v0: files.length })} ·{' '}
            {files
              .slice(0, 4)
              .map((file) => file.name)
              .join('、')}
            {files.length > 4 ? '…' : ''}
          </p>
        )}
        {format === 'agent-plugins' && (
          <>
            <Button
              loading={preview.isPending}
              disabled={!files.length || !packageKey.trim() || !version.trim() || save.isPending}
              onClick={() => {
                setFileError('');
                preview.mutate(undefined, {
                  onError: (error) =>
                    setFileError(
                      error instanceof ApiError
                        ? [applicationError(error), ...manifestIssues(error)].join(' ')
                        : error instanceof Error
                          ? error.message
                          : copy('插件检查失败')
                    )
                });
              }}
            >
              {copy('检查插件接入')}
            </Button>
            {preview.data && (
              <div role="status">
                <p>
                  {copy('检查完成，原始版本：{{v0}}', {
                    v0: preview.data.originalVersion ?? copy('未声明')
                  })}
                </p>
                {preview.data.diagnostics.length > 0 && (
                  <ul>
                    {preview.data.diagnostics.map((item, index) => (
                      <li key={index}>
                        {item.path}: {item.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
        <Button
          type="primary"
          loading={save.isPending}
          disabled={
            !files.length ||
            inventory.isError ||
            inventory.isPending ||
            preview.isPending ||
            (format === 'agent-plugins' && !preview.data)
          }
          onClick={async () => {
            if (submitting.current) return;
            submitting.current = true;
            try {
              await save.mutateAsync();
            } catch (error) {
              if (!(error instanceof ApiError))
                setFileError(
                  error instanceof Error ? error.message : copy('文件读取失败，请重新选择。')
                );
            } finally {
              submitting.current = false;
            }
          }}
        >
          {copy('校验并保存')}
        </Button>
      </div>
      {fileError && <p role="alert">{fileError}</p>}
      {save.isError && !fileError && (
        <ContentState
          tone="error"
          title={applicationError(save.error)}
          description={manifestIssues(save.error).join('\n')}
        />
      )}
      {publish.isError && (
        <ContentState
          tone="error"
          title={applicationError(publish.error)}
          actions={<Button onClick={() => void inventory.refetch()}>{copy('刷新')}</Button>}
        />
      )}
      {notice && <p role="status">{notice}</p>}
      <h2>{copy('我的本地包')}</h2>
      {inventory.isPending ? (
        <ContentState title={copy('读取本地包')} busy />
      ) : inventory.isError ? (
        <ContentState
          title={copy('本地包读取失败')}
          tone="error"
          actions={<Button onClick={() => void inventory.refetch()}>{copy('重试')}</Button>}
        />
      ) : !inventory.data.length ? (
        <ContentState
          title={copy('还没有保存本地包')}
          description={copy('保存后可在这里管理版本。安装第三方插件请使用顶部“添加”。')}
        />
      ) : (
        <ul className="application-records">
          {inventory.data.map(({ app, versions }) => (
            <li key={app.id}>
              <h3>{app.meta.name}</h3>
              <p>{app.meta.summary}</p>
              {versions.map((version) => (
                <div className="application-version" key={version.id}>
                  <span>{version.definition.version}</span>
                  <span>
                    {copy(
                      version.revokedAt
                        ? '已撤销'
                        : app.publication.versionId === version.id
                          ? '已加入目录'
                          : '仅已保存'
                    )}
                  </span>
                  {!version.revokedAt && app.publication.versionId !== version.id && (
                    <Button
                      loading={publish.isPending && publish.variables?.versionId === version.id}
                      disabled={publish.isPending}
                      onClick={() =>
                        publish.mutate({
                          appId: app.id,
                          versionId: version.id,
                          revision: app.publication.revision
                        })
                      }
                    >
                      {copy('加入个人目录')}
                    </Button>
                  )}
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
