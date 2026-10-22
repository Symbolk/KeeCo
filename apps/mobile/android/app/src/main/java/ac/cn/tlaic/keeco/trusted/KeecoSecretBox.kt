package ac.cn.tlaic.keeco.trusted

/**
 * Native side of the trusted engine's `TrustedSecretsFacility` (ABI
 * `secrets.seal/open`): OS-keystore envelope sealing of provider API keys.
 *
 * The adapter wraps ONE [KeecoKeystore] (the AndroidKeyStore-backed
 * AES-256-GCM envelope authority the secure-storage slots use, same master
 * key, same envelope format). Semantics match the shared ABI exactly:
 *
 *  - `seal(plaintext)` returns an opaque SELF-CONTAINED versioned envelope
 *    (`ksec1.<base64>`, minted by [KeecoKeystore.sealEnvelope]) and writes
 *    NO FILE. The caller — the catalog service — stores that string in the
 *    provider row's `credentialRef` column inside its own transaction, so a
 *    failed or conflicting save can never orphan a secret outside the
 *    database. The plaintext never crosses back over the seam.
 *  - `open(ref)` returns the plaintext. Envelope refs decrypt or throw —
 *    "nonexistent" cannot apply to a self-contained value. The LEGACY
 *    interim slot refs (`model-credential-…`, R1B builds that wrote slot
 *    files) still read through the slot path, where null means ONLY "no
 *    such ref exists". Every other failure (corrupt envelope, GCM tag
 *    mismatch, keystore key invalidated/locked, provider unavailable,
 *    refused) is a TYPED throw — a broken stored credential is never
 *    reported as an ordinary absence.
 */
class KeecoSecretBox(private val keystore: KeecoKeystore) {

    companion object {
        // Interim R1B slot refs (before envelope sealing); kept readable so
        // devices that sealed a key that way keep working.
        private const val LEGACY_SLOT_PREFIX = "model-credential-"
        private const val MAX_PLAINTEXT_CHARS = 4096
    }

    /** Seals a provider api key into an opaque envelope string (no file I/O). */
    fun seal(plaintext: String): String {
        if (plaintext.isEmpty() || plaintext.length > MAX_PLAINTEXT_CHARS) {
            throw KeecoKeystore.KeystoreFailure(
                KeecoKeystore.KeystoreFailure.Kind.REFUSED,
                "credential plaintext out of bounds"
            )
        }
        return keystore.sealEnvelope(plaintext)
    }

    /**
     * Opens a stored ref. null is returned ONLY for a legacy slot ref that
     * names no stored slot; envelope refs never return null. Corrupt /
     * tag-failed / invalidated / unavailable outcomes propagate as typed
     * [KeecoKeystore.KeystoreFailure]s.
     */
    fun open(ref: String): String? {
        if (ref.startsWith(LEGACY_SLOT_PREFIX)) {
            return keystore.get(ref)
        }
        return keystore.openEnvelope(ref)
    }
}
