import { FilePicker } from '@keeco/components/basic/SpecialFields';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState } from 'react';
import { Button, Modal } from '@keeco/components/basic';
import { apiCommand, apiGet } from '../../shared/api/client';
import { createClientIdempotencyKey } from '../../shared/api/idempotency';
import { ApiError } from '../../shared/api/errors';

type Revision = Pick<
  import('./pluginLibraryPresentation').PluginPackage,
  'packageId' | 'packageKey' | 'components'
>;
const maxFileBytes = 8 * 1024 * 1024;
const maxTotalBytes = 64 * 1024 * 1024;

function base64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('无法读取所选文件，请重新选择。'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(file);
  });
}

export function StandardPluginImportModal({
  skillOnly = false,
  onClose,
  onImported
}: {
  skillOnly?: boolean;
  onClose(): void;
  onImported(revision: Revision): void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const forbidden = skillOnly
    ? interfaceCopy('当前空间不允许导入技能。')
    : '无权管理该范围的插件；企业插件需要相应的企业授权。';
  const [ready, setReady] = useState(false);
  const [head, setHead] = useState<string>();
  const select = (files: FileList | null) => {
    setFiles(Array.from(files ?? []));
    setError('');
    setHead(undefined);
    key.current = createClientIdempotencyKey('standard-plugin-import');
  };
  const key = useRef(createClientIdempotencyKey('standard-plugin-import'));
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const probe = new AbortController();
    void apiGet<{ import: boolean; catalog: boolean }>('/api/v1/standard-plugins/capabilities', {
      signal: probe.signal
    })
      .then((capabilities) => {
        if (!mounted.current || probe.signal.aborted) return;
        setReady(capabilities.import);
        if (!capabilities.import) setError(forbidden);
      })
      .catch((cause) => {
        if (mounted.current && !probe.signal.aborted)
          setError(
            cause instanceof ApiError && cause.status === 403
              ? forbidden
              : skillOnly
                ? interfaceCopy('暂时无法读取技能导入设置，请重新打开。')
                : '暂时无法读取插件管理能力，请稍后重新打开。'
          );
      });
    return () => {
      mounted.current = false;
      probe.abort();
      controller.current?.abort();
    };
  }, [skillOnly, forbidden]);
  const submit = async () => {
    if (!files.length || busy || !ready) return;
    setBusy(true);
    setError('');
    const request = new AbortController();
    controller.current = request;
    try {
      if (
        files.length > 4096 ||
        files.some((file) => file.size > maxFileBytes) ||
        files.reduce((total, file) => total + file.size, 0) > maxTotalBytes
      )
        throw new Error('最多选择 4096 个文件，每个不超过 8 MiB，总大小不超过 64 MiB。');
      const entries = await Promise.all(
        files.map(async (file) => ({
          path: file.webkitRelativePath
            ? file.webkitRelativePath.split('/').slice(1).join('/')
            : file.name,
          contentBase64: await base64(file)
        }))
      );
      const hasSkill = entries.some((entry) => entry.path === 'SKILL.md');
      if (skillOnly && !hasSkill)
        throw new Error(interfaceCopy('请选择 SKILL.md 文件或包含它的技能目录。'));
      const format = skillOnly
        ? 'skill'
        : entries.some((entry) => entry.path === 'plugin.json')
          ? 'agent-plugins'
          : entries.some((entry) => entry.path === 'package.json')
            ? 'bundle'
            : hasSkill
              ? 'skill'
              : null;
      if (!format) throw new Error('请选择包含 plugin.json、package.json 或 SKILL.md 的目录。');
      request.signal.throwIfAborted();
      const result = await apiCommand<{ revision: Revision }>(
        '/api/v1/standard-plugins/imports',
        {
          idempotencyKey: key.current,
          format,
          ...(head ? { expectedHeadDigest: head } : {}),
          files: entries
        },
        { signal: request.signal }
      );
      if (mounted.current) onImported(result.revision);
    } catch (cause) {
      if (mounted.current && !request.signal.aborted) {
        const conflict =
          cause instanceof ApiError && cause.status === 409
            ? (cause.body as { error?: { code?: string; expectedHeadDigest?: string } } | null)
                ?.error
            : undefined;
        if (
          conflict?.code === 'skill_version_exists' &&
          typeof conflict.expectedHeadDigest === 'string' &&
          /^sha256:[0-9a-f]{64}$/.test(conflict.expectedHeadDigest)
        ) {
          setHead(conflict.expectedHeadDigest);
          key.current = createClientIdempotencyKey('standard-plugin-import');
          setError('此技能已有版本。可以保留现有安装并导入新版本。');
          return;
        }
        setError(
          cause instanceof ApiError
            ? cause.status === 403
              ? forbidden
              : skillOnly
                ? interfaceCopy('导入失败，请检查 SKILL.md 的名称、描述和正文后重试。')
                : '导入未完成，请检查插件内容或稍后重试。'
            : cause instanceof Error
              ? cause.message
              : '导入未完成，请重试。'
        );
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <Modal
      title={interfaceCopy(skillOnly ? '导入本地技能' : '导入插件')}
      open
      overlaySize="standard"
      onCancel={onClose}
      footer={null}
    >
      <label>
        {interfaceCopy(skillOnly ? '技能目录' : '插件目录')}
        <FilePicker
          multiple
          aria-label={interfaceCopy(skillOnly ? '技能目录' : '插件目录')}
          disabled={busy || !ready}
          ref={(node) => {
            node?.setAttribute('webkitdirectory', '');
          }}
          onChange={(event) => select(event.target.files)}
        />
      </label>
      <label>
        {interfaceCopy(skillOnly ? 'SKILL.md' : '技能文件')}
        <FilePicker
          accept=".md"
          aria-label={interfaceCopy(skillOnly ? 'SKILL.md' : '技能文件')}
          disabled={busy || !ready}
          onChange={(event) => select(event.target.files)}
        />
      </label>
      {files.length > 0 && (
        <p>
          {interfaceCopy('已选择 ')}
          {files.length}
          {interfaceCopy(' 个文件')}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <Button
        aria-label={interfaceCopy(head ? '导入新版本' : skillOnly ? '导入技能' : '导入插件目录')}
        type="primary"
        loading={busy}
        disabled={!files.length || busy || !ready}
        onClick={() => void submit()}
      >
        {interfaceCopy(head ? '导入新版本' : '导入')}
      </Button>
    </Modal>
  );
}
