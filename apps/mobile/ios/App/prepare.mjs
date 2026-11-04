#!/usr/bin/env node
/**
 * iOS-owned one-command prepare (phase 4B1), run from the REPO ROOT:
 *
 *   node apps/mobile/ios/App/prepare.mjs
 *
 * Builds the LATEST workspace inputs and packages them into the git-ignored
 * `App/Generated` tree the Xcode App target references as resources:
 *
 *   1. tsc -b packages/contracts                 (the LATEST compiled
 *      @keeco/contracts exports — the shared UI build resolves the
 *      mobile-native-bridge types through them, so a fresh checkout whose
 *      contracts build outputs are stale/absent fails the UI build; run
 *      FIRST, via the installed TypeScript, without mutating any shared
 *      build script)
 *   2. npm run build:ui -w @keeco/mobile          (the SHARED web UI build)
 *   3. node App/TrustedCarrier/build-carrier.mjs  (the trusted-ABI carrier;
 *      same step as phase 4A, run here so ONE command yields a complete,
 *      mutually consistent Generated tree)
 *   4. apps/mobile/dist-ui/** → App/Generated/public/**   (verbatim copy,
 *      hierarchy preserved — the immutable bundled public root)
 *   5. apps/mobile/capacitor.config.json → App/Generated/capacitor.config.json
 *      (GENERATED native config — the VALIDATED shared field values plus an
 *      explicit `packageClassList: []`: the native bridge's RegistrationList
 *      requires that key, and an empty list means no ADDITIONAL
 *      auto-registered native plugins — upstream always registers its
 *      builtin plugins in CapacitorBridge.registerPlugins(). The only
 *      WEB-ADMITTED plugin route is KeeCoHost, registered manually by the
 *      controller and gated by the message guard. A packageClassList in the
 *      shared source is rejected rather than auto-enabling unknown native
 *      plugins; the shared source file is never mutated)
 *
 * Determinism and safety:
 * - Fails CLEARLY when required inputs are missing (dist-ui or its
 *   index.html absent, shared config absent/unparseable).
 * - Refuses symlinks anywhere under dist-ui (a planted link would otherwise
 *   be copied into the code-signed bundle), and checks the ROOTS directly
 *   (phase 4B2) before either build runs: the owned App/Generated root must
 *   be a real directory (created if absent) and the dist-ui root must never
 *   be a symlink — an lstat of a child resolves nothing about its parent.
 * - Removes stale output ONLY inside this script's own Generated subtree
 *   (App/Generated/public and App/Generated/capacitor.config.json); the
 *   carrier artifact from step 2 and everything outside Generated is never
 *   touched. No user paths, no Capacitor sync, no Xcode project edits.
 *
 * The Xcode App target references Generated/public (folder reference,
 * hierarchy preserved → the app bundle's `public/`) and
 * Generated/capacitor.config.json (bundle ROOT resource), so building
 * WITHOUT this prepare step fails loudly — never a silently absent UI.
 */
import { spawnSync } from 'node:child_process';
import { lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url)); // .../ios/App
const mobileRoot = dirname(dirname(scriptDir)); // .../mobile
// Phase 4C1R1: mobileRoot is .../apps/mobile, so its PARENT (.../apps) is not
// the workspace root — go one level higher. The earlier dirname(mobileRoot)
// computed .../apps, which made the contracts/tsc prerequisite look for
// apps/node_modules/.bin/tsc and apps/packages/contracts and always fail.
const repoRoot = dirname(dirname(mobileRoot)); // the workspace root
const distUiDir = join(mobileRoot, 'dist-ui');
const sharedConfigFile = join(mobileRoot, 'capacitor.config.json');
const carrierScript = join(scriptDir, 'TrustedCarrier', 'build-carrier.mjs');
const contractsProject = join(repoRoot, 'packages', 'contracts');
const installedTypeScript = join(repoRoot, 'node_modules', '.bin', 'tsc');
const generatedDir = join(scriptDir, 'Generated');
const generatedPublicDir = join(generatedDir, 'public');
const generatedConfigFile = join(generatedDir, 'capacitor.config.json');

/** The canonical shared appId; also the native PRODUCT_BUNDLE_IDENTIFIER. */
const EXPECTED_APP_ID = 'ac.cn.tlaic.keeco';

function fail(message) {
  console.error(`prepare FAILED: ${message}`);
  process.exit(1);
}

// Phase 4C1R1: every child command is invoked with an EXPLICIT cwd (the
// workspace root) instead of inheriting whatever directory prepare was
// launched from — tsc -b and npm -w resolve workspaces from the process
// cwd, so an implicit cwd made the prerequisites location-dependent.
function run(command, args, label, { cwd = repoRoot } = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', cwd });
  if (result.error) {
    fail(`${label} could not be started (${command}): ${result.error.message}`);
  }
  if (result.status !== 0) {
    fail(
      `${label} exited with status ${result.status}; the Generated tree was left untouched by this step`
    );
  }
}

async function isRegularFile(path) {
  const info = await lstat(path);
  if (info.isSymbolicLink()) {
    fail(`symlink found where a regular file is required: ${path}`);
  }
  return info.isFile();
}

/**
 * Root-ownership check (phase 4B2), run BEFORE either build: lstat of a
 * CHILD says nothing about its parent (a symlinked dist-ui root would
 * otherwise evade the index.html check), so the roots themselves are
 * checked directly. The owned Generated output root must be a real
 * directory (created if absent — never a symlink the builders or the
 * cleanup below would write through); the shared dist-ui root must not be
 * a symlinked path, before or after the shared build.
 */
async function assertOwnedRoot(path, { createIfAbsent = false, allowAbsent = false, label }) {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') {
      if (allowAbsent) return;
      if (createIfAbsent) {
        await mkdir(path);
        return;
      }
      fail(`${label} is absent: ${path}`);
    }
    fail(`${label} could not be inspected: ${path} (${error.message})`);
  }
  if (info.isSymbolicLink()) {
    fail(`${label} is a symlink — refusing to read or write through it: ${path}`);
  }
  if (!info.isDirectory()) {
    fail(`${label} is not a real directory: ${path}`);
  }
}

/** Verbatim recursive copy; refuses symlinks at every level. */
async function copyTree(sourceDir, destDir, copied) {
  const entries = await readdir(sourceDir, { withFileTypes: true });
  await mkdir(destDir, { recursive: true });
  for (const entry of entries) {
    const source = join(sourceDir, entry.name);
    // withFileTypes reflects the entry type WITHOUT following it — a symlink
    // shows up as isSymbolicLink() even when its target exists.
    if (entry.isSymbolicLink()) {
      fail(`symlink inside dist-ui is refused (would be copied into the signed bundle): ${source}`);
    }
    const dest = join(destDir, entry.name);
    if (entry.isDirectory()) {
      await copyTree(source, dest, copied);
    } else if (entry.isFile()) {
      const bytes = await readFile(source);
      await writeFile(dest, bytes);
      copied.count += 1;
    } else {
      fail(`unsupported file type in dist-ui (not a regular file or directory): ${source}`);
    }
  }
}

// 0. Root ownership BEFORE either build runs (phase 4B2): our own
//    Generated output root must be a real directory (created if absent —
//    never a symlink path the carrier builder or the cleanup below would
//    write through), and the shared dist-ui root, if present, must not be
//    a symlink.
await assertOwnedRoot(generatedDir, {
  createIfAbsent: true,
  label: 'the owned Generated output root'
});
await assertOwnedRoot(distUiDir, { allowAbsent: true, label: 'the shared dist-ui root' });

// 1. The LATEST compiled @keeco/contracts exports (phase 4C1): the shared
//    UI build resolves the mobile-native-bridge surface through them, so a
//    checkout whose contracts build outputs are stale or absent would fail
//    (or worse, build against outdated types) — compile them FIRST via the
//    workspace-installed TypeScript (the node_modules/.bin link is a
//    symlink by design, so it is NOT run through the regular-file check;
//    a missing/unusable install fails clearly below). This is an iOS-owned
//    PREREQUISITE; no shared build script is mutated.
run(process.execPath, [installedTypeScript, '-b', contractsProject], 'the contracts build');

// 2. The SHARED web UI build (owner: @keeco/mobile workspace script).
run('npm', ['run', 'build:ui', '-w', '@keeco/mobile'], 'the shared web UI build');

// 3. The trusted-ABI carrier (phase 4A prepare; graph-verified by itself).
run(process.execPath, [carrierScript], 'the trusted carrier build');

// 4. Required inputs must exist — fail clearly, never package a half tree.
//    The dist-ui root is RECHECKED here: it may have been absent (allowed)
//    before the build, and the shared build just wrote it — if that root
//    came out as anything but a real directory, stop before any copy.
await assertOwnedRoot(distUiDir, { label: 'the shared dist-ui root (post-build recheck)' });
const indexFile = join(distUiDir, 'index.html');
if (!(await isRegularFile(indexFile))) {
  fail(
    `the shared web UI entry document is missing: ${indexFile} — ` +
      'the shared build must emit dist-ui/index.html before packaging'
  );
}
if (!(await isRegularFile(sharedConfigFile))) {
  fail(`the shared Capacitor config is missing: ${sharedConfigFile}`);
}

// 5. Validate the shared config for iOS compatibility WITHOUT mutating it.
//    The hardened instanceDescriptor() override pins the local scheme,
//    hostname and app location unconditionally, so a config that tries to
//    set server.url / iosScheme / hostname is drift, not configuration —
//    fail loudly instead of shipping a config the native layer silently
//    contradicts.
let configText;
try {
  configText = await readFile(sharedConfigFile, 'utf8');
} catch (error) {
  fail(`the shared Capacitor config could not be read: ${error.message}`);
}
let config;
try {
  config = JSON.parse(configText);
} catch (error) {
  fail(`the shared Capacitor config is not valid JSON: ${error.message}`);
}
if (config.appId !== EXPECTED_APP_ID) {
  fail(
    `shared capacitor.config.json appId '${config.appId}' does not match the ` +
      `canonical ${EXPECTED_APP_ID} (the native PRODUCT_BUNDLE_IDENTIFIER) — ` +
      'align the shared config and the native bundle id before packaging'
  );
}
if (typeof config.appName !== 'string' || config.appName.length === 0) {
  fail('shared capacitor.config.json appName must be a non-empty string');
}
if (config.webDir !== 'dist-ui') {
  fail(
    `shared capacitor.config.json webDir '${config.webDir}' is not the shared build output 'dist-ui'`
  );
}
const server = config.server ?? {};
for (const key of ['url', 'iosScheme', 'hostname']) {
  if (server[key] !== undefined) {
    fail(
      `shared capacitor.config.json sets server.${key}, which this native shell ` +
        'pins by code (local scheme/origin, no remote server, no dev-server or ' +
        'cloud fallback); remove the key from the shared config before packaging'
    );
  }
}
if (config.packageClassList !== undefined) {
  fail(
    'shared capacitor.config.json must not set packageClassList — the iOS ' +
      'prepare generates the native registration list itself (intentionally ' +
      'empty: no ADDITIONAL auto-registered native plugins; the only ' +
      'web-admitted route is KeeCoHost, registered manually by the ' +
      'controller and gated by the message guard); an unexpected native ' +
      'plugin list is rejected rather than auto-enabled'
  );
}

// 6. Replace the owned Generated output (this subtree only).
await rm(generatedPublicDir, { recursive: true, force: true });
await rm(generatedConfigFile, { force: true });

// 7. Copy the built UI verbatim (symlink-refusing, hierarchy-preserving).
const copied = { count: 0 };
await copyTree(distUiDir, generatedPublicDir, copied);

// 8. The iOS config is GENERATED (phase 4B3), not a byte copy: the native
//    bridge's plugin RegistrationList decodes `packageClassList` as a
//    required Set<String> — the shared source (rightly) carries none, and a
//    missing key aborts plugin registration upstream ("Error registering
//    plugins: DecodingError.keyNotFound packageClassList", observed in the
//    phase 4B2 launch). The generated artifact preserves every validated
//    shared field value and adds an intentionally EMPTY native registration
//    list: no plugin is auto-registered BEYOND upstream's always-registered
//    builtins (CapacitorBridge.registerPlugins() unconditionally registers
//    CAPHttp/CAPConsole/CAPWebView/CAPCookies/CAPSystemBars). The only
//    WEB-ADMITTED plugin route is KeeCoHost — registered manually by the
//    controller, with the message guard denying every builtin route except
//    the explicit KeeCoHost status call — and any future plugin addition
//    must surface as a deliberate shared/native review, not auto-enable.
const generatedConfig = { ...config, packageClassList: [] };
await writeFile(generatedConfigFile, JSON.stringify(generatedConfig, null, 2) + '\n', 'utf8');

console.log(`prepare OK: ${copied.count} web files → ${generatedPublicDir}`);
console.log(
  `prepare OK: native config generated from the validated shared fields ` +
    `+ empty packageClassList (appId ${config.appId})`
);
