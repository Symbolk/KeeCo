import { INSTRUCTION_RULE_IDS, SCAN_LIMITS, ScanFailure } from './external-scan-policy.js';
import type { ExternalScanResult, ScanFile, ScanFinding } from './external-scan-policy.js';
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const incomplete = (reason: string): never => {
  throw new ScanFailure('failed', reason);
};
const parseReport = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return incomplete('engine-report-json');
  }
};
function finding(result: ExternalScanResult, finding: ScanFinding): void {
  if (result.findings.length >= SCAN_LIMITS.findings) incomplete('findings-overflow');
  result.findings.push(finding);
}
export function normalizeInstructions(
  output: { code: number; stdout: string; stderr: string },
  mapped: Map<string, ScanFile>,
  result: ExternalScanResult
): void {
  if (output.code !== 0 || output.stderr.trim()) incomplete('instruction-engine-error');
  const data = parseReport(output.stdout);
  if (
    !object(data) ||
    data.version !== '1.183.0' ||
    !Array.isArray(data.results) ||
    !Array.isArray(data.errors) ||
    data.errors.length ||
    !Array.isArray(data.skipped_rules) ||
    data.skipped_rules.length ||
    !object(data.paths) ||
    !Array.isArray(data.paths.scanned)
  )
    incomplete('instruction-incomplete');
  const value = data as Record<string, unknown> & {
    results: unknown[];
    paths: { scanned: unknown[] };
    rules_by_engine: unknown;
  };
  const paths = value.paths as Record<string, unknown>;
  if (paths.skipped !== undefined && (!Array.isArray(paths.skipped) || paths.skipped.length))
    incomplete('instruction-coverage');
  if (
    object(value.time) &&
    Array.isArray(value.time.fixpoint_timeouts) &&
    value.time.fixpoint_timeouts.length
  )
    incomplete('instruction-timeout');
  if (
    value.paths.scanned.length !== mapped.size ||
    new Set(value.paths.scanned).size !== mapped.size ||
    value.paths.scanned.some((path) => typeof path !== 'string' || !mapped.has(path))
  )
    incomplete('instruction-coverage');
  if (
    !Array.isArray(value.rules_by_engine) ||
    value.rules_by_engine.length !== INSTRUCTION_RULE_IDS.length ||
    INSTRUCTION_RULE_IDS.some(
      (id) =>
        !(value.rules_by_engine as unknown[]).some(
          (rule) => Array.isArray(rule) && rule.length === 2 && rule[0] === id && rule[1] === 'OSS'
        )
    )
  )
    incomplete('instruction-rule-coverage');
  for (const item of value.results) {
    if (
      !object(item) ||
      typeof item.path !== 'string' ||
      !mapped.has(item.path) ||
      typeof item.check_id !== 'string' ||
      !INSTRUCTION_RULE_IDS.includes(item.check_id) ||
      !object(item.extra) ||
      typeof item.extra.is_ignored !== 'boolean' ||
      item.extra.severity !== 'ERROR'
    )
      incomplete('instruction-report-schema');
    const match = item as { path: string; check_id: string };
    finding(result, {
      check: 'instructions',
      path: mapped.get(match.path)!.path,
      rule: match.check_id,
      severity: 'blocking'
    });
  }
  result.checks.instructions = {
    status: 'complete',
    files: [...mapped.values()].map((file) => file.path)
  };
}
export function normalizeSecrets(
  output: { code: number; stdout: string; stderr: string },
  file: ScanFile,
  result: ExternalScanResult
): void {
  const lines = output.stderr.trim().split('\n');
  let scanned: number | undefined;
  let reportedFindings: number | undefined;
  for (const line of lines) {
    const count = /^\S+ INF scanned ~[^\r\n]+\((\d+) bytes\) in [0-9.]+(?:ns|µs|μs|ms|s)$/.exec(
      line
    );
    const leaks = /^\S+ WRN leaks found: (\d+)$/.exec(line);
    if (count && scanned === undefined) scanned = Number(count[1]);
    else if (/^\S+ INF no leaks found$/.test(line) && reportedFindings === undefined)
      reportedFindings = 0;
    else if (leaks && reportedFindings === undefined) reportedFindings = Number(leaks[1]);
    else incomplete('secret-engine-diagnostic');
  }
  if (scanned !== file.content.byteLength || reportedFindings === undefined)
    incomplete('secret-coverage');
  const findings = parseReport(output.stdout);
  if (
    !Array.isArray(findings) ||
    findings.length !== reportedFindings ||
    ![0, 1].includes(output.code) ||
    (findings.length === 0 ? output.code !== 0 : output.code !== 1)
  )
    incomplete('secret-report-schema');
  for (const item of findings as unknown[]) {
    if (
      !object(item) ||
      typeof item.RuleID !== 'string' ||
      !/^[a-z0-9-]{1,100}$/.test(item.RuleID) ||
      item.Secret !== 'REDACTED' ||
      typeof item.Match !== 'string' ||
      !item.Match.includes('REDACTED')
    )
      incomplete('secret-report-schema');
    finding(result, {
      check: 'secrets',
      path: file.path,
      rule: (item as { RuleID: string }).RuleID,
      severity: 'blocking'
    });
  }
  result.checks.secrets.files.push(file.path);
}
