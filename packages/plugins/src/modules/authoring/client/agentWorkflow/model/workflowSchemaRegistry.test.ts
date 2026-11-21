import { describe, expect, it } from 'vitest';
import { createGuidedWorkflowSpec } from './agentDraftFactory';
import {
  deleteWorkflowSchema,
  upsertWorkflowSchema,
  workflowSchemaUsage
} from './workflowSchemaRegistry';

const objectSchema = {
  type: 'object' as const,
  enum: [],
  properties: [
    {
      name: 'order_id',
      schema: {
        type: 'string' as const,
        enum: [],
        properties: [],
        required: []
      }
    }
  ],
  required: ['order_id']
};

describe('workflow schema registry', () => {
  it('creates an unused structured schema without changing runtime references', () => {
    const spec = createGuidedWorkflowSpec({
      key: 'schema-create',
      name: 'schema create',
      goal: 'schema create',
      sandbox: false
    });

    const next = upsertWorkflowSchema(spec, {
      name: 'OrderPayload',
      schema: objectSchema
    });

    expect(next.graph.schemas.find(({ name }) => name === 'OrderPayload')).toEqual({
      name: 'OrderPayload',
      schema: objectSchema
    });
    expect(next.interface).toEqual(spec.interface);
  });

  it('renames a schema and updates every canonical reference atomically', () => {
    const spec = createGuidedWorkflowSpec({
      key: 'schema-rename',
      name: 'schema rename',
      goal: 'schema rename',
      sandbox: false
    });
    spec.stateContract.slots.push({
      id: 'request-state',
      schemaRef: '#/schemas/Request',
      persistence: 'session'
    });

    const request = spec.graph.schemas.find(({ name }) => name === 'Request')!;
    const next = upsertWorkflowSchema(
      spec,
      {
        name: 'InputPayload',
        schema: request.schema
      },
      'Request'
    );

    expect(next.graph.schemas.some(({ name }) => name === 'Request')).toBe(false);
    expect(next.interface.inputSchemaRef).toBe('#/schemas/InputPayload');
    expect(next.triggerContract.triggers[0]?.inputSchemaRef).toBe('#/schemas/InputPayload');
    expect(next.stateContract.slots.find(({ id }) => id === 'request-state')?.schemaRef).toBe(
      '#/schemas/InputPayload'
    );
    expect(
      next.graph.nodes
        .flatMap((node) => [...node.inputs, ...node.outputs])
        .some(({ schemaRef }) => schemaRef === '#/schemas/Request')
    ).toBe(false);
  });

  it('reports references and refuses to delete a schema that is still in use', () => {
    const base = createGuidedWorkflowSpec({
      key: 'schema-delete-protected',
      name: 'schema delete protected',
      goal: 'schema delete protected',
      sandbox: false
    });
    const spec = upsertWorkflowSchema(base, {
      name: 'OrderPayload',
      schema: objectSchema
    });
    spec.stateContract.slots.push({
      id: 'order-state',
      schemaRef: '#/schemas/OrderPayload',
      persistence: 'session'
    });

    expect(workflowSchemaUsage(spec, 'OrderPayload')).toContain('状态 order-state');
    expect(() => deleteWorkflowSchema(spec, 'OrderPayload')).toThrow('仍被 1 处配置引用');
  });

  it('deletes an unreferenced schema and validates portable unique names', () => {
    const spec = createGuidedWorkflowSpec({
      key: 'schema-delete-unused',
      name: 'schema delete unused',
      goal: 'schema delete unused',
      sandbox: false
    });
    const withOrder = upsertWorkflowSchema(spec, {
      name: 'OrderPayload',
      schema: objectSchema
    });

    expect(deleteWorkflowSchema(withOrder, 'OrderPayload').graph.schemas).toEqual(
      spec.graph.schemas
    );
    expect(() =>
      upsertWorkflowSchema(spec, {
        name: 'invalid name',
        schema: objectSchema
      })
    ).toThrow('数据结构名称');
    expect(() =>
      upsertWorkflowSchema(spec, {
        name: 'Request',
        schema: objectSchema
      })
    ).toThrow('已经存在');
  });

  it('keeps platform runtime contracts immutable even when they are not referenced', () => {
    const spec = createGuidedWorkflowSpec({
      key: 'schema-runtime-contract',
      name: 'schema runtime contract',
      goal: 'schema runtime contract',
      sandbox: false
    });
    const modelToolCalls = spec.graph.schemas.find(({ name }) => name === 'ModelToolCalls')!;

    expect(workflowSchemaUsage(spec, 'ModelToolCalls')).toEqual([]);
    expect(() => deleteWorkflowSchema(spec, 'ModelToolCalls')).toThrow('平台运行契约');
    expect(() =>
      upsertWorkflowSchema(
        spec,
        {
          name: 'RenamedToolCalls',
          schema: modelToolCalls.schema
        },
        'ModelToolCalls'
      )
    ).toThrow('不能修改名称或字段');
    expect(() =>
      upsertWorkflowSchema(spec, {
        name: 'MemoryRecallRequest',
        schema: objectSchema
      })
    ).toThrow('平台保留');
  });
});
