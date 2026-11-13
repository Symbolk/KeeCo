import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { modelFacingToolSchema } from '@keeco/agent-runtime';

const ajv = new Ajv({ strict: false });
const branch = (operation: string) => ({
  properties: {
    operation: { const: operation },
    arguments: { type: 'object', properties: { [operation]: { type: 'string' } } }
  }
});

describe('sealed model-facing tool schema', () => {
  it('keeps fixed App export arguments identical to their executable contract', () => {
    const schema = {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      additionalProperties: false
    };
    const projected = modelFacingToolSchema(schema, {
      capability: `app.${newEntityId()}`,
      operations: ['klein.inspect'],
      application: { kind: 'invocation' }
    });
    expect(projected).toEqual(schema);
    expect(ajv.compile(projected)({})).toBe(true);
    expect(ajv.compile(projected)({ operation: 'klein.inspect' })).toBe(false);
    const businessArgument = {
      ...schema,
      properties: { operation: { type: 'string', enum: ['business-value'] } }
    };
    expect(
      modelFacingToolSchema(businessArgument, {
        capability: `app.${newEntityId()}`,
        operations: ['export-name'],
        application: { kind: 'invocation' }
      })
    ).toEqual(businessArgument);
  });

  it('preserves operation constraints and original definitions', () => {
    const schema = {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: ['read', 'write'],
          const: 'read',
          pattern: '^read$',
          allOf: [{ maxLength: 4 }],
          description: 'Operation'
        }
      },
      required: ['operation'],
      additionalProperties: false
    };
    const before = structuredClone(schema);
    const projected = modelFacingToolSchema(schema, { operations: ['read', 'write', 'other'] });
    expect(projected).toEqual(schema);
    expect(ajv.compile(projected)({ operation: 'write' })).toBe(false);
    expect(ajv.compile(projected)({ operation: 'read' })).toBe(true);
    expect(schema).toEqual(before);
  });

  it.each(['oneOf', 'anyOf'])(
    'removes only impossible %s branches without altering accepted inputs',
    (keyword) => {
      const schema = {
        type: 'object',
        properties: { operation: { type: 'string', enum: ['read', 'write'] } },
        required: ['operation'],
        [keyword]: [branch('read'), branch('write')]
      };
      const projected = modelFacingToolSchema(schema, { operations: ['read'] });
      expect(projected[keyword]).toEqual([branch('read')]);
      expect(JSON.stringify(projected).length).toBeLessThan(JSON.stringify(schema).length);
      const original = ajv.compile(schema),
        selected = ajv.compile(projected);
      for (const operation of ['read', 'write', 'unknown', null, 1, undefined]) {
        for (const args of [{ read: 'yes' }, { read: 1 }, {}, null]) {
          const value = { ...(operation === undefined ? {} : { operation }), arguments: args };
          expect(selected(value)).toBe(original(value) && operation === 'read');
        }
      }
      expect(schema[keyword]).toHaveLength(2);
    }
  );

  it('retains optional, referenced, unknown and overlapping branches', () => {
    const optional = branch('write');
    const referenced = { $ref: '#/definitions/unknown', ...branch('write') };
    const overlapping = { properties: { operation: { enum: ['read', 'write'] } } };
    const schema = {
      type: 'object',
      properties: { operation: { type: 'string' } },
      anyOf: [optional, referenced, overlapping, { required: ['arguments'] }],
      definitions: { unknown: { type: 'object' } }
    };
    const projected = modelFacingToolSchema(schema, { operations: ['read'] });
    expect(projected['anyOf']).toEqual(schema.anyOf);
    expect(ajv.compile(projected)({})).toBe(true);
    const required = modelFacingToolSchema(
      { ...schema, required: ['operation'] },
      { operations: ['read'] }
    );
    expect(required['anyOf']).toEqual(schema.anyOf.slice(1));
  });

  it('does not collapse overlapping oneOf branches or rewrite nested argument discriminators', () => {
    const overlapping = { properties: { operation: { enum: ['read', 'write'] } } };
    const schema = {
      type: 'object',
      properties: { operation: { type: 'string' } },
      required: ['operation'],
      oneOf: [branch('read'), overlapping, branch('write')]
    };
    const projected = modelFacingToolSchema(schema, { operations: ['read'] });
    expect(projected['oneOf']).toEqual([branch('read'), overlapping]);
    expect(ajv.compile(projected)({ operation: 'read' })).toBe(false);
  });

  it('represents empty intersections and impossible branches as valid unsatisfiable schemas', () => {
    const schema = {
      type: 'object',
      properties: { operation: { type: 'string', enum: ['write'] } },
      required: ['operation'],
      oneOf: [branch('write')]
    };
    const projected = modelFacingToolSchema(schema, { operations: ['read'] });
    const validate = ajv.compile(projected);
    expect(projected['oneOf']).toEqual([false]);
    for (const value of [{}, { operation: 'read' }, { operation: 'write' }])
      expect(validate(value)).toBe(false);
    const forbidden = modelFacingToolSchema(
      { type: 'object', properties: { operation: false } },
      { operations: ['read'] }
    );
    expect(ajv.compile(forbidden)({ operation: 'read' })).toBe(false);
  });

  it('keeps unsealed/non-multiplexed tools unchanged and supports missing declarations', () => {
    const schema = { type: 'object', properties: { query: { type: 'string' } } };
    expect(modelFacingToolSchema(schema, null)).toBe(schema);
    expect(modelFacingToolSchema(schema, { operations: [] })).toBe(schema);
    expect(modelFacingToolSchema(undefined, { operations: ['read', 'read'] })).toEqual({
      type: 'object',
      properties: {}
    });
  });
});
