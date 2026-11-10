// Untrusted tool fixture: echoes input and reports its own pid, proving the
// caller that the code ran in a separate process.
export function run(input) {
  return { value: input ?? null, pid: process.pid };
}
