import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fields = [
  'caseId',
  'packageName',
  'serial',
  'dedicatedDevice',
  'isolationMode',
  'dataDirectory',
  'attachmentDirectory'
];

/** A serial alone is not isolation. The test-only host must attest the same private directories. */
export function validateIsolation(request, device, packageDump) {
  const privateTestPackage =
    request?.isolationMode === 'private-test-package' &&
    request.packageName === 'ac.cn.tlaic.keeco.acceptance.shizuku' &&
    request.dataDirectory === 'files/trusted' &&
    request.attachmentDirectory === 'files/trusted/keeco-identity.sqlite.attachments';
  const caseDirectories =
    request?.isolationMode === undefined &&
    request?.dataDirectory === `files/acceptance/${request?.caseId}/data` &&
    request?.attachmentDirectory === `files/acceptance/${request?.caseId}/attachments`;
  if (
    !request ||
    !/^[a-z0-9-]{1,64}$/.test(request.caseId) ||
    !/^[A-Za-z0-9._:-]{1,128}$/.test(request.serial) ||
    !/^ac\.cn\.tlaic\.keeco\.acceptance(?:\.[a-z0-9_]+)*$/.test(request.packageName) ||
    request.dedicatedDevice !== true ||
    (!privateTestPackage && !caseDirectories)
  )
    throw new Error('isolated_device_manifest_required');
  if (!device || fields.some((key) => request[key] !== device[key]))
    throw new Error('device_isolation_marker_mismatch');
  if (!/\bDEBUGGABLE\b/.test(packageDump) || !/\bTEST_ONLY\b/.test(packageDump))
    throw new Error('debuggable_test_only_apk_required');
}

/** Collection is intentionally not acceptance. Stage 6 supplies real sampling and comparisons. */
export function performanceGate(budgets, samples) {
  return {
    status: 'unmeasured',
    reason:
      !budgets.targets?.length || !samples.length
        ? 'dedicated_device_baseline_and_frozen_budgets_required'
        : 'four_group_sampling_and_review_required'
  };
}

export function collectBaseline(manifestPath, outputPath) {
  const budgetsBytes = readFileSync(
    new URL('./android-device-execution-budgets.json', import.meta.url)
  );
  const report = {
    schemaVersion: 1,
    collectedAt: new Date().toISOString(),
    status: 'blocked',
    budgetsDigest: digest(budgetsBytes),
    performance: performanceGate(JSON.parse(budgetsBytes), []),
    samples: [],
    raw: {},
    unavailable: [
      'Shizuku execution UID',
      'binding identity',
      'installed APK digest',
      'JVM allocation trace',
      'four-group performance samples'
    ]
  };
  try {
    if (!manifestPath) throw new Error('isolated_device_manifest_required');
    const manifest = JSON.parse(readFileSync(resolve(manifestPath), 'utf8'));
    // Validate shell-bound tokens before invoking adb (adb shell joins arguments remotely).
    validateIsolation(manifest, manifest, 'DEBUGGABLE TEST_ONLY');
    const adb = (...args) =>
      execFileSync(process.env.KEECO_ACCEPTANCE_ADB || 'adb', ['-s', manifest.serial, ...args], {
        encoding: 'utf8',
        timeout: 10_000,
        maxBuffer: 512 * 1024
      });
    const packageDump = adb('shell', 'dumpsys', 'package', manifest.packageName);
    const marker = JSON.parse(
      adb(
        'shell',
        'run-as',
        manifest.packageName,
        'cat',
        'files/keeco-device-execution-isolation.json'
      )
    );
    validateIsolation(manifest, marker, packageDump);
    report.isolation = { ...manifest, serial: digest(manifest.serial) };
    report.localBundleDigest = digest(
      readFileSync(resolve(root, 'apps/mobile/dist-trusted/trusted-identity.js'))
    );
    for (const [name, command] of Object.entries({
      android: ['getprop', 'ro.build.version.release'],
      api: ['getprop', 'ro.build.version.sdk'],
      rom: ['getprop', 'ro.build.fingerprint'],
      display: ['wm', 'size'],
      battery: ['dumpsys', 'battery'],
      thermal: ['dumpsys', 'thermalservice'],
      memory: ['dumpsys', 'meminfo', manifest.packageName],
      shizukuPackage: ['dumpsys', 'package', 'moe.shizuku.privileged.api']
    })) {
      try {
        report.raw[name] = adb('shell', ...command);
      } catch {
        report.unavailable.push(name);
      }
    }
    report.status = 'environment_collected';
  } catch (error) {
    report.reason =
      error?.code === 'ENOENT'
        ? 'required_tool_or_file_missing'
        : error instanceof Error
          ? error.message.split('\n')[0].slice(0, 200)
          : 'collection_failed';
  }
  const destination = resolve(
    outputPath ?? resolve(root, '.local/android-device-execution/step1/baseline.json')
  );
  const privateRoot = resolve(root, '.local/android-device-execution') + '/';
  if (!destination.startsWith(privateRoot)) throw new Error('private_evidence_path_required');
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  writeFileSync(resolve(dirname(destination), 'budgets.json'), budgetsBytes, { mode: 0o600 });
  return { report, destination };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = collectBaseline(process.argv[2], process.argv[3]);
  console.log(
    JSON.stringify({
      status: result.report.status,
      performance: result.report.performance,
      evidence: result.destination
    })
  );
  // Never exit zero until actual measurements have passed frozen budgets.
  process.exitCode = 2;
}
