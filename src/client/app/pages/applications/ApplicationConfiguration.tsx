import { Form, Input, InputNumber, Select, Switch, ContentState } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

export function configurationFields(schema: Record<string, unknown>) {
  const properties =
    schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)
      ? (schema.properties as Record<string, unknown>)
      : {};
  const entries = Object.entries(properties).map(([key, value]) => ({
    key,
    schema:
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
  }));
  const supported =
    schema.type === 'object' &&
    !schema.$ref &&
    !schema.oneOf &&
    !schema.anyOf &&
    !schema.allOf &&
    entries.every(
      ({ schema: field }) =>
        ['string', 'number', 'integer', 'boolean'].includes(String(field.type)) &&
        !field.$ref &&
        !field.oneOf &&
        !field.anyOf &&
        !field.allOf
    );
  return { entries, supported, required: Array.isArray(schema.required) ? schema.required : [] };
}
export function ApplicationConfiguration({ schema }: { schema: Record<string, unknown> }) {
  const fields = configurationFields(schema);
  if (!fields.supported)
    return (
      <ContentState
        title={copy('此应用需要暂不支持的配置字段')}
        description={copy('请联系发布者提供可在当前宿主使用的版本。')}
      />
    );
  return (
    <>
      {fields.entries.map(({ key, schema: field }) => {
        const label = typeof field.title === 'string' ? field.title : key;
        return (
          <Form.Item
            key={key}
            name={key}
            label={label}
            extra={typeof field.description === 'string' ? field.description : undefined}
            valuePropName={field.type === 'boolean' ? 'checked' : 'value'}
            initialValue={field.default ?? (field.type === 'boolean' ? false : undefined)}
            rules={[{ required: fields.required.includes(key), message: copy('请填写此项') }]}
          >
            {field.type === 'boolean' ? (
              <Switch />
            ) : Array.isArray(field.enum) ? (
              <Select options={field.enum.map((value) => ({ label: String(value), value }))} />
            ) : field.type === 'string' ? (
              <Input
                maxLength={typeof field.maxLength === 'number' ? field.maxLength : undefined}
              />
            ) : (
              <InputNumber
                precision={field.type === 'integer' ? 0 : undefined}
                min={typeof field.minimum === 'number' ? field.minimum : undefined}
                max={typeof field.maximum === 'number' ? field.maximum : undefined}
              />
            )}
          </Form.Item>
        );
      })}
    </>
  );
}
