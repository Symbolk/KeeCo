// First-party fixture: burns CPU for far longer than any RLIMIT_CPU under
// test. If the kernel does not deliver SIGXCPU the process prints survived.
process.stdout.write('spinning\n');
const start = Date.now();
let x = 0;
while (Date.now() - start < 30_000) x = (x + 1) | 0;
process.stdout.write(`survived:${x}\n`);
