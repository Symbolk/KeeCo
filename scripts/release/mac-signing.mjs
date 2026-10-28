// Release prerequisites and post-sign verification; never prints credential values.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function notarizationCredentials(env) {
  const groups = [
    ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD'],
    ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'],
    ['APPLE_KEYCHAIN_PROFILE', 'APPLE_KEYCHAIN']
  ];
  const selected = groups.filter((group) => group.some((key) => env[key]?.trim()));
  if (selected.length !== 1)
    throw new Error(
      'Configure exactly one notarization credential method; prefer APPLE_KEYCHAIN_PROFILE.'
    );
  const group = selected[0];
  const required =
    group[0] === 'APPLE_ID'
      ? [...group, 'APPLE_TEAM_ID']
      : group[0] === 'APPLE_KEYCHAIN_PROFILE'
        ? [group[0]]
        : group;
  const missing = required.filter((key) => !env[key]?.trim());
  if (missing.length) throw new Error(`Missing notarization settings: ${missing.join(', ')}`);
  if (group[0] === 'APPLE_API_KEY' && !existsSync(env.APPLE_API_KEY))
    throw new Error('APPLE_API_KEY must point to a private key file outside the repository.');
  return group[0] === 'APPLE_KEYCHAIN_PROFILE'
    ? 'keychain'
    : group[0] === 'APPLE_ID'
      ? 'apple-id'
      : 'api-key';
}

function execute(command, args) {
  return spawnSync(command, args, { encoding: 'utf8', timeout: 60_000, shell: false });
}

export function checkMacSigning({
  env = process.env,
  platform = process.platform,
  run = execute
} = {}) {
  const failures = [];
  if (platform !== 'darwin') return ['Mac signing and notarization require a macOS build host.'];
  if (run('xcodebuild', ['-checkFirstLaunchStatus']).status !== 0)
    failures.push('Open Xcode and complete its license agreement and first-launch setup.');
  if (run('xcrun', ['--find', 'notarytool']).status !== 0)
    failures.push('Xcode notarytool is unavailable.');
  if (env.CSC_IDENTITY_AUTO_DISCOVERY === 'false')
    failures.push('Remove CSC_IDENTITY_AUTO_DISCOVERY=false for a signed release.');
  if (env.CSC_NAME === '-') failures.push('Ad-hoc signing is not a Developer ID release identity.');
  // Imported CI certificates are validated by electron-builder and the afterSign hook.
  if (!env.CSC_LINK) {
    const identities = run('security', ['find-identity', '-v', '-p', 'codesigning']);
    if (
      identities.status !== 0 ||
      !/"Developer ID Application:[^"\n]+"/.test(identities.stdout ?? '')
    )
      failures.push(
        'No valid Developer ID Application certificate/private-key pair in the keychain.'
      );
  }
  try {
    notarizationCredentials(env);
  } catch (error) {
    failures.push(error.message);
  }
  return failures;
}

export function assertMacSigning(options) {
  const failures = checkMacSigning(options);
  if (failures.length)
    throw new Error(`Mac signed release is blocked:\n- ${failures.join('\n- ')}`);
}

export function verifyMacRelease(appPath, run = execute) {
  if (run('codesign', ['--verify', '--deep', '--strict', appPath]).status !== 0)
    throw new Error('Packaged app failed strict code signature verification.');
  const details = run('codesign', ['-dv', '--verbose=4', appPath]);
  if (
    details.status !== 0 ||
    !/^Authority=Developer ID Application:/m.test(details.stderr ?? '') ||
    !/flags=.*\bruntime\b/.test(details.stderr ?? '')
  )
    throw new Error(
      'Packaged app must have Developer ID Application signing and hardened runtime.'
    );
  if (run('xcrun', ['stapler', 'validate', appPath]).status !== 0)
    throw new Error('Packaged app has no valid stapled notarization ticket.');
  const assessment = run('spctl', ['--assess', '--type', 'execute', '--verbose=2', appPath]);
  if (
    assessment.status !== 0 ||
    !/^source=Notarized Developer ID\s*$/m.test(assessment.stderr ?? '')
  )
    throw new Error('Gatekeeper did not accept the app as Notarized Developer ID.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const failures = checkMacSigning();
  if (failures.length) {
    console.error(`Mac signing not ready:\n- ${failures.join('\n- ')}`);
    process.exitCode = 1;
  } else {
    console.log(
      'Local prerequisites present. Apple credentials and notarization are verified during the signed build.'
    );
  }
}
