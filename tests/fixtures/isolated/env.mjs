// Untrusted tool fixture: reports what of the environment it can see. The
// parent scrubs env to {}, so the answer must be "nothing" — this is the
// proof that credentials and configuration never reach untrusted code.
export function run() {
  return {
    keys: Object.keys(process.env),
    hasMarker: 'KEECO_SANDBOX_MARKER' in process.env,
    hasPath: 'PATH' in process.env
  };
}
