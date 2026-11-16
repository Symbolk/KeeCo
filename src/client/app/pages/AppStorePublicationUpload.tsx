import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { appStoreExternalPublicationInputSchema } from '@keeco/contracts';
import { Button, Form, Input, Select, FilePicker } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ApiError } from '@keeco/shared/api/errors';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import {
  pluginResourceManagementApi,
  type ExternalPublication,
  type ExternalPublicationInput
} from '@keeco/shared/api/pluginResourceManagement';

const copy = (value: string) => interfaceCopy(value);
interface SelectedFile {
  path: string;
  file: File;
}
interface Metadata {
  entryPath: string;
  name: string;
  summary: string;
  publisherName: string;
  label: string;
}
const emptyMetadata: Metadata = {
  entryPath: '',
  name: '',
  summary: '',
  publisherName: '',
  label: ''
};
const fileLimit = 2 * 1024 * 1024;
const totalLimit = 16 * 1024 * 1024;

export interface PublicationUploadSource {
  publicationId: string;
  sourceId: string;
  entryPaths: string[];
  visibility: ExternalPublicationInput['visibility'];
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(copy('文件读取失败，请重新选择文件。')));
    reader.onabort = () => reject(new Error(copy('文件读取已取消。')));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string' || !result.includes(';base64,')) {
        reject(new Error(copy('文件读取失败，请重新选择文件。')));
        return;
      }
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}

/** Mirrors intake limits before reading bytes; the server remains the scanning and admission authority. */
export async function preparePublicationInput(
  files: SelectedFile[],
  metadata: Metadata[],
  idempotencyKey: string,
  options: Pick<ExternalPublicationInput, 'visibility' | 'sourceId'> = { visibility: 'owner' }
): Promise<ExternalPublicationInput> {
  if (!files.length || files.length > 512) throw new Error(copy('请选择 1–512 个文件。'));
  const paths = new Set<string>();
  let total = 0;
  for (const entry of files) {
    const segments = entry.path.split('/');
    if (
      entry.path.length > 240 ||
      !/^[A-Za-z0-9_.\-/]+$/.test(entry.path) ||
      segments.length > 16 ||
      segments.some(
        (segment) => !segment || segment === '.' || segment === '..' || segment.endsWith('.')
      )
    ) {
      throw new Error(
        copy(
          '文件路径须为相对路径，仅使用英文字母、数字、下划线、连字符、点和斜线；不能包含空段或上级目录。'
        )
      );
    }
    const normalized = entry.path.toLowerCase();
    if (paths.has(normalized)) throw new Error(copy('文件路径重复，请检查清单。'));
    paths.add(normalized);
    if (entry.file.size > fileLimit) throw new Error(copy('单个文件不能超过 2 MiB。'));
    total += entry.file.size;
    if (total > totalLimit) throw new Error(copy('文件总大小不能超过 16 MiB。'));
  }
  const entries = files.filter((entry) => /^skills\/[A-Za-z0-9_.-]+\/SKILL\.md$/.test(entry.path));
  if (!entries.length)
    throw new Error(copy('上传须包含技能入口，路径为 skills/技能目录/SKILL.md。'));
  const componentPaths = metadata.map((component) => component.entryPath);
  if (
    componentPaths.length !== entries.length ||
    new Set(componentPaths).size !== componentPaths.length ||
    entries.some((entry) => !componentPaths.includes(entry.path))
  )
    throw new Error(copy('请为文件清单中的每个技能入口填写一份信息，入口路径须完全一致且不重复。'));
  if (
    metadata.some(
      (component) =>
        !component.name.trim() || !component.label.trim() || !component.publisherName.trim()
    )
  )
    throw new Error(copy('请填写名称、版本和发布者。'));
  const payload = {
    visibility: options.visibility,
    ...(options.sourceId ? { sourceId: options.sourceId } : {}),
    idempotencyKey,
    components: metadata.map((component) => ({ ...component })),
    files: [] as ExternalPublicationInput['files']
  };
  // Sequential reads bound transient memory without omitting any selected file.
  for (const entry of files)
    payload.files.push({ path: entry.path, base64: await readBase64(entry.file) });
  const parsed = appStoreExternalPublicationInputSchema.safeParse(payload);
  if (!parsed.success)
    throw new Error(copy('上传信息超出允许范围，请检查名称、版本、发布者和文件清单。'));
  // This includes base64 and metadata, not only the original file byte total.
  if (new TextEncoder().encode(JSON.stringify(parsed.data)).byteLength > 24 * 1024 * 1024)
    throw new Error(copy('上传请求过大，请减少文件后重试。'));
  return parsed.data;
}

export function AppStorePublicationUpload({
  open,
  onCancel,
  onSubmitted,
  enterpriseId,
  source,
  validateSource,
  refreshSource,
  onDirtyChange
}: {
  open: boolean;
  enterpriseId?: string;
  source?: PublicationUploadSource;
  validateSource?: () => boolean;
  refreshSource?: () => Promise<unknown>;
  onDirtyChange?: (dirty: boolean) => void;
  onCancel: () => void;
  onSubmitted: (result: ExternalPublication) => void;
}) {
  const fieldId = useId();
  const live = useRef(true);
  // Every availability/target transition invalidates preparation that has not sent bytes.
  // Reopening the same target never silently resumes a previous preparation.
  const sourceId = source?.sourceId;
  const admission = useRef({ open, enterpriseId, sourceId });
  useLayoutEffect(() => {
    admission.current = { open, enterpriseId, sourceId };
  }, [open, enterpriseId, sourceId]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [metadata, setMetadata] = useState<Metadata[]>(() =>
    source?.entryPaths.length
      ? source.entryPaths.map((entryPath) => ({ ...emptyMetadata, entryPath }))
      : [{ ...emptyMetadata }]
  );
  const [visibility, setVisibility] = useState<ExternalPublicationInput['visibility']>(
    source?.visibility ?? 'owner'
  );
  const [pending, setPending] = useState(false);
  const [frozen, setFrozen] = useState<ExternalPublicationInput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editableFailure, setEditableFailure] = useState(false);
  const running = useRef(false);
  useEffect(() => {
    onDirtyChange?.(
      files.length > 0 ||
        !!frozen ||
        visibility !== (source?.visibility ?? 'owner') ||
        metadata.some((component) => Object.values(component).some(Boolean))
    );
  }, [files, frozen, metadata, onDirtyChange, source?.visibility, visibility]);
  const choose = (selected: FileList | null, directory = false) => {
    if (!selected || running.current || frozen) return;
    if (selected.length > 512) {
      setError(copy('请选择 1–512 个文件。'));
      return;
    }
    setError(null);
    const entries = Array.from(selected, (file) => ({
      file,
      path: file.webkitRelativePath || file.name
    }));
    // Directory inputs prefix paths with the selected folder, which is not part of the package.
    const root = directory ? entries[0]?.file.webkitRelativePath.split('/')[0] : undefined;
    const prefix = root ? `${root}/` : undefined;
    const stripRoot =
      prefix && entries.every(({ file }) => file.webkitRelativePath.startsWith(prefix));
    setFiles(
      entries.map((entry) =>
        stripRoot ? { ...entry, path: entry.path.slice(prefix.length) } : entry
      )
    );
  };
  const submit = async () => {
    const preparation = admission.current;
    if (!live.current || !preparation.open || running.current) return;
    running.current = true;
    setPending(true);
    setError(null);
    let sent = false;
    try {
      const payload =
        frozen ??
        (await preparePublicationInput(
          files,
          metadata,
          createClientIdempotencyKey('app-store-upload'),
          { visibility, sourceId: preparation.sourceId }
        ));
      if (!live.current) return;
      if (preparation !== admission.current || !admission.current.open) {
        setError(copy('上传准备已停止，请重新提交。'));
        return;
      }
      if (!frozen && preparation.sourceId && validateSource && !validateSource())
        throw new Error(copy('来源状态已变化或暂不可读，请重新读取后提交。'));
      setFrozen(payload);
      setEditableFailure(false);
      sent = true;
      const result = await pluginResourceManagementApi.submitPublication(
        payload,
        preparation.enterpriseId
      );
      if (!live.current) return;
      setFrozen(null);
      setFiles([]);
      setMetadata([{ ...emptyMetadata }]);
      setVisibility(source?.visibility ?? 'owner');
      onSubmitted(result);
    } catch (failure) {
      if (!live.current) return;
      setError(failure instanceof Error ? failure.message : copy('上传失败，请重试。'));
      if (sent)
        setEditableFailure(
          failure instanceof ApiError && [400, 401, 403, 404, 422].includes(failure.status)
        );
    } finally {
      running.current = false;
      if (live.current) setPending(false);
    }
  };
  if (!open) return null;
  const disabled = pending || !!frozen;
  const updateMetadata = (index: number, field: keyof Metadata, value: string) =>
    setMetadata((previous) =>
      previous.map((component, position) =>
        position === index ? { ...component, [field]: value } : component
      )
    );
  return (
    <section
      className="app-store-section app-store-publication-upload"
      aria-label={copy(source ? '上传新版本' : '上传来源')}
    >
      <h2>{copy(source ? '上传新版本' : '上传来源')}</h2>
      <Form layout="vertical" onFinish={() => void submit()}>
        {source && <p>{source.entryPaths.join('、')}</p>}
        <Form.Item label={copy('可见范围')} htmlFor={`${fieldId}-visibility`}>
          <Select
            id={`${fieldId}-visibility`}
            aria-label={copy('可见范围')}
            value={visibility}
            disabled={disabled}
            options={[
              { value: 'owner', label: copy('仅所有者') },
              { value: 'public', label: copy('公开') }
            ]}
            onChange={(value) => {
              if (value === 'owner' || value === 'public') setVisibility(value);
            }}
          />
        </Form.Item>
        <Form.Item label={copy('文件')} htmlFor={`${fieldId}-files`}>
          <FilePicker
            id={`${fieldId}-files`}
            aria-label={copy('文件')}

            multiple
            disabled={disabled}
            onChange={(event) => {
              choose(event.target.files);
              event.target.value = '';
            }}
          />
        </Form.Item>
        <Form.Item label={copy('目录')} htmlFor={`${fieldId}-directory`}>
          <FilePicker
            id={`${fieldId}-directory`}
            aria-label={copy('目录')}

            multiple
            {...{ webkitdirectory: '' }}
            disabled={disabled}
            onChange={(event) => {
              choose(event.target.files, true);
              event.target.value = '';
            }}
          />
        </Form.Item>
        {files.length > 0 && (
          <section className="app-store-section" aria-label={copy('文件清单')}>
            <p>
              {files.length} {copy('个文件')} ·{' '}
              {(files.reduce((sum, entry) => sum + entry.file.size, 0) / 1024).toFixed(1)} KiB
            </p>
            {files.map((entry, index) => (
              <Form.Item
                key={index}
                label={`${copy('文件路径')} ${index + 1}`}
                htmlFor={`${fieldId}-path-${index}`}
              >
                <Input
                  id={`${fieldId}-path-${index}`}
                  value={entry.path}
                  disabled={disabled}
                  maxLength={240}
                  onChange={(event) =>
                    setFiles((previous) =>
                      previous.map((value, position) =>
                        position === index ? { ...value, path: event.target.value } : value
                      )
                    )
                  }
                />
                <span>
                  {entry.file.name} · {entry.file.size} B
                </span>
              </Form.Item>
            ))}
          </section>
        )}
        {metadata.map((component, index) => (
          <section
            key={index}
            className="app-store-section"
            aria-label={`${copy('技能入口')} ${index + 1}`}
          >
            <Form.Item label={copy('入口路径')} htmlFor={`${fieldId}-entry-${index}`} required>
              <Input
                id={`${fieldId}-entry-${index}`}
                value={component.entryPath}
                placeholder="skills/my-skill/SKILL.md"
                maxLength={240}
                disabled={disabled}
                onChange={(event) => updateMetadata(index, 'entryPath', event.target.value)}
              />
            </Form.Item>
            {(
              [
                ['name', '名称', 160],
                ['label', '版本', 120],
                ['publisherName', '发布者', 160]
              ] as const
            ).map(([key, label, maxLength]) => (
              <Form.Item
                key={key}
                label={copy(label)}
                htmlFor={`${fieldId}-${key}-${index}`}
                required
              >
                <Input
                  id={`${fieldId}-${key}-${index}`}
                  value={component[key]}
                  maxLength={maxLength}
                  disabled={disabled}
                  onChange={(event) => updateMetadata(index, key, event.target.value)}
                />
              </Form.Item>
            ))}
            <Form.Item label={copy('摘要')} htmlFor={`${fieldId}-summary-${index}`}>
              <Input.TextArea
                id={`${fieldId}-summary-${index}`}
                value={component.summary}
                maxLength={2000}
                disabled={disabled}
                onChange={(event) => updateMetadata(index, 'summary', event.target.value)}
              />
            </Form.Item>
            {metadata.length > 1 && (
              <Button
                type="text"
                disabled={disabled}
                onClick={() =>
                  setMetadata((previous) => previous.filter((_, position) => position !== index))
                }
              >
                {copy('移除入口信息')}
              </Button>
            )}
          </section>
        ))}
        <Button
          disabled={disabled || metadata.length >= 512}
          onClick={() => setMetadata((previous) => [...previous, { ...emptyMetadata }])}
        >
          {copy('添加技能入口')}
        </Button>
        <p>
          {copy(
            visibility === 'public'
              ? '扫描通过后此版本将公开发布。完整文件将上传；本地检查不代表扫描通过。'
              : '完整文件将上传并交由服务端扫描，仅所有者可见；本地检查不代表扫描通过。'
          )}
        </p>
        {error && <p role="alert">{error}</p>}
        {error && source && refreshSource && !frozen && (
          <Button
            disabled={pending}
            onClick={() =>
              void refreshSource()
                .then(() => {
                  if (live.current && validateSource?.()) setError(null);
                })
                .catch((failure: unknown) => {
                  if (live.current)
                    setError(failure instanceof Error ? failure.message : copy('来源读取失败。'));
                })
            }
          >
            {copy('重新读取来源')}
          </Button>
        )}
        {frozen && error && (
          <p>
            {copy(
              editableFailure
                ? '请求已被拒绝，可以重试或重新编辑。'
                : '上传结果未确认，请重试同一请求。返回列表不会取消可能已接收的处理。'
            )}
          </p>
        )}
        <div className="app-store-install-buttons">
          <Button type="text" disabled={pending} onClick={onCancel}>
            {copy(source ? '返回发布记录' : '返回列表')}
          </Button>
          {frozen && editableFailure && (
            <Button
              disabled={pending}
              onClick={() => {
                setFrozen(null);
                setError(null);
                setEditableFailure(false);
              }}
            >
              {copy('重新编辑')}
            </Button>
          )}
          <Button type="primary" htmlType="submit" loading={pending}>
            {copy(frozen ? '重试上传' : '上传并扫描')}
          </Button>
        </div>
      </Form>
    </section>
  );
}
