import { z } from 'zod';
import { flowMemoryLint } from './task-profile.js';

const key = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const text = z.string().trim().min(1).max(200);
export const businessTargetSchema = z.strictObject({ role: text, name: text });
const value = z.discriminatedUnion('source', [
  z.strictObject({ source: z.literal('parameter'), name: key }),
  z.strictObject({ source: z.literal('literal'), text: z.string().max(200) })
]);
const assertion = z.strictObject({
  target: businessTargetSchema,
  /** Presence is always checked. A value check requires an untruncated exact value. */
  value: value.optional()
});
const stepBase = {
  key,
  title: text,
  before: z.array(assertion).max(8).default([]),
  after: z.array(assertion).min(1).max(8)
};
export const businessStepSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...stepBase, kind: z.literal('click'), target: businessTargetSchema }),
  z.strictObject({ ...stepBase, kind: z.literal('fill'), target: businessTargetSchema, value }),
  z.strictObject({ ...stepBase, kind: z.literal('select'), target: businessTargetSchema, value }),
  z.strictObject({
    ...stepBase,
    kind: z.literal('read'),
    target: businessTargetSchema,
    output: key
  }),
  z.strictObject({ ...stepBase, kind: z.literal('check') })
]);
export const businessContractSchema = z.strictObject({
  schema: z.literal('keeco.business-web/v1'),
  name: text,
  goal: z.string().trim().min(1).max(2000),
  entryUrl: z.string().url().max(2048),
  parameters: z.array(z.strictObject({ name: key, description: text })).max(32),
  steps: z.array(businessStepSchema).min(1).max(64)
});
export type BusinessContract = z.infer<typeof businessContractSchema>;
export type BusinessStep = z.infer<typeof businessStepSchema>;
export type BusinessTarget = z.infer<typeof businessTargetSchema>;
export type BusinessValue = z.infer<typeof value>;
export type BusinessAssertion = z.infer<typeof assertion>;

/** This parser proves structure only. It neither grants access nor certifies a website. */
export function parseBusinessContract(raw: unknown): BusinessContract {
  const contract = businessContractSchema.parse(raw);
  const url = new URL(contract.entryUrl);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    (url.hash && !/^#\/[a-zA-Z0-9/_-]*$/.test(url.hash))
  )
    throw new Error('business_entry_requires_http_url_without_credentials_or_dynamic_query');
  const names = contract.parameters.map((parameter) => parameter.name);
  if (new Set(names).size !== names.length) throw new Error('business_duplicate_parameter');
  if (new Set(contract.steps.map((step) => step.key)).size !== contract.steps.length)
    throw new Error('business_duplicate_step');
  const outputs = contract.steps.flatMap((step) => (step.kind === 'read' ? [step.output] : []));
  if (new Set(outputs).size !== outputs.length) throw new Error('business_duplicate_output');
  if (names.some((name) => /password|passwd|secret|token|cookie|api_?key|otp/i.test(name)))
    throw new Error('business_credentials_require_human_takeover');
  for (const step of contract.steps) {
    const values = [
      ...('value' in step ? [step.value] : []),
      ...step.before.flatMap((item) => (item.value ? [item.value] : [])),
      ...step.after.flatMap((item) => (item.value ? [item.value] : []))
    ];
    for (const reference of values) {
      if (reference.source === 'parameter' && !names.includes(reference.name))
        throw new Error('business_unknown_parameter');
    }
  }
  if (flowMemoryLint(JSON.stringify(contract)).length)
    throw new Error('business_contract_contains_secret_or_session_reference');
  return contract;
}

export function businessInputs(
  contract: BusinessContract,
  raw: Record<string, string>
): Record<string, string> {
  const names = new Set(contract.parameters.map((parameter) => parameter.name));
  if (Object.keys(raw).some((name) => !names.has(name)))
    throw new Error('business_unexpected_input');
  const result: Record<string, string> = Object.create(null);
  for (const name of names) {
    if (!Object.hasOwn(raw, name) || typeof raw[name] !== 'string' || raw[name]!.length > 200)
      throw new Error('business_required_input_missing_or_too_long');
    result[name] = raw[name]!;
  }
  return result;
}

export function resolveBusinessValue(
  reference: BusinessValue,
  inputs: Record<string, string>
): string {
  return reference.source === 'literal' ? reference.text : inputs[reference.name]!;
}

export function serializeBusinessSkill(raw: unknown): string {
  const contract = parseBusinessContract(raw);
  return [
    `# ${contract.name}`,
    contract.goal,
    '在当前会话收集下面契约缺少的参数。登录、验证码和秘密由用户在浏览器接管时输入，不写入技能或工具参数。',
    '调用 browser.open 打开入口，在现有浏览器工作区展示真实页面。按顺序调用 business_web_step，每次只执行一个步骤；仅 status=verified 时继续下一步。',
    'blocked 表示未执行；unverified/unknown 表示不可重复提交，先读取当前页面核对实际结果。用户要求单步时每步后等待下一条指令。接管后重新观察，不复用旧引用。',
    '任何契约修改都重新核验受影响的步骤。结构校验、Creator 测试和真实业务执行是不同证据，不将其中之一写成另外两项通过。最后返回实际读到的结果。',
    '```business-web-contract',
    JSON.stringify(contract, null, 2),
    '```'
  ].join('\n\n');
}
