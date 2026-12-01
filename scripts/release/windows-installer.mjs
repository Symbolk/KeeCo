import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const templates = join(dirname(require.resolve('app-builder-lib/package.json')), 'templates/nsis');
const helper = fileURLToPath(new URL('./windows-installer-files.cjs', import.meta.url));

function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw new Error(`Unsupported NSIS template: ${before}`);
  return source.replace(before, after);
}

export async function configureWindowsInstaller(config, work, { sevenZip } = {}) {
  const directory = resolve(work, 'nsis');
  await mkdir(directory, { recursive: true });
  if (!sevenZip) {
    const { downloadBuilderToolset } = require('app-builder-lib/out/util/electronGet.js');
    const filename = '7zip-win-x64.tar.gz';
    const root = await downloadBuilderToolset({
      releaseName: '7zip@1.0.0',
      filenameWithExt: filename,
      checksums: { [filename]: 'be071f15bd6da2f78fe81c6ddef2009b0c4d8a51f36b780cb806c7e6df95e1b3' },
      githubOrgRepo: 'electron-userland/electron-builder-binaries'
    });
    sevenZip = join(root, 'bin/7za.exe');
  }
  const node = join(config.extraResources.find((entry) => entry.to === 'node').from, 'node.exe');
  const files = new Map();
  let extraction = await readFile(join(templates, 'include/extractAppPackage.nsh'), 'utf8');
  const start = extraction.indexOf('!macro extractUsing7za FILE');
  if (start < 0) throw new Error('Unsupported NSIS extraction template');
  extraction =
    extraction.slice(0, start) +
    `!macro extractUsing7za FILE
  InitPluginsDir
  File /oname=$PLUGINSDIR\\keeco-7za.exe "${sevenZip}"
  nsExec::ExecToLog '"$PLUGINSDIR\\keeco-7za.exe" x -y -aoa -o"$INSTDIR" "\${FILE}"'
  Pop $R0
  \${If} $R0 != 0
    MessageBox MB_OK|MB_ICONSTOP "Unable to extract application files (code $R0). Installation stopped." /SD IDOK
    SetErrorLevel 2
    Quit
  \${EndIf}
!macroend
`;
  files.set('extractAppPackage.nsh', extraction);
  let installer = await readFile(join(templates, 'include/installer.nsh'), 'utf8');
  installer = replaceOnce(
    installer,
    '!include "extractAppPackage.nsh"',
    `!include "${join(directory, 'extractAppPackage.nsh')}"`
  );
  files.set('installer.nsh', installer);
  let section = await readFile(join(templates, 'installSection.nsh'), 'utf8');
  section = replaceOnce(
    section,
    '!include installer.nsh',
    `!include "${join(directory, 'installer.nsh')}"`
  );
  files.set('installSection.nsh', section);
  let util = await readFile(join(templates, 'include/installUtil.nsh'), 'utf8');
  // An installed uninstaller predates this fix; execute this package's signed uninstaller instead.
  util = replaceOnce(
    util,
    `ExecWait '"$uninstallerFileName" /S /KEEP_APP_DATA $0 _?=$installationDir' $R0`,
    'StrCpy $R0 2\n      SetErrors\n      Return'
  );
  util = replaceOnce(
    util,
    '!insertmacro copyFile "$uninstallerFileName" "$uninstallerFileNameTemp"',
    'File /oname=$PLUGINSDIR\\old-uninstaller.exe "${UNINSTALLER_OUT_FILE}"'
  );
  util = replaceOnce(
    util,
    '"$(appCannotBeClosed)"',
    '"Unable to remove the previous installation (code $R0). Check file permissions and retry."'
  );
  util = replaceOnce(
    util,
    '"$(uninstallFailed): $R0"',
    '"Unable to remove the previous installation (code $R0). See the .uninstall-error.log file beside the installation folder." /SD IDOK'
  );
  files.set('installUtil.nsh', util);
  for (const [name, contents] of files) await writeFile(join(directory, name), contents);
  await writeFile(
    join(directory, 'hooks.nsh'),
    `!macro customHeader
  !cd "${directory}"
  !addincludedir "${templates}"
!macroend

!macro customRemoveFiles
  InitPluginsDir
  SetOutPath $PLUGINSDIR
  File /oname=$PLUGINSDIR\\keeco-node.exe "${node}"
  File /oname=$PLUGINSDIR\\remove.cjs "${helper}"
  nsExec::ExecToLog '"$PLUGINSDIR\\keeco-node.exe" "$PLUGINSDIR\\remove.cjs" "$INSTDIR"'
  Pop $R0
  \${If} $R0 != 0
    MessageBox MB_OK|MB_ICONSTOP "Unable to remove application files (code $R0). Check file permissions." /SD IDOK
    SetErrorLevel 2
    Quit
  \${EndIf}
  RMDir "$INSTDIR"
!macroend
`
  );
  config.nsis.include = join(directory, 'hooks.nsh');
}
