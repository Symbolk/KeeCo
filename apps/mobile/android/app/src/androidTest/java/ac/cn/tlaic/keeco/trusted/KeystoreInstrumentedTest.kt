package ac.cn.tlaic.keeco.trusted

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.KeyStore

/**
 * Instrumented tests against the REAL AndroidKeyStore (phase 4 native
 * evidence). All slots live under the scoped TEST alias and are wiped in a
 * finally block via the androidTest-only fixtures; the production slot is
 * never touched.
 */
@RunWith(AndroidJUnit4::class)
class KeystoreInstrumentedTest {

    private fun context(): Context = InstrumentationRegistry.getInstrumentation().targetContext

    private fun store(): KeecoKeystore = KeecoKeystore.open(context(), aliasSuffix = "test")

    private fun envelopeFile(slot: String): File =
        File(context().filesDir, "secure-storage/keeco.trusted.v1.test/$slot.bin")

    @Test
    fun encryptReopenDecryptRoundTrip() {
        try {
            // A missing slot is null — a miss, not a failure.
            assertNull(store().get("keeco.device-credential"))
            store().set("keeco.device-credential", "first-secret-value")
            // A fresh store instance over the same alias reopens the same
            // key and ciphertext: persistence is real, not in-memory.
            assertEquals("first-secret-value", store().get("keeco.device-credential"))
            store().set("keeco.device-credential", "rotated-value")
            assertEquals("rotated-value", store().get("keeco.device-credential"))
            store().delete("keeco.device-credential")
            assertNull(store().get("keeco.device-credential"))
            store().delete("keeco.device-credential") // absent delete is not an error
        } finally {
            KeystoreTestFixtures.wipeTestNamespace(context())
        }
    }

    @Test
    fun tamperedCiphertextIsCorruptNotUnavailable() {
        try {
            store().set("tamper.slot", "plain-secret")
            val envelope = envelopeFile("tamper.slot")
            assertTrue(envelope.exists())
            // Flip one ciphertext byte: the GCM tag must refuse it.
            val bytes = envelope.readBytes()
            bytes[bytes.size - 1] = (bytes[bytes.size - 1].toInt() xor 0x01).toByte()
            envelope.writeBytes(bytes)
            val failure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                store().get("tamper.slot")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.CORRUPT, failure.kind)
        } finally {
            KeystoreTestFixtures.wipeTestNamespace(context())
        }
    }

    @Test
    fun oversizedEnvelopeIsRefusedWithoutReadingItAll() {
        try {
            store().set("oversize.slot", "value")
            val envelope = envelopeFile("oversize.slot")
            // Forge an envelope far beyond the bound: refused as CORRUPT
            // before any decryption attempt.
            envelope.writeBytes(ByteArray(5 + 12 + 8 * 1024 + 16 + 4096))
            val failure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                store().get("oversize.slot")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.CORRUPT, failure.kind)
        } finally {
            KeystoreTestFixtures.wipeTestNamespace(context())
        }
    }

    @Test
    fun deletedKeyEntryIsInvalidatedNotCorrupt() {
        try {
            store().set("gone.slot", "value")
            // Delete the KEY entry while keeping the ciphertext: decryption
            // must report the missing key (INVALIDATED), not tamper/unavailable.
            KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
                .deleteEntry("keeco.trusted.v1.test")
            val failure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                store().get("gone.slot")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, failure.kind)
        } finally {
            KeystoreTestFixtures.wipeTestNamespace(context())
        }
    }

    @Test
    fun failedReplaceNeverDeletesTheStoredValue() {
        try {
            store().set("keep.slot", "previous-secret")
            val before = envelopeFile("keep.slot").readBytes()
            // Simulate a failed write: corrupt the tmp candidate path by
            // making the directory unwritable via a directory-shaped
            // collision is not portable — instead verify the contract from
            // the other side: a value that FAILS validation (empty) leaves
            // the previous ciphertext byte-identical.
            assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                store().set("keep.slot", "")
            }
            assertTrue(
                envelopeFile("keep.slot").readBytes().contentEquals(before)
            )
            assertEquals("previous-secret", store().get("keep.slot"))
        } finally {
            KeystoreTestFixtures.wipeTestNamespace(context())
        }
    }

    @Test
    fun noncesAreFreshPerEncryption() {
        try {
            store().set("nonce.slot", "same-plaintext")
            val first = envelopeFile("nonce.slot").readBytes()
            store().set("nonce.slot", "same-plaintext")
            val second = envelopeFile("nonce.slot").readBytes()
            assertNotEquals(
                "a fresh nonce must change every envelope",
                first.drop(5).take(12),
                second.drop(5).take(12)
            )
            assertEquals("same-plaintext", store().get("nonce.slot"))
        } finally {
            KeystoreTestFixtures.wipeTestNamespace(context())
        }
    }

    @Test
    fun cryptoFacilityProducesRealSha256AndTokens() {
        // Contract evidence for the trusted crypto facility, including the
        // WHATWG lone-surrogate rule (U+FFFD replacement, not Java's '?').
        assertEquals(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            KeecoCrypto.sha256Hex("abc")
        )
        // The lone surrogate must hash as U+FFFD, identical to hashing the
        // replacement character itself — Java's default '?' would differ.
        assertEquals(KeecoCrypto.sha256Hex("�"), KeecoCrypto.sha256Hex("\ud800"))
        assertEquals(64, KeecoCrypto.sha256Hex("\ud800").length)
        val token = KeecoCrypto.randomUrlSafeToken()
        assertEquals(43, token.length) // 32 bytes, unpadded base64url
        assertTrue(
            token.all {
                it in 'A'..'Z' || it in 'a'..'z' || it in '0'..'9' || it == '-' || it == '_'
            }
        )
        val bytes = KeecoCrypto.randomBytes(64)
        assertTrue(bytes.isNotEmpty())
    }
}
