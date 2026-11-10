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

        // Finite but COMPLETE for the canonical shared owner: its widest row
        // binding is `identity_outbound_target_credentials:v1:cloud:<tenantId>`
        // — a 40-char prefix + `cloud:` + the shared tenantReference's 256
        // ASCII chars = 302 chars. Narrowing below that would reject valid
        // owner inputs (and force truncating the binding); anything longer is
        // not a value this owner produces and stays refused.
        private const val MAX_AAD_CHARS = 302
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

    // ---- AAD-authenticated face (phase 5d enterprise) ---------------------
    //
    // The enterprise credential owner (identity's OutboundCredentialSealer
    // contract) binds each ciphertext to its ROW: the aad is authenticated
    // additional data (GCM), so a blob copied between rows or opened against
    // the wrong row refuses. The aad crosses the seam as a UTF-8 string —
    // the identity call sites pass TextEncoder(connection.id), so the UTF-8
    // bytes both sides derive are identical. Envelopes are v2 (alias-routed
    // keyring slots, active key id for provenance) and NEVER fall back to a
    // binding-less v1 seal.

    private fun aadBytes(aad: String): ByteArray {
        if (aad.isEmpty() || aad.length > MAX_AAD_CHARS) {
            throw KeecoKeystore.KeystoreFailure(
                KeecoKeystore.KeystoreFailure.Kind.REFUSED,
                "aad out of bounds"
            )
        }
        return KeecoCrypto.encodeUtf8Whatwg(aad)
    }

    fun sealAad(plaintext: String, aad: String): String =
        keystore.sealEnvelopeAad(plaintext, aadBytes(aad))

    fun openAad(ref: String, aad: String): String =
        keystore.openEnvelopeAad(ref, aadBytes(aad))

    /**
     * Stable slot identifier of the ACTIVE key (sha256 prefix, not material).
     * Delegates to the keystore's readiness-checking implementation: a typed
     * UNAVAILABLE/INVALIDATED failure means the keyring is NOT usable, which
     * the enterprise owner treats as an honest "not ready", never a silent id.
     */
    fun activeKeyId(): String = keystore.activeKeyId()

    /**
     * AUTHENTICATED "already under the active key slot" gate for re-seal
     * decisions: the GCM tag must verify over ciphertext + aad under the
     * active slot. A wrong-row AAD or tampered blob answers false; typed
     * keystore failures propagate.
     */
    fun sealedByActiveKey(ref: String, aad: String): Boolean =
        keystore.sealedByActiveKey(ref, aadBytes(aad))
}
