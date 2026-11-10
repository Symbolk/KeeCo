import { describe, expect, it } from 'vitest';
import {
  TASK_PROFILE_BLOCK,
  browserTaskProfileSchema,
  flowMemoryLint,
  parseTaskProfile,
  serializeTaskProfile,
  taskFlowPreconditionKinds,
  taskFlowTakeoverTriggers,
  validateTaskFlowOffline,
  type BrowserTaskProfile
} from '@keeco/browser-use';

/**
 * WP13 step 1 + step 3 — the task-flow profile shape, its fenced-document
 * serialization, the flow-memory lint (禁止秘密/旧坐标成为流程记忆) and the
 * offline validation gate (优化版经离线测试后生效). Pure unit surface: no
 * Skill store, no browser, no model — those boundaries are asserted in
 * task-flows.test.ts at the adapter.
 */

const cleanProfile: BrowserTaskProfile = {
  name: '周报数据抓取',
  description: '登录内部系统导出上周指标',
  parameters: [
    { name: 'weekOffset', description: '0 = 本周', required: true, defaultValue: '0' },
    { name: 'format', description: '导出格式', required: false, defaultValue: 'csv' }
  ],
  preconditions: [{ kind: 'login_required', detail: '需要有效登录态' }],
  verifier: { steps: ['打开导出页', '确认文件出现在下载目录'] },
  takeoverPoints: [{ on: 'login_expired', instruction: '通知属主重新登录后继续' }],
  instructions: '打开报表页，选择时间范围，点击导出。'
};

const profileOf = (overrides: Partial<BrowserTaskProfile>): BrowserTaskProfile =>
  browserTaskProfileSchema.parse({ ...cleanProfile, ...overrides });

describe('browser task profile serialization', () => {
  it('round-trips serialize → parse for a clean profile', () => {
    const text = serializeTaskProfile(cleanProfile);
    expect(text).toContain(`\`\`\`${TASK_PROFILE_BLOCK}`);
    const parsed = parseTaskProfile(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.profile).toEqual(cleanProfile);
  });

  it('parses a profile embedded in ordinary instruction prose', () => {
    const text = `# 使用说明\n\n先阅读以下流程定义：\n\n${serializeTaskProfile(cleanProfile)}\n\n按步骤执行。`;
    const parsed = parseTaskProfile(text);
    expect(parsed.ok).toBe(true);
  });

  it('refuses a document with no profile block (profile_missing)', () => {
    const parsed = parseTaskProfile('# 浏览器任务流程：无块\n\n只有说明文字。\n');
    expect(parsed).toMatchObject({ ok: false, code: 'profile_missing' });
  });

  it('refuses a document with two profile blocks (profile_ambiguous)', () => {
    const parsed = parseTaskProfile(
      serializeTaskProfile(cleanProfile) + serializeTaskProfile(cleanProfile)
    );
    expect(parsed).toMatchObject({ ok: false, code: 'profile_ambiguous' });
  });

  it('refuses a profile block with broken JSON (profile_invalid)', () => {
    const text = `\`\`\`${TASK_PROFILE_BLOCK}\n{ "name": \n\`\`\`\n`;
    const parsed = parseTaskProfile(text);
    expect(parsed).toMatchObject({ ok: false, code: 'profile_invalid' });
  });

  it('refuses a schema-violating profile (profile_invalid, zod issues surfaced)', () => {
    const bad = {
      ...cleanProfile,
      parameters: [
        ...cleanProfile.parameters,
        { name: '9bad', description: 'Fixture variable', required: true }
      ]
    };
    const text = `\`\`\`${TASK_PROFILE_BLOCK}\n${JSON.stringify(bad)}\n\`\`\`\n`;
    const parsed = parseTaskProfile(text);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.code).toBe('profile_invalid');
      expect(parsed.message).toMatch(/parameters/);
    }
  });
});

describe('flow-memory lint (秘密/旧坐标不入流程记忆)', () => {
  it('passes the clean serialized profile', () => {
    expect(flowMemoryLint(serializeTaskProfile(cleanProfile))).toEqual([]);
  });

  const secretCases: ReadonlyArray<[string, string, string]> = [
    ['secret_assignment', 'password: hunter2secret', 'instructions 含密码赋值'],
    ['secret_assignment', '"apiKey": "sk-live-abcdef123456"', 'JSON 键赋值'],
    ['secret_bearer', 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9abc', 'bearer 头'],
    ['secret_cookie', 'Cookie: session=abcdef0123456789', 'cookie 值']
  ];
  for (const [code, payload, label] of secretCases) {
    it(`flags ${code} (${label}) with masked evidence`, () => {
      const findings = flowMemoryLint(
        serializeTaskProfile(profileOf({ instructions: `执行前设置 ${payload}` }))
      );
      const hit = findings.find((finding) => finding.code === code);
      expect(hit, `expected ${code} in ${JSON.stringify(findings)}`).toBeDefined();
      // Masking: never the full secret — at most 4 leading chars + ellipsis.
      expect(hit!.evidence.length).toBeLessThanOrEqual(5);
      expect(hit!.kind).toBe('secret');
    });
  }

  it('does not flag credential DISCUSSION without a value', () => {
    const findings = flowMemoryLint(
      serializeTaskProfile(
        profileOf({ instructions: '如遇 login_expired，提示属主自行输入密码，流程不保存密码。' })
      )
    );
    expect(findings).toEqual([]);
  });

  // [expected RULE code, payload] — observationId/transformRevision ride the
  // same target_reference rule (one detector family for run-scoped keys).
  const coordinateCases: ReadonlyArray<[string, string]> = [
    ['target_reference', '"targetRef": "tgt-1"'],
    ['target_reference', '"observationId": "obs-9"'],
    ['pixel_reference', 'image:x=320,y=240'],
    ['frame_token', 'frame:AbCd1234'],
    ['revision_counter', '"revision": 17']
  ];
  for (const [code, payload] of coordinateCases) {
    it(`flags stale ${code}`, () => {
      const findings = flowMemoryLint(
        serializeTaskProfile(profileOf({ instructions: `点击 ${payload} 处的按钮` }))
      );
      const hit = findings.find((finding) => finding.code === code);
      expect(hit, `expected ${code} in ${JSON.stringify(findings)}`).toBeDefined();
      expect(hit!.kind).toBe('stale_coordinate');
    });
  }
});

describe('offline validation (发布前离线测试)', () => {
  it('passes the clean profile with no findings', () => {
    const report = validateTaskFlowOffline(cleanProfile);
    expect(report).toMatchObject({ passed: true, findings: [] });
  });

  it('errors (not warns) on a secret inside the instructions', () => {
    const report = validateTaskFlowOffline(
      profileOf({ instructions: 'password: hunter2secret 然后继续' })
    );
    expect(report.passed).toBe(false);
    expect(
      report.findings.some((f) => f.severity === 'error' && f.code.startsWith('flow_secret_'))
    ).toBe(true);
  });

  it('errors on duplicate parameter names', () => {
    const report = validateTaskFlowOffline(
      profileOf({
        parameters: [
          { name: 'weekOffset', description: 'Fixture variable', required: true },
          {
            name: 'weekOffset',
            description: 'Fixture variable',
            required: false,
            defaultValue: '1'
          }
        ]
      })
    );
    expect(report.passed).toBe(false);
    expect(report.findings).toContainEqual(
      expect.objectContaining({ severity: 'error', code: 'flow_parameter_duplicate' })
    );
  });

  it('warns without failing on soft findings', () => {
    const report = validateTaskFlowOffline(
      profileOf({
        parameters: [{ name: 'format', description: 'Fixture variable', required: false }],
        preconditions: [],
        takeoverPoints: []
      })
    );
    expect(report.passed).toBe(true);
    const codes = report.findings.map((f) => f.code);
    expect(codes).toContain('flow_parameter_no_default');
    expect(codes).toContain('flow_no_preconditions');
    expect(codes).toContain('flow_no_takeover_point');
    expect(report.findings.every((f) => f.severity === 'warning')).toBe(true);
  });
});

describe('pre-run vocabulary alignment (step 2 ↔ step 1)', () => {
  it('precondition kinds and takeover triggers are exactly the WP13 vocabularies', () => {
    expect([...taskFlowPreconditionKinds]).toEqual([
      'login_required',
      'node_online',
      'budget_headroom',
      'deadline',
      'manual_confirmation'
    ]);
    expect([...taskFlowTakeoverTriggers]).toEqual([
      'login_expired',
      'captcha',
      'payment',
      'confirmation',
      'unexpected_state'
    ]);
  });
});
