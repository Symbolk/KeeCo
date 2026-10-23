package ac.cn.tlaic.keeco.trusted

import android.content.Context
import android.util.Base64
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.io.FileOutputStream
import java.security.KeyStore
import java.security.UnrecoverableKeyException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * AndroidKeyStore-backed implementation of the shared `SecureStorageBinding`
 * contract (src/secure-storage.ts): get/set/delete of string slots.
 *
 * - Values are sealed with a real AndroidKeyStore AES-256-GCM key (no key
 *   material ever leaves the keystore) using a FRESH random 12-byte nonce per
 *   encryption; the nonce and GCM tag travel with the ciphertext envelope.
 * - The sealed envelope persists as an app-private file. Replacement is
 *   atomic and failure-preserving: the previous ciphertext is NOT deleted on
 *   a failed write, so a failed replace never loses the stored secret.
 * - Plaintext exists only inside this class, on the native side of the seam.
 * - Distinct failures: absent slot = null; a key that is missing or was
 *   invalidated by the OS = INVALIDATED; keystore/provider failure =
 *   UNAVAILABLE; GCM tag failure (tamper/corrupt envelope) = CORRUPT; the
 *   platform refusing the operation = REFUSED. The shared adapter classifies
 *   these into its refusal vocabulary; raw platform text never crosses.
 * - No deterministic dev key, no plaintext fallback file, no UI access.
 * - There is deliberately NO destructive wipe/reset helper here: production
 *   code must not expose a "delete everything" switch. Test cleanup lives in
 *   the instrumentation fixtures (KeystoreTestFixtures) with scoped aliases.
 */
class KeecoKeystore private constructor(
    private val context: Context,
    private val alias: String
) {

    class KeystoreFailure(
        val kind: Kind,
        detail: String
    ) : Exception("$kind: $detail") {
        enum class Kind { UNAVAILABLE, INVALIDATED, CORRUPT, REFUSED }
    }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val CIPHER_TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_TAG_BYTES = 16
        private const val GCM_NONCE_BYTES = 12
        private const val MAX_PLAINTEXT_BYTES = 8 * 1024
        private const val MAX_ENVELOPE_BYTES = 5 + GCM_NONCE_BYTES + MAX_PLAINTEXT_BYTES + GCM_TAG_BYTES

        // Strict namespaces: a slot key or alias outside this shape is
        // refused outright, never normalized — no traversal, no collision.
        private val SLOT_KEY = Regex("^[a-z0-9][a-z0-9._-]{0,127}$")
        private val ALIAS_SUFFIX = Regex("^[a-z0-9-]{1,32}$")

        /** Versioned prefix of a self-contained envelope string (no file). */
        private const val ENVELOPE_PREFIX = "ksec1."

        /**
         * Opens the single-slot store under the canonical alias. [aliasSuffix]
         * exists ONLY so instrumentation fixtures can use scoped test aliases.
         */
        fun open(context: Context, aliasSuffix: String? = null): KeecoKeystore {
            if (aliasSuffix != null && !ALIAS_SUFFIX.matches(aliasSuffix)) {
                throw KeystoreFailure(KeystoreFailure.Kind.REFUSED, "alias suffix refused")
            }
            val base = "keeco.trusted.v1"
            val alias = if (aliasSuffix.isNullOrEmpty()) base else "$base.$aliasSuffix"
            return KeecoKeystore(context.applicationContext, alias)
        }
    }

    private val directory: File
        get() = File(context.filesDir, "secure-storage/$alias")

    private fun slotFile(key: String): File {
        if (!SLOT_KEY.matches(key)) {
            throw KeystoreFailure(KeystoreFailure.Kind.REFUSED, "slot key refused")
        }
        return File(directory, "$key.bin")
    }

    private fun obtainKey(create: Boolean): SecretKey {
        val keyStore = try {
            KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        } catch (e: Exception) {
            throw KeystoreFailure(KeystoreFailure.Kind.UNAVAILABLE, "the keystore provider is unreachable")
        }
        val existing = try {
            keyStore.getEntry(alias, null) as? KeyStore.SecretKeyEntry
        } catch (e: UnrecoverableKeyException) {
            throw KeystoreFailure(KeystoreFailure.Kind.INVALIDATED, "the key exists but cannot be recovered")
        } catch (e: KeyPermanentlyInvalidatedException) {
            throw KeystoreFailure(KeystoreFailure.Kind.INVALIDATED, "the key was invalidated by the OS")
        } catch (e: Exception) {
            throw KeystoreFailure(KeystoreFailure.Kind.UNAVAILABLE, "the keystore could not be read")
        }
        if (existing != null) return existing.secretKey
        if (!create) {
            throw KeystoreFailure(KeystoreFailure.Kind.INVALIDATED, "the keystore entry is missing")
        }
        return try {
            val generator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE
            )
            generator.init(
                KeyGenParameterSpec.Builder(
                    alias,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setRandomizedEncryptionRequired(false) // WE supply the nonce, freshly
                    .build()
            )
            generator.generateKey()
        } catch (e: Exception) {
            throw KeystoreFailure(KeystoreFailure.Kind.UNAVAILABLE, "key generation failed")
        }
    }

    /** Reads a slot; null when absent. Throws [KeystoreFailure] otherwise. */
    fun get(key: String): String? {
        val file = slotFile(key)
        if (!file.exists()) return null
        val envelope = try {
            if (file.length() > MAX_ENVELOPE_BYTES) {
                throw KeystoreFailure(KeystoreFailure.Kind.CORRUPT, "envelope exceeds the size bound")
            }
            file.readBytes()
        } catch (e: KeystoreFailure) {
            throw e
        } catch (e: Exception) {
            throw KeystoreFailure(KeystoreFailure.Kind.REFUSED, "slot read failed")
        }
        return decryptEnvelope(envelope)
    }

    // ---- self-contained envelopes (no file I/O) --------------------------
    //
    // The SAME master key, cipher and binary envelope format as the slots,
    // but the envelope travels as an opaque versioned STRING the CALLER
    // stores (e.g. the catalog's credentialRef column, inside its own
    // transaction). Sealing writes NO file — a failed/conflicting store
    // transaction can never orphan a secret.

    /** Seals [plaintext] into an opaque self-contained envelope string. */
    fun sealEnvelope(plaintext: String): String {
        val plain = plaintext.toByteArray(Charsets.UTF_8)
        if (plain.isEmpty() || plain.size > MAX_PLAINTEXT_BYTES) {
            throw KeystoreFailure(KeystoreFailure.Kind.REFUSED, "value out of bounds")
        }
        val envelope = encryptToEnvelope(plain)
        return ENVELOPE_PREFIX + Base64.encodeToString(envelope, Base64.NO_WRAP)
    }

    /** Opens an envelope string produced by [sealEnvelope]. */
    fun openEnvelope(ref: String): String {
        if (!ref.startsWith(ENVELOPE_PREFIX)) {
            throw KeystoreFailure(KeystoreFailure.Kind.REFUSED, "not a sealed envelope reference")
        }
        val envelope = try {
            Base64.decode(ref.removePrefix(ENVELOPE_PREFIX), Base64.NO_WRAP)
        } catch (e: IllegalArgumentException) {
            throw KeystoreFailure(KeystoreFailure.Kind.CORRUPT, "envelope is not valid base64")
        }
        if (envelope.size > MAX_ENVELOPE_BYTES) {
            throw KeystoreFailure(KeystoreFailure.Kind.CORRUPT, "envelope exceeds the size bound")
        }
        return decryptEnvelope(envelope)
    }

    /** Envelope: version:int32 BE | nonceLen:byte | nonce | ciphertext+tag */
    private fun encryptToEnvelope(plain: ByteArray): ByteArray {
        val nonce = ByteArray(GCM_NONCE_BYTES)
        KeecoCrypto.nextBytes(nonce)
        val sealed = try {
            val cipher = Cipher.getInstance(CIPHER_TRANSFORMATION)
            cipher.init(
                Cipher.ENCRYPT_MODE,
                obtainKey(create = true),
                GCMParameterSpec(GCM_TAG_BYTES * 8, nonce)
            )
            cipher.doFinal(plain)
        } catch (e: KeystoreFailure) {
            throw e
        } catch (e: KeyPermanentlyInvalidatedException) {
            throw KeystoreFailure(KeystoreFailure.Kind.INVALIDATED, "the key was invalidated by the OS")
        } catch (e: Exception) {
            throw KeystoreFailure(KeystoreFailure.Kind.UNAVAILABLE, "encryption failed")
        }
        val envelope = ByteArray(5 + nonce.size + sealed.size)
        envelope[0] = 0; envelope[1] = 0; envelope[2] = 0; envelope[3] = 1
        envelope[4] = nonce.size.toByte()
        nonce.copyInto(envelope, 5)
        sealed.copyInto(envelope, 5 + nonce.size)
        return envelope
    }

    private fun decryptEnvelope(envelope: ByteArray): String {
        if (envelope.size < 6) {
            throw KeystoreFailure(KeystoreFailure.Kind.CORRUPT, "envelope too short")
        }
        val envelopeVersion =
            ((envelope[0].toInt() and 0xFF) shl 24) or ((envelope[1].toInt() and 0xFF) shl 16) or
                ((envelope[2].toInt() and 0xFF) shl 8) or (envelope[3].toInt() and 0xFF)
        if (envelopeVersion != 1) {
            throw KeystoreFailure(KeystoreFailure.Kind.CORRUPT, "unknown envelope version")
        }
        val nonceLen = envelope[4].toInt() and 0xFF
        if (nonceLen != GCM_NONCE_BYTES || envelope.size < 5 + nonceLen + GCM_TAG_BYTES) {
            throw KeystoreFailure(KeystoreFailure.Kind.CORRUPT, "envelope malformed")
        }
        val nonce = envelope.copyOfRange(5, 5 + nonceLen)
        val sealed = envelope.copyOfRange(5 + nonceLen, envelope.size)
        val plain = try {
            val cipher = Cipher.getInstance(CIPHER_TRANSFORMATION)
            cipher.init(
                Cipher.DECRYPT_MODE,
                obtainKey(create = false),
                GCMParameterSpec(GCM_TAG_BYTES * 8, nonce)
            )
            cipher.doFinal(sealed)
        } catch (e: KeystoreFailure) {
            throw e
        } catch (e: KeyPermanentlyInvalidatedException) {
            throw KeystoreFailure(KeystoreFailure.Kind.INVALIDATED, "the key was invalidated by the OS")
        } catch (e: javax.crypto.AEADBadTagException) {
            throw KeystoreFailure(KeystoreFailure.Kind.CORRUPT, "decryption failed: tag mismatch")
        } catch (e: Exception) {
            // Key missing under decrypt init or provider failure.
            throw KeystoreFailure(KeystoreFailure.Kind.UNAVAILABLE, "decryption failed")
        }
        return String(plain, Charsets.UTF_8)
    }

    /**
     * Writes or replaces a slot. Failure-preserving atomic replace: the
     * previous ciphertext is NEVER deleted on a failed write.
     */
    fun set(key: String, value: String) {
        val plain = value.toByteArray(Charsets.UTF_8)
        if (plain.isEmpty() || plain.size > MAX_PLAINTEXT_BYTES) {
            throw KeystoreFailure(KeystoreFailure.Kind.REFUSED, "value out of bounds")
        }
        // Same envelope helper as sealEnvelope(): one encryption path, one
        // format, one key — the slot file just adds persistence.
        val envelope = encryptToEnvelope(plain)
        val file = slotFile(key)
        directory.mkdirs()
        val tmp = File(directory, "${file.name}.tmp")
        try {
            FileOutputStream(tmp).use { stream ->
                stream.write(envelope)
                stream.fd.sync() // durability before the atomic swap
            }
            tmp.setReadable(true, true)
            tmp.setWritable(true, true)
            if (!tmp.renameTo(file)) {
                // The previous ciphertext (if any) stays intact; the failed
                // candidate is discarded. A failed replace never loses the
                // stored secret.
                tmp.delete()
                throw KeystoreFailure(KeystoreFailure.Kind.REFUSED, "atomic replace failed")
            }
        } catch (e: KeystoreFailure) {
            tmp.delete()
            throw e
        } catch (e: Exception) {
            tmp.delete()
            throw KeystoreFailure(KeystoreFailure.Kind.REFUSED, "slot write failed")
        }
    }

    /** Removes a slot; removing an absent slot is not an error. */
    fun delete(key: String) {
        val file = slotFile(key)
        if (file.exists() && !file.delete()) {
            throw KeystoreFailure(KeystoreFailure.Kind.REFUSED, "slot delete failed")
        }
    }
}
