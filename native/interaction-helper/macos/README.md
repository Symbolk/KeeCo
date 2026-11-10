# KeeComputerUse macOS host

The branded host owns the embedded driver's OS responsibility chain. Its app icon is generated from `public/logo-mark.png`. Do not grant the raw child executable as a substitute for the host.

Local development installation (from the current workspace):

```sh
node scripts/interaction/build-macos-helper.mjs --development --output "$HOME/Applications/KeeComputerUse.app"
open "$HOME/Applications/KeeComputerUse.app"
```

The helper shows a permission window when access is missing. The explicit buttons request Accessibility or Screen Recording and direct the user to the relevant settings. Reopening the app, its menu-bar item, or `keeco-computer-use://permissions` reveals the same window. The URL cannot execute commands or grant access. `--request-screen-recording` requests consent at launch for setup/debugging; ordinary status polling is read-only.

The user must confirm OS authentication and permission changes. Opening Settings alone does **not** prove permission was requested, listed or granted. Recheck through the actual embedded driver:

```sh
"$HOME/Applications/KeeComputerUse.app/Contents/Resources/cua-driver" call check_permissions \
  '{"prompt":false,"session":"keeco-setup"}' --json --embedded \
  --socket "$HOME/Library/Application Support/KeeCo/ComputerUse/driver.sock"
```

Both permission booleans must be true, with `source.attribution=host` and `host_bundle_id=com.keeco.computer-use`. Then run the desktop acceptance script with `--expect-granted --socket` pointing at the same socket. A permission refusal is not successful desktop acceptance.

The host uses an exclusive lifetime lock; an owned stale Unix socket is removed only after a refused connection and an unchanged inode. A live or uncertain endpoint is preserved. Driver startup diagnostics are stored with owner-only permissions in `~/Library/Application Support/KeeCo/ComputerUse/driver-startup.log`.

Development builds use ad-hoc signing, so rebuilding changes their designated code requirement and may invalidate prior TCC grants. Finish the build before asking the user to authorize. Release builds require `--signing-identity` with a real signing identity; notarization and supported-platform release verification remain separate release steps. Do not weaken code requirements or directly edit TCC databases to retain permissions across ad-hoc builds.
