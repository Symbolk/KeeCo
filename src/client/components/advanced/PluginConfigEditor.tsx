import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Input, InputNumber, Select, Switch } from '@keeco/components/basic';
import { Validator, type Schema } from '@cfworker/json-schema';
import './PluginConfigEditor.css';

type Field = {
  type?: string;
  title?: string;
  description?: string;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  enum?: (string | number | boolean)[];
  writeOnly?: boolean;
};

/** Public plugin schema describes the form; the real Cordis Config still
 * validates the composition on the server. No package-name-specific fields. */
export function PluginConfigEditor({
  name,
  schema,
  initialValue,
  onChange,
  onValidityChange
}: {
  name: string;
  schema?: Readonly<Record<string, unknown>>;
  initialValue: unknown;
  onChange: (value: Record<string, unknown>) => void;
  onValidityChange: (valid: boolean) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const id = useId();
  const [value, setValue] = useState<unknown>(initialValue ?? {});
  const [source, setSource] = useState(() => JSON.stringify(initialValue ?? {}, null, 2));
  const [parseError, setParseError] = useState(false);
  const validation = useMemo(() => {
    if (!schema) return {};
    try {
      const declaration = structuredClone(schema) as Schema;
      const draft =
        typeof schema.$schema === 'string' && schema.$schema.includes('draft-07') ? '7' : '2020-12';
      return { validator: new Validator(declaration, draft, false) };
    } catch {
      return { unavailable: true };
    }
  }, [schema]);
  const fields = Object.entries((schema?.properties ?? {}) as Record<string, Field>);
  const simple =
    fields.length > 0 &&
    fields.every(
      ([, field]) =>
        field &&
        typeof field === 'object' &&
        ['string', 'number', 'integer', 'boolean'].includes(field.type ?? '') &&
        !('$ref' in field) &&
        !('oneOf' in field) &&
        !('anyOf' in field)
    );
  const object = value !== null && typeof value === 'object' && !Array.isArray(value);
  const result = useMemo(() => {
    try {
      return validation.validator?.validate(value);
    } catch {
      return undefined;
    }
  }, [validation, value]);
  const unavailable = validation.unavailable || (validation.validator && !result);
  const valid = !parseError && object && !unavailable && (result?.valid ?? true);
  const error =
    parseError || !object
      ? '请输入有效的 JSON 对象。'
      : !unavailable && !valid
        ? `配置不符合插件声明：${result?.errors.map((item) => `${item.instanceLocation || '/'} ${item.error}`).join('；')}`
        : undefined;
  const notify = useRef(onValidityChange);
  notify.current = onValidityChange;
  useEffect(() => {
    notify.current(Boolean(valid));
  }, [valid]);
  const update = (next: Record<string, unknown>) => {
    setValue(next);
    setSource(JSON.stringify(next, null, 2));
    setParseError(false);
    onChange(next);
  };
  const textEditor = (
    <label>
      {interfaceCopy('配置（JSON）')}
      <Input.TextArea
        aria-label={interfaceCopy('{{v0}} 会话配置', { v0: name })}
        autoSize={{ minRows: 3, maxRows: 16 }}
        value={source}
        spellCheck={false}
        onChange={(event) => {
          setSource(event.target.value);
          try {
            const next: unknown = JSON.parse(event.target.value);
            setValue(next);
            setParseError(false);
            if (next && typeof next === 'object' && !Array.isArray(next))
              onChange(next as Record<string, unknown>);
          } catch {
            setParseError(true);
          }
        }}
      />
    </label>
  );
  return (
    <div className="keeco-plugin-config-editor">
      {typeof schema?.description === 'string' ? <p>{schema.description}</p> : null}
      {simple ? (
        fields.map(([key, field]) => {
          const current = object ? (value as Record<string, unknown>)[key] : undefined;
          const fieldId = `${id}-${key}`;
          const required = Array.isArray(schema?.required) && schema.required.includes(key);
          const set = (next: unknown) => {
            const record = object ? { ...(value as Record<string, unknown>) } : {};
            if (next === undefined || next === null) delete record[key];
            else record[key] = next;
            update(record);
          };
          const placeholder =
            field.default === undefined ? undefined : `默认值：${String(field.default)}`;
          return (
            <div key={key} className="keeco-plugin-config-editor__field" data-kind={field.type}>
              <label htmlFor={fieldId}>
                {field.title ?? key}
                {required ? interfaceCopy('（必填）') : ''}
              </label>
              {field.writeOnly ? (
                <p>{interfaceCopy('此字段应通过插件凭据配置管理，不能写入会话组合。')}</p>
              ) : field.enum ? (
                <Select
                  id={fieldId}
                  aria-required={required}
                  aria-describedby={field.description ? `${fieldId}-description` : undefined}
                  aria-label={field.title ?? key}
                  allowClear
                  placeholder={placeholder}
                  value={current === undefined ? undefined : JSON.stringify(current)}
                  options={field.enum.map((option) => ({
                    value: JSON.stringify(option),
                    label: String(option)
                  }))}
                  onChange={(option) => set(option === undefined ? undefined : JSON.parse(option))}
                />
              ) : field.type === 'boolean' ? (
                <Switch
                  id={fieldId}
                  aria-required={required}
                  aria-describedby={field.description ? `${fieldId}-description` : undefined}
                  aria-label={field.title ?? key}
                  checked={Boolean(current ?? field.default ?? false)}
                  onChange={set}
                />
              ) : field.type === 'number' || field.type === 'integer' ? (
                <InputNumber
                  id={fieldId}
                  aria-required={required}
                  aria-describedby={field.description ? `${fieldId}-description` : undefined}
                  aria-label={field.title ?? key}
                  value={typeof current === 'number' ? current : null}
                  placeholder={placeholder}
                  min={field.minimum}
                  max={field.maximum}
                  onChange={set}
                />
              ) : (
                <Input
                  id={fieldId}
                  aria-required={required}
                  aria-describedby={field.description ? `${fieldId}-description` : undefined}
                  aria-label={field.title ?? key}
                  value={typeof current === 'string' ? current : ''}
                  placeholder={placeholder}
                  onChange={(event) => set(event.target.value)}
                />
              )}
              {field.description ? <p id={`${fieldId}-description`}>{field.description}</p> : null}
              {field.default !== undefined ||
              field.minimum !== undefined ||
              field.maximum !== undefined ? (
                <small>
                  {[
                    field.default !== undefined
                      ? interfaceCopy('默认 {{v0}}', {
                          v0:
                            typeof field.default === 'boolean'
                              ? interfaceCopy(field.default ? '开启' : '关闭')
                              : String(field.default)
                        })
                      : '',
                    field.minimum !== undefined
                      ? interfaceCopy('最小 {{v0}}', { v0: field.minimum })
                      : '',
                    field.maximum !== undefined
                      ? interfaceCopy('最大 {{v0}}', { v0: field.maximum })
                      : ''
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              ) : null}
            </div>
          );
        })
      ) : (
        <p>{interfaceCopy('请按字段说明填写 JSON。')}</p>
      )}
      {unavailable ? (
        <StatusNotice as="p" tone="warning" role="alert">
          {interfaceCopy('插件配置声明暂时无法解析，请检查插件版本与说明。')}
        </StatusNotice>
      ) : null}
      {simple ? (
        <Disclosure>
          <Disclosure.Summary>{interfaceCopy('高级配置（JSON）')}</Disclosure.Summary>
          {textEditor}
        </Disclosure>
      ) : (
        textEditor
      )}
      {error ? (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      ) : null}
    </div>
  );
}
