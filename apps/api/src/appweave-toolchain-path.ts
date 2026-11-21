import { existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

/** Toolchain discovery stays local to the trusted installer, not the backend PATH. */
export function appweaveToolchainPath(): string {
  const paths = [dirname(process.execPath), process.env.PATH ?? ''];
  if (process.platform === 'win32') {
    const drive = (process.env.SystemRoot ?? 'C:\\Windows').slice(0, 2);
    const git = join(process.env.ProgramFiles ?? `${drive}\\Program Files`, 'Git', 'cmd');
    if (existsSync(join(git, 'git.exe'))) paths.push(git);
  }
  return paths.filter(Boolean).join(delimiter);
}

/** Only host process inputs required by the pinned tools and the browser runtime. */
export function appweaveProcessEnvironment(): NodeJS.ProcessEnv {
  return {
    PATH: appweaveToolchainPath(),
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    LANG: process.env.LANG,
    ...(process.platform === 'win32'
      ? {
          SystemRoot: process.env.SystemRoot,
          SystemDrive: process.env.SystemDrive,
          WINDIR: process.env.WINDIR,
          COMSPEC: process.env.COMSPEC,
          PATHEXT: process.env.PATHEXT,
          USERPROFILE: process.env.USERPROFILE,
          HOMEDRIVE: process.env.HOMEDRIVE,
          HOMEPATH: process.env.HOMEPATH,
          APPDATA: process.env.APPDATA,
          LOCALAPPDATA: process.env.LOCALAPPDATA,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP
        }
      : {})
  };
}
