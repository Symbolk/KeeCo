package ac.cn.tlaic.keeco.trusted

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Instrumented evidence for the provider-credential secret box against the
 * REAL AndroidKeyStore (isolated test alias, cleaned after every test —
 * never the production alias, never daily app data):
 *  - seal is SIDE-EFFECT-FREE: it returns a self-contained versioned
 *    envelope and writes no file, so a failed catalog transaction can never
 *    orphan a secret;
 *  - open round-trips the envelope exactly once-sealed plaintext;
 *  - tampered/corrupt refs throw TYPED failures (never null, never an
 *    ordinary-absence answer);
 *  - null is returned ONLY for a legacy slot ref that names nothing stored.
 */
@RunWith(AndroidJUnit4::class)
class KeecoSecretBoxInstrumentedTest {

    private val aliasSuffix = "secretbox-test"

    private fun box(): KeecoSecretBox =
        KeecoSecretBox(KeecoKeystore.open(
            InstrumentationRegistry.getInstrumentation().targetContext,
            aliasSuffix = aliasSuffix
        ))

    private fun cleanup() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        File(context.filesDir, "secure-storage/keeco.trusted.v1.$aliasSuffix")
            .deleteRecursively()
    }

    @Test
    fun sealReturnsSelfContainedEnvelopeWithoutWritingFiles() {
        try {
            val box = box()
            val ref = box.seal("sk-test-1234567890")
            assertTrue("envelope refs are versioned strings", ref.startsWith("ksec1."))
            // No slot file may exist: sealing is pure, the catalog row owns
            // the ciphertext.
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            val dir = File(context.filesDir, "secure-storage/keeco.trusted.v1.$aliasSuffix")
            assertTrue(
                "seal wrote no secret file",
                !dir.exists() || dir.listFiles()?.isEmpty() == true
            )
            assertEquals("sk-test-1234567890", box.open(ref))
        } finally {
            cleanup()
        }
    }

    @Test
    fun openRoundTripsAndEachSealIsFreshlyNonced() {
        try {
            val box = box()
            val first = box.seal("credential-a-1234567890")
            val second = box.seal("credential-a-1234567890")
            assertTrue("fresh nonce per seal", first != second)
            assertEquals("credential-a-1234567890", box.open(first))
            assertEquals("credential-a-1234567890", box.open(second))
        } finally {
            cleanup()
        }
    }

    @Test
    fun tamperedEnvelopeThrowsTypedNeverNull() {
        try {
            val box = box()
            val ref = box.seal("credential-b-1234567890")
            // Flip one base64 character that is GUARANTEED significant: the
            // envelope ends with the 16-byte GCM tag, and a flip 8 chars from
            // the end lands inside it, well away from the tail. (Flipping the
            // second-to-last character — the original choice — is a coin
            // flip: when the base64 length ≡ 3 (mod 4) that char's low bits
            // are decoder-ignored, and an A↔B-style flip decodes to the
            // IDENTICAL bytes, so nothing was thrown ~5% of runs.)
            val flipAt = ref.length - 8
            val original = ref[flipAt]
            val tampered = ref.substring(0, flipAt) +
                (if (original == 'A') 'B' else 'A') +
                ref.substring(flipAt + 1)
            assertTrue("tamper must actually change the envelope", tampered != ref)
            val failure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.open(tampered)
            }
            assertNotNull(failure.kind)
        } finally {
            cleanup()
        }
    }

    @Test
    fun nonEnvelopeRefIsRefusedAndLegacyMissingSlotIsNull() {
        try {
            val box = box()
            assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.open("not-a-keeco-ref")
            }
            // A legacy slot ref that names nothing stored is the ONLY null.
            assertEquals(null, box.open("model-credential-does-not-exist"))
        } finally {
            cleanup()
        }
    }

    @Test
    fun legacySlotRefsStillRoundTrip() {
        try {
            val box = box()
            val keystore = KeecoKeystore.open(
                InstrumentationRegistry.getInstrumentation().targetContext,
                aliasSuffix = aliasSuffix
            )
            keystore.set("model-credential-legacy0001", "legacy-key-1234567890")
            // Slot path (R1B interim) stays readable through the same box.
            assertEquals("legacy-key-1234567890", box.open("model-credential-legacy0001"))
        } finally {
            cleanup()
        }
    }
}
