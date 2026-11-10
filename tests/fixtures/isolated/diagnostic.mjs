// Untrusted tool fixture: floods stdout and stderr with noise before
// answering correctly. Responses travel on a dedicated fd, so the protocol
// must survive this.
export async function run(input) {
  for (let i = 0; i < 50; i++) {
    process.stdout.write(`tool stdout noise ${i}\n`);
    process.stderr.write(`tool stderr noise ${i}\n`);
  }
  return { value: input ?? null };
}
