// Untrusted tool fixture: always fails, exercising the failure receipt path.
export function run() {
  throw new Error('untrusted tool deliberately failed');
}
