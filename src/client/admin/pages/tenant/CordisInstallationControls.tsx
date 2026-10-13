import { FilePicker } from '@keeco/components/basic/SpecialFields';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Drawer,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space
} from '@keeco/components/basic';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import {
  createClientIdempotencyKey,
  pluginConfigurationsApi,
  type InstalledPluginPackage
} from '@keeco/shared/api';
import { PluginConfigurationForm } from '@keeco/shared/pluginMarket';

export function CordisInstallationControls({
  plugin,
  tenantId
}: {
  plugin: InstalledPluginPackage;
  tenantId: string;
}) {
  const { message } = App.useApp();
  const queries = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const target = {
    scope: 'tenant' as const,
    tenantId,
    installationHandle: plugin.installationHandle,
    pluginKey: plugin.pluginKey
  };
  const configuration = useQuery({
    queryKey: ['cordis-configuration', tenantId, plugin.installationHandle],
    queryFn: ({ signal }) => pluginConfigurationsApi.get(target, signal),
    enabled: open
  });
  const [versionTarget, setVersionTarget] = useState<string>();
  const versions = useQuery({
    queryKey: ['cordis-versions', tenantId, plugin.installationHandle],
    queryFn: () =>
      apiGet<{
        available: { packageId: string; version: string; current: boolean }[];
        history: { id: string; version: string }[];
      }>('/api/v1/plugin-market/native/versions', {
        query: { installationHandle: plugin.installationHandle }
      }),
    enabled: open
  });
  async function changeVersion() {
    if (!versionTarget) return;
    setBusy(true);
    try {
      const rollback = versionTarget.startsWith('rollback:');
      await apiCommand(
        '/api/v1/plugin-market/native/version',
        {
          installationHandle: plugin.installationHandle,
          expectedControlVersion: controlVersion,
          action: rollback ? 'rollback' : 'upgrade',
          ...(rollback
            ? { rollbackVersionId: versionTarget.slice(9) }
            : { targetPackageId: versionTarget })
        },
        { headers: { 'Idempotency-Key': createClientIdempotencyKey('cordis-version') } }
      );
      message.success('插件版本已切换；后续运行请重新绑定。');
      setVersionTarget(undefined);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '版本切换失败');
      throw error;
    } finally {
      setBusy(false);
      await refresh();
    }
  }
  const refresh = () => queries.invalidateQueries();
  const controlVersion = Math.max(
    configuration.data?.configuration.controlVersion ?? 0,
    plugin.native!.controlVersion
  );
  async function lifecycle(action: 'enable' | 'disable' | 'uninstall') {
    setBusy(true);
    try {
      const response =
        action === 'uninstall'
          ? await apiCommand<{ data: { kind?: string } }>(
              '/api/v1/plugin-market/native/uninstall',
              {
                installationHandle: plugin.installationHandle,
                expectedControlVersion: controlVersion
              },
              { headers: { 'Idempotency-Key': createClientIdempotencyKey('cordis-uninstall') } }
            )
          : await apiCommand<{ data: { kind?: string } }>(
              `/api/v1/plugin-installations/${encodeURIComponent(plugin.installationHandle)}/runtime/${action}`,
              { expectedControlVersion: controlVersion },
              { headers: { 'Idempotency-Key': createClientIdempotencyKey(`cordis-${action}`) } }
            );
      const kind = response.data.kind;
      if (kind === 'restart-required') message.info('需要重启后生效，当前仍使用原配置。');
      else if (kind === 'pending') message.info('操作已保存，尚未生效。');
      else
        message.success(
          action === 'uninstall'
            ? '插件已卸载。'
            : action === 'enable'
              ? '插件已启用。'
              : '插件已停用。'
        );
    } catch (error) {
      message.error(error instanceof Error ? error.message : '插件操作失败');
      if (action !== 'enable') throw error;
    } finally {
      setBusy(false);
      await refresh();
    }
  }
  async function write(action: 'save' | 'disable' | 'reset', values: Record<string, unknown> = {}) {
    setBusy(true);
    try {
      const key = createClientIdempotencyKey(`cordis-${action}`);
      return action === 'save'
        ? await pluginConfigurationsApi.upsert(target, {
            values,
            expectedControlVersion: controlVersion,
            idempotencyKey: key
          })
        : action === 'disable'
          ? await pluginConfigurationsApi.disable(target, controlVersion, key)
          : await pluginConfigurationsApi.delete(target, controlVersion, key);
    } finally {
      setBusy(false);
      await refresh();
    }
  }
  return (
    <>
      <Space wrap>
        <Button onClick={() => setOpen(true)}>配置</Button>
        <Button loading={busy} onClick={() => void lifecycle('enable')}>
          {plugin.native?.desiredState === 'enabled' ? '重新启用' : '启用'}
        </Button>
        <Popconfirm
          title="停用此插件？"
          description="停止新调用并排空当前调用。"
          onConfirm={() => lifecycle('disable')}
        >
          <Button danger disabled={busy || plugin.native?.desiredState === 'disabled'}>
            停用
          </Button>
        </Popconfirm>
        <Popconfirm
          title="卸载此插件？"
          description="保留历史执行及配置记录；重新使用需要重新安装。"
          onConfirm={() => lifecycle('uninstall')}
        >
          <Button danger disabled={busy || plugin.native?.desiredState !== 'disabled'}>
            卸载
          </Button>
        </Popconfirm>
      </Space>
      <Drawer
        title={`${plugin.name} · 租户配置`}
        open={open}
        onClose={() => setOpen(false)}
        overlaySize="wide"
      >
        <Space wrap style={{ marginBottom: 16 }}>
          <Select
            aria-label="插件版本"
            placeholder="选择升级或回滚版本"
            value={versionTarget}
            onChange={setVersionTarget}
            style={{ minWidth: 240 }}
            options={[
              ...(versions.data?.available ?? [])
                .filter((v) => !v.current)
                .map((v) => ({ value: v.packageId, label: `切换到 ${v.version}` })),
              ...(versions.data?.history ?? []).map((v) => ({
                value: `rollback:${v.id}`,
                label: `回滚到 ${v.version}`
              }))
            ]}
          />
          <Popconfirm
            title="切换插件版本？"
            description="保持安装身份；旧绑定不会自动换用新代码。回滚恢复该版本原配置。"
            onConfirm={changeVersion}
          >
            <Button loading={busy} disabled={!versionTarget}>
              切换版本
            </Button>
          </Popconfirm>
        </Space>
        {versions.error ? <Alert type="error" title="版本记录读取失败" /> : null}
        {configuration.error ? (
          <Alert
            type="error"
            title={configuration.error.message}
            action={<Button onClick={() => void configuration.refetch()}>重试</Button>}
          />
        ) : null}
        {configuration.data ? (
          <PluginConfigurationForm
            configuration={configuration.data}
            scope="tenant"
            pending={busy}
            onValidate={(values) =>
              pluginConfigurationsApi.validate(
                target,
                values,
                createClientIdempotencyKey('cordis-validate')
              )
            }
            onSave={(values) => write('save', values)}
            onDisable={() => write('disable')}
            onDelete={() => write('reset')}
          />
        ) : null}
      </Drawer>
    </>
  );
}

/** Import immutable bytes through the same metadata/content APIs used by operators. */
export function CordisPackageImport({ onImported }: { onImported: () => void }) {
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState('');
  const [trusted, setTrusted] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      const parsed: unknown = JSON.parse(source);
      if (!parsed || typeof parsed !== 'object' || !('package' in parsed) || !('files' in parsed))
        throw new Error('包需要包含 package 和 files。');
      const input = parsed as { package: Record<string, unknown>; files: unknown[] };
      if (
        !input.package ||
        typeof input.package !== 'object' ||
        Array.isArray(input.package) ||
        !Array.isArray(input.files) ||
        !input.files.length
      )
        throw new Error('插件包格式无效。');
      const manifest = input.package.manifest as { entries?: unknown } | undefined;
      if (!Array.isArray(manifest?.entries) || !manifest.entries.length)
        throw new Error('插件包必须声明入口 entries。');
      const registered = await apiCommand<{ data: { id: string } }>('/api/v1/plugin-packages', {
        ...input.package,
        trust: trusted ? 'trusted' : 'untrusted'
      });
      await apiCommand(
        `/api/v1/plugin-packages/${encodeURIComponent(registered.data.id)}/content`,
        { files: input.files }
      );
      message.success(
        trusted ? '内容已导入，可从安装列表选择。' : '内容已导入为不受信包，不能在进程内启用。'
      );
      setOpen(false);
      onImported();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导入失败');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button onClick={() => setOpen(true)}>导入 插件包</Button>
      <Modal
        title="导入 插件包"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void submit()}
        confirmLoading={busy}
        okText="导入"
      >
        <p>
          上传包含 package 注册信息及 files（path、contentBase64）的 JSON 包。导入后再安装和启用。
        </p>
        <FilePicker
          accept="application/json,.json"
          aria-label="插件包文件"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void file.text().then(setSource);
          }}
        />
        <Input.TextArea
          aria-label="插件包 JSON"
          value={source}
          onChange={(event) => setSource(event.target.value)}
          autoSize={{ minRows: 6, maxRows: 15 }}
        />
        <Checkbox checked={trusted} onChange={(event) => setTrusted(event.target.checked)}>
          我已审查并信任此插件代码，允许它在服务进程内运行。
        </Checkbox>
      </Modal>
    </>
  );
}
