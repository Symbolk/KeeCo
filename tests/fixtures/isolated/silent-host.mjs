// Replacement host used to exercise parent-side startup limits: consumes the
// init handshake and never answers it, so the host stays unready until the
// parent's ready timeout fires. Exercised via the hostPath test seam.
process.stdin.resume();
