// First-party fixture: spawn a same-group Node sleeper, write its pid, then
// exit so the parent of the isolation host is gone while a descendant lives.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const pidFile = process.argv[2];
const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], {
  stdio: 'ignore'
});
if (!child.pid) process.exit(2);
writeFileSync(pidFile, String(child.pid));
process.exit(0);
