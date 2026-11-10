import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  Alert,
  App,
  Button,
  Flex,
  Form,
  Input,
  Modal,
  Radio,
  Segmented,
  Select,
  Space,
  Tooltip,
  Typography
} from '@keeco/components/basic';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  mergeKeyValueEntries,
  parseKeyValueText,
  serializeKeyValueEntries,
  validateKeyValueEntryName,
  type KeyValueEntry,
  type KeyValueParseIssue,
  type KeyValueSource
} from './keyValueText';

export interface KeyValueEditorProps {
  value: KeyValueEntry[];
  onChange: (entries: KeyValueEntry[]) => void;
  /** Binding options offered when source !== 'literal'. */
  bindingOptions?: { label: string; value: string }[];
  /** Names that must not be edited or removed, with the reason shown to the user. */
  lockedNames?: { name: string; reason: string }[];
  /** Hide the source selector entirely when the consumer only supports literals. */
  sourceEditable?: boolean;
  disabled?: boolean;
  title?: ReactNode;
  extra?: ReactNode;
}

type EditorMode = 'entries' | 'text';
type PasteStrategy = 'merge' | 'replace';

const SOURCE_OPTIONS: { label: string; value: KeyValueSource }[] = [
  {
    get label() {
      return interfaceCopy('字面量');
    },
    value: 'literal'
  },
  {
    get label() {
      return interfaceCopy('系统服务');
    },
    value: 'systemService'
  },
  {
    get label() {
      return interfaceCopy('托管投影');
    },
    value: 'managedProjection'
  }
];

const MODE_OPTIONS = [
  {
    get label() {
      return interfaceCopy('条目模式');
    },
    value: 'entries' as const
  },
  {
    get label() {
      return interfaceCopy('文本模式');
    },
    value: 'text' as const
  }
];

function createEmptyEntry(): KeyValueEntry {
  return { name: '', source: 'literal', value: '' };
}

function normalizeEntry(entry: KeyValueEntry, sourceEditable: boolean): KeyValueEntry {
  if (!sourceEditable || entry.source === 'literal') {
    return {
      name: entry.name,
      source: 'literal',
      value: entry.value ?? ''
    };
  }
  return {
    name: entry.name,
    source: entry.source,
    binding: entry.binding ?? ''
  };
}

function applySourceChange(entry: KeyValueEntry, source: KeyValueSource): KeyValueEntry {
  if (source === 'literal') {
    return { name: entry.name, source: 'literal', value: entry.value ?? '' };
  }
  return { name: entry.name, source, binding: entry.binding ?? '' };
}

/** Entry-mode name error: required/pattern first, then duplicate (first occurrence stays clean). */
function entryNameError(
  name: string,
  index: number,
  entries: readonly KeyValueEntry[]
): string | undefined {
  const baseError = validateKeyValueEntryName(name);
  if (baseError) {
    return baseError;
  }
  const firstIndex = entries.findIndex((entry) => entry.name === name);
  if (firstIndex >= 0 && firstIndex < index) {
    return `重复的名称：${name}`;
  }
  return undefined;
}

export function KeyValueEditor({
  value,
  onChange,
  bindingOptions,
  lockedNames,
  sourceEditable = true,
  disabled = false,
  title,
  extra
}: KeyValueEditorProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { message } = App.useApp();

  const [form] = Form.useForm<{ entries: KeyValueEntry[] }>();
  const [mode, setMode] = useState<EditorMode>('entries');
  const [textDraft, setTextDraft] = useState('');
  const [textIssues, setTextIssues] = useState<KeyValueParseIssue[]>([]);
  const [modeBlockMessage, setModeBlockMessage] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteStrategy, setPasteStrategy] = useState<PasteStrategy>('merge');
  const [pasteIssues, setPasteIssues] = useState<KeyValueParseIssue[]>([]);

  const lockedReasonByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of lockedNames ?? []) {
      map.set(item.name, item.reason);
    }
    return map;
  }, [lockedNames]);

  const syncFormEntries = useCallback(
    (entries: KeyValueEntry[]) => {
      form.setFieldsValue({
        entries: entries.map((entry) => normalizeEntry(entry, sourceEditable))
      });
    },
    [form, sourceEditable]
  );

  useEffect(() => {
    if (mode === 'entries') {
      syncFormEntries(value);
    }
  }, [mode, syncFormEntries, value]);

  const emitEntries = useCallback(
    (entries: KeyValueEntry[]) => {
      const normalized = entries.map((entry) => normalizeEntry(entry, sourceEditable));
      onChange(normalized);
      syncFormEntries(normalized);
      return normalized;
    },
    [onChange, sourceEditable, syncFormEntries]
  );

  const handleModeChange = (next: EditorMode) => {
    if (next === mode) {
      return;
    }

    if (next === 'text') {
      setTextDraft(
        serializeKeyValueEntries(value.map((entry) => normalizeEntry(entry, sourceEditable)))
      );
      setTextIssues([]);
      setModeBlockMessage(null);
      setMode('text');
      return;
    }

    const parsed = parseKeyValueText(textDraft);
    if (parsed.issues.length > 0) {
      setTextIssues(parsed.issues);
      setModeBlockMessage('文本存在解析错误，请先修复后再切换到条目模式');
      return;
    }

    setModeBlockMessage(null);
    setTextIssues([]);
    emitEntries(parsed.entries);
    setMode('entries');
  };

  const handleTextChange = (nextText: string) => {
    setTextDraft(nextText);
    const parsed = parseKeyValueText(nextText);
    setTextIssues(parsed.issues);
    if (parsed.issues.length === 0) {
      setModeBlockMessage(null);
      onChange(parsed.entries.map((entry) => normalizeEntry(entry, sourceEditable)));
    }
  };

  const readCurrentEntries = () => {
    const fromForm = form.getFieldValue('entries') as KeyValueEntry[] | undefined;
    return (fromForm ?? value).map((entry) => normalizeEntry(entry, sourceEditable));
  };

  const updateEntryAt = (index: number, patch: Partial<KeyValueEntry>) => {
    const current = readCurrentEntries();
    const next = current.map((entry, entryIndex) => {
      if (entryIndex !== index) {
        return entry;
      }
      if (patch.source) {
        return applySourceChange({ ...entry, ...patch }, patch.source);
      }
      return normalizeEntry({ ...entry, ...patch }, sourceEditable);
    });
    emitEntries(next);
  };

  const removeEntryAt = (index: number) => {
    const current = readCurrentEntries();
    const target = current[index];
    if (target && lockedReasonByName.has(target.name)) {
      return;
    }
    emitEntries(current.filter((_, entryIndex) => entryIndex !== index));
  };

  const addEntry = () => {
    emitEntries([...readCurrentEntries(), createEmptyEntry()]);
  };

  const openPasteModal = () => {
    setPasteText('');
    setPasteIssues([]);
    setPasteStrategy('merge');
    setPasteOpen(true);
  };

  const confirmPaste = () => {
    const parsed = parseKeyValueText(pasteText);
    if (parsed.issues.length > 0) {
      setPasteIssues(parsed.issues);
      return;
    }

    const incoming = parsed.entries.map((entry) => normalizeEntry(entry, sourceEditable));
    let next = pasteStrategy === 'replace' ? incoming : mergeKeyValueEntries(value, incoming);

    if (pasteStrategy === 'replace' && lockedReasonByName.size > 0) {
      const lockedKept = value
        .filter((entry) => lockedReasonByName.has(entry.name))
        .map((entry) => normalizeEntry(entry, sourceEditable));
      const lockedNamesSet = new Set(lockedKept.map((entry) => entry.name));
      next = [...lockedKept, ...next.filter((entry) => !lockedNamesSet.has(entry.name))];
    }

    const normalized = emitEntries(next);
    if (mode === 'text') {
      setTextDraft(serializeKeyValueEntries(normalized));
      setTextIssues([]);
      setModeBlockMessage(null);
    }

    setPasteOpen(false);
    message.success(pasteStrategy === 'replace' ? '已替换条目' : '已合并条目');
  };

  const bindingSelectOptions = bindingOptions ?? [];
  const entriesForRender = value;

  return (
    <div className="key-value-editor">
      <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
        <Segmented<EditorMode>
          options={MODE_OPTIONS}
          value={mode}
          disabled={disabled}
          onChange={handleModeChange}
        />
        <Space wrap>
          {extra}
          <Button disabled={disabled} onClick={openPasteModal}>
            {interfaceCopy('从 .properties / .env 粘贴')}
          </Button>
        </Space>
      </Flex>

      {title ? (
        <div style={{ marginTop: 12 }}>
          {typeof title === 'string' || typeof title === 'number' ? (
            <Typography.Text strong>{title}</Typography.Text>
          ) : (
            title
          )}
        </div>
      ) : null}

      {modeBlockMessage ? (
        <Alert style={{ marginTop: 12 }} type="warning" showIcon title={modeBlockMessage} />
      ) : null}

      {mode === 'entries' ? (
        <Form
          form={form}
          component={false}
          initialValues={{
            entries: value.map((entry) => normalizeEntry(entry, sourceEditable))
          }}
        >
          <Form.List name="entries">
            {(fields) => (
              <div style={{ marginTop: 12 }}>
                <Flex vertical gap={8}>
                  {fields.map((field, index) => {
                    const entry = entriesForRender[index] ?? createEmptyEntry();
                    const lockedReason = entry.name
                      ? lockedReasonByName.get(entry.name)
                      : undefined;
                    const locked = Boolean(lockedReason);
                    const rowDisabled = disabled || locked;
                    const currentNameError = entryNameError(
                      entry.name ?? '',
                      index,
                      entriesForRender
                    );
                    const source = sourceEditable ? entry.source : 'literal';

                    const rowBody = (
                      <Flex gap={8} wrap="wrap" align="flex-start">
                        <Form.Item
                          {...field}
                          name={[field.name, 'name']}
                          validateStatus={currentNameError ? 'error' : undefined}
                          help={currentNameError}
                          style={{ flex: 1, marginBottom: 0, minWidth: 0 }}
                        >
                          <Input
                            aria-label={interfaceCopy('名称')}
                            placeholder={interfaceCopy('名称')}
                            disabled={rowDisabled}
                            value={entry.name}
                            onChange={(event) => updateEntryAt(index, { name: event.target.value })}
                          />
                        </Form.Item>

                        {sourceEditable ? (
                          <Form.Item
                            name={[field.name, 'source']}
                            style={{ flex: 1, marginBottom: 0, minWidth: 0 }}
                          >
                            <Select
                              aria-label={interfaceCopy('来源')}
                              options={SOURCE_OPTIONS}
                              disabled={rowDisabled}
                              value={source}
                              onChange={(nextSource: KeyValueSource) =>
                                updateEntryAt(index, { source: nextSource })
                              }
                            />
                          </Form.Item>
                        ) : null}

                        {source === 'literal' ? (
                          <Form.Item
                            name={[field.name, 'value']}
                            style={{ flex: 1, marginBottom: 0, minWidth: 0 }}
                          >
                            <Input
                              aria-label={interfaceCopy('值')}
                              placeholder={interfaceCopy('值')}
                              disabled={rowDisabled}
                              value={entry.value ?? ''}
                              onChange={(event) =>
                                updateEntryAt(index, { value: event.target.value })
                              }
                            />
                          </Form.Item>
                        ) : bindingSelectOptions.length > 0 ? (
                          <Form.Item
                            name={[field.name, 'binding']}
                            style={{ flex: 1, marginBottom: 0, minWidth: 0 }}
                          >
                            <Select
                              aria-label={interfaceCopy('绑定')}
                              placeholder={interfaceCopy('绑定')}
                              options={bindingSelectOptions}
                              disabled={rowDisabled}
                              value={entry.binding}
                              onChange={(nextBinding: string) =>
                                updateEntryAt(index, { binding: nextBinding })
                              }
                            />
                          </Form.Item>
                        ) : (
                          <Form.Item
                            name={[field.name, 'binding']}
                            style={{ flex: 1, marginBottom: 0, minWidth: 0 }}
                          >
                            <Input
                              aria-label={interfaceCopy('绑定')}
                              placeholder={interfaceCopy('绑定')}
                              disabled={rowDisabled}
                              value={entry.binding ?? ''}
                              onChange={(event) =>
                                updateEntryAt(index, { binding: event.target.value })
                              }
                            />
                          </Form.Item>
                        )}

                        <Tooltip title={locked ? lockedReason : interfaceCopy('删除')}>
                          <ConfirmActionButton
                            type="text"
                            disabled={disabled || locked}
                            aria-label={
                              locked
                                ? interfaceCopy('锁定：{{v0}}', { v0: lockedReason })
                                : interfaceCopy('删除条目')
                            }
                            icon={<Trash2 size={14} aria-hidden />}
                            onConfirm={() => removeEntryAt(index)}
                          />
                        </Tooltip>
                      </Flex>
                    );

                    return (
                      <div key={field.key}>
                        {lockedReason ? (
                          <Tooltip title={lockedReason}>
                            <div>{rowBody}</div>
                          </Tooltip>
                        ) : (
                          rowBody
                        )}
                      </div>
                    );
                  })}
                </Flex>

                <Button
                  type="dashed"
                  disabled={disabled}
                  icon={<Plus size={14} aria-hidden />}
                  onClick={addEntry}
                  block
                  style={{ marginTop: 12 }}
                >
                  {interfaceCopy('添加条目')}
                </Button>
              </div>
            )}
          </Form.List>
        </Form>
      ) : (
        <div style={{ marginTop: 12 }}>
          <Input.TextArea
            aria-label={interfaceCopy('键值文本')}
            value={textDraft}
            disabled={disabled}
            autoSize={{ minRows: 8, maxRows: 20 }}
            onChange={(event) => handleTextChange(event.target.value)}
            placeholder="KEY=VALUE"
          />
          {textIssues.length > 0 ? (
            <Alert
              style={{ marginTop: 12 }}
              type="error"
              showIcon
              title={interfaceCopy('文本解析错误')}
              description={
                <ul style={{ margin: 0, paddingInlineStart: '1.25rem' }}>
                  {textIssues.map((issue) => (
                    <li key={`${issue.line}-${issue.message}`}>
                      {interfaceCopy('第 ')}
                      {issue.line}
                      {interfaceCopy(' 行：')}
                      {issue.message}
                    </li>
                  ))}
                </ul>
              }
            />
          ) : null}
        </div>
      )}

      <Modal
        title={interfaceCopy('从 .properties / .env 粘贴')}
        open={pasteOpen}
        overlaySize="standard"
        okText={interfaceCopy('确认')}
        cancelText={interfaceCopy('取消')}
        onCancel={() => setPasteOpen(false)}
        onOk={confirmPaste}
        destroyOnHidden
      >
        <Flex vertical gap={12}>
          <Radio.Group
            value={pasteStrategy}
            onChange={(event) => setPasteStrategy(event.target.value as PasteStrategy)}
            options={[
              { label: interfaceCopy('合并到现有条目'), value: 'merge' },
              { label: interfaceCopy('替换现有条目'), value: 'replace' }
            ]}
          />
          <Input.TextArea
            aria-label={interfaceCopy('粘贴文本')}
            value={pasteText}
            autoSize={{ minRows: 8, maxRows: 16 }}
            onChange={(event) => {
              setPasteText(event.target.value);
              setPasteIssues([]);
            }}
            placeholder="KEY=VALUE"
          />
          {pasteIssues.length > 0 ? (
            <Alert
              type="error"
              showIcon
              title={interfaceCopy('粘贴内容存在解析错误')}
              description={
                <ul style={{ margin: 0, paddingInlineStart: '1.25rem' }}>
                  {pasteIssues.map((issue) => (
                    <li key={`paste-${issue.line}-${issue.message}`}>
                      {interfaceCopy('第 ')}
                      {issue.line}
                      {interfaceCopy(' 行：')}
                      {issue.message}
                    </li>
                  ))}
                </ul>
              }
            />
          ) : null}
        </Flex>
      </Modal>
    </div>
  );
}
