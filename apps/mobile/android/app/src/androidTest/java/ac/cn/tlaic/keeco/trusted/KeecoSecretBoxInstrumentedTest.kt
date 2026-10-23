package ac.cn.tlaic.keeco.trusted

import android.util.Base64
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import androidx.sqlite.driver.bundled.SQLITE_OPEN_CREATE
import androidx.sqlite.driver.bundled.SQLITE_OPEN_FULLMUTEX
import androidx.sqlite.driver.bundled.SQLITE_OPEN_READWRITE
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.KeyStore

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
 *
 * The AAD-authenticated face (phase 5d enterprise) is exercised here too:
 * row-bound sealing/opening, the AUTHENTICATED already-active gate, honest
 * active-key readiness, full structural bounds on malformed v2 blobs, and
 * per-family alias isolation (a scoped test store never accepts envelopes
 * of another family, and never falls back to the production alias).
 *
 * Provisioning lifetime is pinned as well: a keyring whose keystore entry is
 * deleted after provisioning fails closed (INVALIDATED) across readiness,
 * v1/v2 sealing, slot writes AND a reopened store instance — with proof that
 * no replacement entry was silently minted — while a legacy keyring whose
 * key predates the nonsecret provision record keeps its key, its id, and
 * every envelope it sealed before the record was backfilled. Even WITHOUT
 * the record, historical ciphertext is not a fresh install: restored slot
 * files, the durable external-envelope evidence record, and pre-existing
 * database envelopes the startup census notes all block minting (typed
 * INVALIDATED, historical data preserved), and an unreadable store
 * directory or census answer fails closed instead of being read as "no
 * evidence".
 */
@RunWith(AndroidJUnit4::class)
class KeecoSecretBoxInstrumentedTest {

    private val aliasSuffix = "secretbox-test"
    private val otherAliasSuffix = "secretbox-alt"

    private fun box(): KeecoSecretBox =
        KeecoSecretBox(KeecoKeystore.open(
            InstrumentationRegistry.getInstrumentation().targetContext,
            aliasSuffix = aliasSuffix
        ))

    private fun otherBox(): KeecoSecretBox =
        KeecoSecretBox(KeecoKeystore.open(
            InstrumentationRegistry.getInstrumentation().targetContext,
            aliasSuffix = otherAliasSuffix
        ))

    private fun cleanup() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        File(context.filesDir, "secure-storage/keeco.trusted.v1.$aliasSuffix")
            .deleteRecursively()
        File(context.filesDir, "secure-storage/keeco.trusted.v1.$otherAliasSuffix")
            .deleteRecursively()
        File(context.cacheDir, "envelope-census").deleteRecursively()
        // Keystore entries are best-effort (envelopes are already gone); the
        // next test's obtainKey(create=true) re-mints its own family slot.
        try {
            val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            keyStore.deleteEntry("keeco.trusted.v1.$aliasSuffix")
            keyStore.deleteEntry("keeco.trusted.v1.$otherAliasSuffix")
        } catch (_: Exception) {
        }
    }

    @Test
    fun sealReturnsSelfContainedEnvelopeWithoutWritingFiles() {
        try {
            val box = box()
            val ref = box.seal("sk-test-1234567890")
            assertTrue("envelope refs are versioned strings", ref.startsWith("ksec1."))
            // No slot/ciphertext file may exist: sealing is pure, the catalog
            // row owns the ciphertext. The ONLY permitted artifacts are the
            // nonsecret owner records — the provisioning record
            // (`keyring.provisioned`) first use writes, and the
            // external-envelope evidence record (`keyring.envelopes`) the
            // seal itself writes — never key material, never ciphertext.
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            val dir = File(context.filesDir, "secure-storage/keeco.trusted.v1.$aliasSuffix")
            val artifacts = if (dir.exists()) dir.listFiles().orEmpty().toList() else emptyList()
            assertTrue(
                "seal wrote no secret file",
                artifacts.none { it.name.endsWith(".bin") }
            )
            assertTrue(
                "only nonsecret owner records may exist",
                artifacts.all { it.name == "keyring.provisioned" || it.name == "keyring.envelopes" }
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

    // ---- AAD-authenticated face (phase 5d enterprise) ---------------------

    /** A crafted raw v2 blob (base64 intact, structure deliberately wrong). */
    private fun v2Ref(vararg bytes: Int): String =
        v2Blob(ByteArray(bytes.size) { bytes[it].toByte() })

    private fun v2Blob(bytes: ByteArray): String =
        "ksec2." + Base64.encodeToString(bytes, Base64.NO_WRAP)

    @Test
    fun aadEnvelopesRoundTripAndWrongRowAadRefuses() {
        try {
            val box = box()
            val ref = box.sealAad("device-key-1234567890", "connection-1")
            assertTrue("aad envelopes are v2", ref.startsWith("ksec2."))
            assertEquals("device-key-1234567890", box.openAad(ref, "connection-1"))
            // The SAME blob against ANOTHER row's aad: the GCM tag must
            // refuse (tag mismatch over the authenticated data), never hand
            // the plaintext to the wrong row.
            val failure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.openAad(ref, "connection-2")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.CORRUPT, failure.kind)
        } finally {
            cleanup()
        }
    }

    @Test
    fun canonicalOwnerAadBindingFitsTheFiniteBoundExactly() {
        try {
            val box = box()
            // The shared enterprise owner's WIDEST row binding: the 40-char
            // domain prefix + `cloud:` + the shared tenantReference's full
            // 256 ASCII chars = 302 chars/bytes. The finite native bound must
            // COVER the complete canonical value — a 256 cap would reject
            // valid owner rows instead of protecting anything.
            val tenant = "t".repeat(256)
            val canonical = "identity_outbound_target_credentials:v1:cloud:$tenant"
            assertEquals(302, canonical.length)
            val ref = box.sealAad("outbound-device-key-material", canonical)
            assertEquals("outbound-device-key-material", box.openAad(ref, canonical))
            assertTrue(box.sealedByActiveKey(ref, canonical))
            // One char beyond the canonical maximum stays refused: the bound
            // is finite, merely COMPLETE rather than narrow.
            val beyond = "identity_outbound_target_credentials:v1:cloud:${tenant}x"
            assertEquals(303, beyond.length)
            val failure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.sealAad("x", beyond)
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.REFUSED, failure.kind)
        } finally {
            cleanup()
        }
    }

    @Test
    fun legacyEnvelopeIsRefusedForAadOpenAndNeverCountsActive() {
        try {
            val box = box()
            val legacy = box.seal("legacy-no-binding")
            val failure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.openAad(legacy, "connection-1")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.REFUSED, failure.kind)
            // A v1 ref carries no aad binding, so it can never claim to be
            // already under the active key — the owner must re-seal it.
            assertFalse(box.sealedByActiveKey(legacy, "connection-1"))
        } finally {
            cleanup()
        }
    }

    @Test
    fun sealedByActiveKeyAuthenticatesTagAndAadNotTheHeader() {
        try {
            val box = box()
            val ref = box.sealAad("device-key-1234567890", "connection-1")
            assertTrue(box.sealedByActiveKey(ref, "connection-1"))
            // THE concrete regression: the envelope header still names the
            // ACTIVE slot, so an alias comparison would say true — but the
            // aad is another row's. Only tag+AAD authentication answers.
            assertFalse(box.sealedByActiveKey(ref, "connection-2"))
            // A tampered tail (inside the ciphertext/tag region, away from
            // the alias header) must also answer false, not true.
            val flipAt = ref.length - 8
            val tampered = ref.substring(0, flipAt) +
                (if (ref[flipAt] == 'A') 'B' else 'A') +
                ref.substring(flipAt + 1)
            assertTrue("tamper must actually change the envelope", tampered != ref)
            assertFalse(box.sealedByActiveKey(tampered, "connection-1"))
        } finally {
            cleanup()
        }
    }

    @Test
    fun activeKeyIdReportsReadinessNotMereAliasMetadata() {
        try {
            val box = box()
            val id = box.activeKeyId()
            assertEquals("stable 16-hex-char slot id", 16, id.length)
            assertEquals("stable across asks", id, box.activeKeyId())
            // Remove the actual key entry while the alias still exists: the
            // id must become UNREPORTABLE (typed INVALIDATED), because alias
            // metadata alone is not a usable keyring.
            KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
                .deleteEntry("keeco.trusted.v1.$aliasSuffix")
            val failure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.activeKeyId()
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, failure.kind)
        } finally {
            cleanup()
        }
    }

    @Test
    fun lostKeyringFailsClosedAcrossSealSetReadinessAndReopen() {
        try {
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            val box = box()
            box.activeKeyId() // first use provisions + durably records ownership
            // The keyring is genuinely usable before the loss.
            val ref = box.sealAad("device-key-1234567890", "connection-1")
            KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
                .deleteEntry("keeco.trusted.v1.$aliasSuffix")
            // EVERY key-creating path must answer the typed loss failure —
            // never mint replacement material under the unchanged identity,
            // which would orphan every envelope sealed so far.
            val readiness = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.activeKeyId()
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, readiness.kind)
            val aadSeal = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.sealAad("fresh-device-key-1234", "connection-2")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, aadSeal.kind)
            val v1Seal = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.seal("fresh-provider-key-1234")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, v1Seal.kind)
            // The old slot-set path (same v1 encryption helper) is gated too.
            val slotWrite = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                KeecoKeystore.open(context, aliasSuffix = aliasSuffix)
                    .set("model-credential-after-loss", "value")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, slotWrite.kind)
            // The loss is DURABLE owner state, not an in-memory flag: a
            // fresh store instance over the same app directory still refuses.
            val reopened = box()
            val reopenedReadiness = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                reopened.activeKeyId()
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, reopenedReadiness.kind)
            // And nothing above silently re-minted a replacement entry.
            val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            assertFalse(keyStore.containsAlias("keeco.trusted.v1.$aliasSuffix"))
            // The already-sealed envelope reports the honest IRREVERSIBLE
            // loss — it must never decrypt under replacement material that
            // merely reuses the alias.
            val openFailure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.openAad(ref, "connection-1")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, openFailure.kind)
        } finally {
            cleanup()
        }
    }

    @Test
    fun legacyKeyringWithoutProvisionRecordIsPreservedNotReminted() {
        try {
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            val box = box()
            val id = box.activeKeyId()
            val before = box.sealAad("legacy-bound-key-1234567", "connection-1")
            // Simulate a pre-record installation: the key (and its
            // ciphertext) predate the provisioning record. A legacy keyring
            // must KEEP WORKING — the existing key is preserved, the record
            // backfilled, nothing re-minted, migrated, or deleted.
            val marker = File(
                context.filesDir,
                "secure-storage/keeco.trusted.v1.$aliasSuffix/keyring.provisioned"
            )
            assertTrue("first use records the provision durably", marker.exists())
            assertTrue(marker.delete())
            assertEquals("legacy key keeps its identity", id, box.activeKeyId())
            assertTrue("record backfilled, never left ambiguous", marker.exists())
            // The envelope sealed BEFORE the record was removed still opens:
            // preservation covers real ciphertext, not just the alias.
            assertEquals("legacy-bound-key-1234567", box.openAad(before, "connection-1"))
            val after = box.sealAad("sealed-after-backfill-1234", "connection-2")
            assertEquals("sealed-after-backfill-1234", box.openAad(after, "connection-2"))
        } finally {
            cleanup()
        }
    }

    // ---- historical ciphertext is not a fresh install ----------------------
    //
    // The R21 regression: "no provision record + no key" used to mint
    // unconditionally. But absent record + absent key with HISTORICAL
    // ciphertext (restored slot files, or envelopes the caller stored in its
    // own database — evidenced by the durable record the seal faces write)
    // is a legacy keyring whose loss is already irreversible, and minting
    // would orphan that data silently under an "honest" new identity.

    @Test
    fun historicalSlotCiphertextBlocksFreshInstallMinting() {
        try {
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            // Restored app data of a pre-record installation: the slot
            // ciphertext came back, the keystore entry did not (keys are
            // never backed up). No provision record exists either.
            val dir = File(context.filesDir, "secure-storage/keeco.trusted.v1.$aliasSuffix")
            assertTrue(dir.mkdirs())
            val restored = File(dir, "model-credential-restored.bin")
            restored.writeBytes(ByteArray(24))
            val box = box()
            val readiness = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.activeKeyId()
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, readiness.kind)
            // Every key-creating path shares the gate — none may mint.
            val v1Seal = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.seal("replacement-credential-1")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, v1Seal.kind)
            val aadSeal = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.sealAad("replacement-device-key", "connection-1")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, aadSeal.kind)
            // No replacement entry was minted under the unchanged alias, and
            // the historical ciphertext is preserved untouched.
            val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            assertFalse(keyStore.containsAlias("keeco.trusted.v1.$aliasSuffix"))
            assertTrue("historical ciphertext preserved", restored.exists())
        } finally {
            cleanup()
        }
    }

    @Test
    fun externalEnvelopeEvidenceBlocksMintingWhenRecordAndKeyAreGone() {
        try {
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            val box = box()
            // A provisioned keyring hands an envelope to the caller's own
            // database — the seal durably records that external ciphertext
            // exists.
            val ref = box.sealAad("device-key-1234567890", "connection-1")
            assertEquals("device-key-1234567890", box.openAad(ref, "connection-1"))
            // The pre-record loss state: the provision record AND the
            // keystore entry are gone, but the caller's stored envelope (and
            // its durable evidence record) survived — restored data on a
            // device whose keystore did not come along.
            KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
                .deleteEntry("keeco.trusted.v1.$aliasSuffix")
            val marker = File(
                context.filesDir,
                "secure-storage/keeco.trusted.v1.$aliasSuffix/keyring.provisioned"
            )
            assertTrue("first use recorded the provision", marker.exists())
            assertTrue(marker.delete())
            val readiness = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.activeKeyId()
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, readiness.kind)
            // No silent re-mint under the unchanged identity...
            val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            assertFalse(keyStore.containsAlias("keeco.trusted.v1.$aliasSuffix"))
            // ...and the surviving envelope reports the IRREVERSIBLE loss,
            // never a fake read under replacement material.
            val openFailure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box.openAad(ref, "connection-1")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, openFailure.kind)
        } finally {
            cleanup()
        }
    }

    @Test
    fun unreadableStoreDirectoryFailsClosedInsteadOfMinting() {
        try {
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            // A non-directory at the store path makes the ciphertext-evidence
            // scan unreadable: provisioning must fail closed UNAVAILABLE —
            // an unreadable answer is never "no evidence", and minting over
            // ambiguous owner state would risk orphaning real ciphertext.
            val dir = File(context.filesDir, "secure-storage/keeco.trusted.v1.$aliasSuffix")
            dir.parentFile?.mkdirs()
            assertTrue(dir.createNewFile()) // a FILE where the directory belongs
            val failure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                box().activeKeyId()
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.UNAVAILABLE, failure.kind)
            val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            assertFalse(keyStore.containsAlias("keeco.trusted.v1.$aliasSuffix"))
        } finally {
            cleanup()
        }
    }

    @Test
    fun malformedV2BlobsFailTypedCorruptBeforeAnyIndexing() {
        try {
            val box = box()
            val alias = "keeco.trusted.v1.$aliasSuffix"
            val aliasBytes = alias.toByteArray(Charsets.US_ASCII)
            // Every structurally-broken shape that used to reach an
            // unguarded index: empty, < minimum 6 bytes, wrong version,
            // zero alias length, alias present but the nonceLen byte absent
            // (size exactly 5+aliasLen), a non-12 nonce length, and a
            // ciphertext shorter than one GCM tag.
            // Blob fixtures as byte arrays end-to-end (an IntArray cannot be
            // concatenated with the alias's ByteArray in Kotlin); every
            // malformed shape keeps its exact bytes: version 2 header + alias
            // length + alias, then the deliberate structural break.
            val header = byteArrayOf(0, 0, 0, 2, aliasBytes.size.toByte()) + aliasBytes
            val missingNonceLen = header
            val nonceLenWrong = header + byteArrayOf(11) + ByteArray(11) + ByteArray(16)
            val tagTooShort = header + byteArrayOf(12) + ByteArray(12) + ByteArray(15)
            val malformed = listOf(
                v2Blob(ByteArray(0)),
                v2Ref(0, 0, 0, 2, 4, 't'.code, 'e'.code, 's'.code, 't'.code),
                v2Ref(0, 0, 0, 3, 4, 't'.code, 'e'.code, 's'.code, 't'.code, 0),
                v2Ref(0, 0, 0, 2, 0, 0),
                v2Blob(missingNonceLen),
                v2Blob(nonceLenWrong),
                v2Blob(tagTooShort)
            )
            for (ref in malformed) {
                val openFailure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                    box.openAad(ref, "connection-1")
                }
                assertEquals("open refuses malformed input typed", KeecoKeystore.KeystoreFailure.Kind.CORRUPT, openFailure.kind)
                val gateFailure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                    box.sealedByActiveKey(ref, "connection-1")
                }
                assertEquals("gate refuses malformed input typed", KeecoKeystore.KeystoreFailure.Kind.CORRUPT, gateFailure.kind)
            }
        } finally {
            cleanup()
        }
    }

    @Test
    fun keyringFamilyIsPerStoreInstanceWithNoProductionFallback() {
        try {
            val box = box()
            val other = otherBox()
            val ref = box.sealAad("device-key-1234567890", "connection-1")
            // An envelope of family A never opens — and never claims to be
            // active — under family B's store: ring membership is judged
            // against THIS instance's alias, so no scoped test store falls
            // back to the production alias (or any other family) either.
            val openFailure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                other.openAad(ref, "connection-1")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.CORRUPT, openFailure.kind)
            val gateFailure = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                other.sealedByActiveKey(ref, "connection-1")
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.CORRUPT, gateFailure.kind)
            // Slot ids are per-family identifiers (never key material).
            assertFalse(box.activeKeyId() == other.activeKeyId())
        } finally {
            cleanup()
        }
    }

    // ---- legacy database envelope census (R23) ------------------------------
    //
    // The gap this closes: `keyring.envelopes` is written by NEW seal calls,
    // so a database created before that record can hold `ksec1.`/`ksec2.`
    // envelopes in its owner columns while the store shows no evidence — and
    // the provisioning gate would mint a replacement over that ciphertext.
    // The host composition runs the census through the SAME exclusive binding
    // and notes what it finds; these tests pin the census itself and the
    // gate outcomes for the noted pre-existing evidence. Every test closes
    // its bindings in `finally` BEFORE cleanup() removes their files (a live
    // registry claim must never have its file deleted underneath it).

    /** Faithful owner shapes for the three credential-persisting tables. */
    private val ownerDdl = """
        CREATE TABLE identity_account_connections (
            id TEXT PRIMARY KEY,
            account_label TEXT,
            revocation_secret TEXT
        );
        CREATE TABLE identity_outbound_target_credentials (
            target_scope TEXT PRIMARY KEY,
            base_url TEXT,
            device_key TEXT NOT NULL
        );
        CREATE TABLE model_catalog_entries (
            id TEXT PRIMARY KEY,
            entity TEXT NOT NULL CHECK (entity IN ('provider','model','route','grant','protocol_check')),
            record TEXT NOT NULL CHECK (json_valid(record)),
            deleted INTEGER NOT NULL DEFAULT 0
        );
    """.trimIndent()

    /** A syntactically real envelope shape carrying NO secret (random zero bytes). */
    private fun fakeEnvelope(version: String): String =
        "$version." + Base64.encodeToString(ByteArray(48), Base64.NO_WRAP)

    private class CensusDb(val binding: KeecoSqliteBinding, val file: File)

    private fun censusDir(): File =
        File(
            InstrumentationRegistry.getInstrumentation().targetContext.cacheDir,
            "envelope-census"
        ).apply { mkdirs() }

    /** Opens a fresh temp database through the REAL exclusive binding. */
    private fun censusDb(track: MutableList<KeecoSqliteBinding>, name: String, ddl: String = ownerDdl): CensusDb {
        val file = File(censusDir(), "$name.sqlite")
        file.delete()
        val binding = KeecoSqliteBinding.open(file)
        track.add(binding)
        if (ddl.isNotEmpty()) binding.executeScript(ddl)
        return CensusDb(binding, file)
    }

    /** Closes every tracked binding (idempotent) so cleanup may delete files. */
    private fun closeAll(track: List<KeecoSqliteBinding>) {
        for (binding in track) {
            try {
                binding.close()
            } catch (_: Exception) {
            }
        }
    }

    @Test
    fun freshAndNonCredentialDatabasesAreNotEnvelopeEvidence() {
        val track = mutableListOf<KeecoSqliteBinding>()
        try {
            // A brand-new database (no owner tables yet — a clean first
            // install) is NOT evidence: bootstrap must keep working.
            val empty = censusDb(track, name = "fresh", ddl = "")
            assertFalse("empty database is not evidence", KeecoLegacyEnvelopeCensus.survey(empty.binding))
            // Owner tables whose ONLY ksec-shaped text sits in NON-credential
            // places — a connection label, an outbound base_url, a model
            // entity's free-text record — are not evidence either: user text
            // that happens to start ksec never becomes credential evidence.
            val db = censusDb(track, name = "non-credential")
            db.binding.execute(
                "INSERT INTO identity_account_connections (id, account_label, revocation_secret) VALUES (?, ?, ?)",
                listOf("conn-1", "ksec1.user-typed-label", null)
            )
            db.binding.execute(
                "INSERT INTO identity_outbound_target_credentials (target_scope, base_url, device_key) VALUES (?, ?, ?)",
                listOf("scope-1", "ksec2.https-somewhere-not-a-secret", "plain-device-key-not-a-ref")
            )
            db.binding.execute(
                "INSERT INTO model_catalog_entries (id, entity, record, deleted) VALUES (?, ?, ?, ?)",
                listOf("model-1", "model", """{"displayName":"ksec2.user free text"}""", 0L)
            )
            assertFalse(
                "non-credential ksec-shaped text is not evidence",
                KeecoLegacyEnvelopeCensus.survey(db.binding)
            )
            // ...and such a database still allows a normal first provision.
            assertEquals(16, box().activeKeyId().length)
        } finally {
            closeAll(track)
            cleanup()
        }
    }

    @Test
    fun censusSeesEachOwnerSourceInIsolationIncludingWalCommittedEvidence() {
        val track = mutableListOf<KeecoSqliteBinding>()
        try {
            // survey() returns at the FIRST matching source, so each owner
            // column is pinned in its OWN database: outbound device_key...
            val outbound = censusDb(track, name = "iso-outbound")
            outbound.binding.execute(
                "INSERT INTO identity_outbound_target_credentials (target_scope, base_url, device_key) VALUES (?, ?, ?)",
                listOf("scope-1", null, fakeEnvelope("ksec2"))
            )
            assertTrue("outbound device_key alone is evidence", KeecoLegacyEnvelopeCensus.survey(outbound.binding))
            // ...account-connection revocation_secret...
            val connections = censusDb(track, name = "iso-connections")
            connections.binding.execute(
                "INSERT INTO identity_account_connections (id, account_label, revocation_secret) VALUES (?, ?, ?)",
                listOf("conn-1", null, fakeEnvelope("ksec1"))
            )
            assertTrue(
                "revocation_secret alone is evidence",
                KeecoLegacyEnvelopeCensus.survey(connections.binding)
            )
            // ...a live provider credentialRef...
            val live = censusDb(track, name = "iso-provider-live")
            live.binding.execute(
                "INSERT INTO model_catalog_entries (id, entity, record, deleted) VALUES (?, ?, ?, ?)",
                listOf("provider-1", "provider", """{"credentialRef":"${fakeEnvelope("ksec2")}"}""", 0L)
            )
            assertTrue("live provider credentialRef alone is evidence", KeecoLegacyEnvelopeCensus.survey(live.binding))
            // ...and a SOFT-DELETED provider row — deleted rows still carry
            // ciphertext a mint would orphan.
            val soft = censusDb(track, name = "iso-provider-deleted")
            soft.binding.execute(
                "INSERT INTO model_catalog_entries (id, entity, record, deleted) VALUES (?, ?, ?, ?)",
                listOf("provider-2", "provider", """{"credentialRef":"${fakeEnvelope("ksec1")}"}""", 1L)
            )
            assertTrue(
                "soft-deleted provider credentialRef alone is evidence",
                KeecoLegacyEnvelopeCensus.survey(soft.binding)
            )
            // WAL visibility in the production arrangement: the evidence is
            // committed in WAL mode and read through the SAME exclusive
            // binding — no second connection, no checkpoint.
            val wal = censusDb(track, name = "iso-wal")
            val mode = wal.binding.execute("PRAGMA journal_mode = WAL", emptyList())
            assertEquals("wal", mode.rows.single()["journal_mode"])
            wal.binding.execute(
                "INSERT INTO identity_outbound_target_credentials (target_scope, base_url, device_key) VALUES (?, ?, ?)",
                listOf("scope-1", null, fakeEnvelope("ksec2"))
            )
            assertTrue("fixture really runs in WAL mode", File(wal.binding.path + "-wal").exists())
            assertTrue(
                "census reads WAL-committed evidence through the same exclusive binding",
                KeecoLegacyEnvelopeCensus.survey(wal.binding)
            )
        } finally {
            closeAll(track)
            cleanup()
        }
    }

    @Test
    fun legacyDatabaseEnvelopesAreNotedAndBlockMintingWhenKeyIsGone() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val track = mutableListOf<KeecoSqliteBinding>()
        try {
            // A genuinely provisioned keyring seals a REAL envelope the
            // caller then stores in its own database.
            val box = box()
            box.activeKeyId() // first use provisions + records the marker
            val sealed = box.sealAad("device-key-1234567890", "connection-1")
            assertEquals("genuinely usable before the loss", "device-key-1234567890", box.openAad(sealed, "connection-1"))
            val db = censusDb(track, name = "legacy-loss")
            db.binding.execute(
                "INSERT INTO identity_outbound_target_credentials (target_scope, base_url, device_key) VALUES (?, ?, ?)",
                listOf("scope-1", null, sealed)
            )
            // The pre-evidence loss state: the keystore entry (never backed
            // up) AND BOTH nonsecret records are gone — ONLY the caller's
            // database still proves this keyring ever sealed anything.
            KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
                .deleteEntry("keeco.trusted.v1.$aliasSuffix")
            assertTrue(
                File(context.filesDir, "secure-storage/keeco.trusted.v1.$aliasSuffix/keyring.provisioned").delete()
            )
            assertTrue(
                File(context.filesDir, "secure-storage/keeco.trusted.v1.$aliasSuffix/keyring.envelopes").delete()
            )
            // Reopen BOTH the database and the store: fresh instances, no
            // in-memory state from before the loss.
            db.binding.close()
            val reopenedDb = KeecoSqliteBinding.open(db.file)
            track.add(reopenedDb)
            val reopened = box()
            assertTrue("census finds the pre-existing envelope", KeecoLegacyEnvelopeCensus.survey(reopenedDb))
            // Exactly what the host composition does with a positive census.
            KeecoKeystore.open(context, aliasSuffix = aliasSuffix)
                .notePreexistingEnvelopeEvidence()
            val readiness = assertThrows(KeecoKeystore.KeystoreFailure::class.java) {
                reopened.activeKeyId()
            }
            assertEquals(KeecoKeystore.KeystoreFailure.Kind.INVALIDATED, readiness.kind)
            val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            assertFalse("no replacement entry was minted", keyStore.containsAlias("keeco.trusted.v1.$aliasSuffix"))
            // The stored envelope ref is preserved BYTE-EXACT — ciphertext
            // untouched, no migration, no reset — and the durable evidence
            // record exists again after the note.
            val storedRef = reopenedDb.execute(
                "SELECT device_key AS ref FROM identity_outbound_target_credentials",
                emptyList()
            ).rows.single()["ref"]
            assertEquals("stored envelope ref unchanged", sealed, storedRef)
            assertTrue(
                File(context.filesDir, "secure-storage/keeco.trusted.v1.$aliasSuffix/keyring.envelopes").exists()
            )
        } finally {
            closeAll(track)
            cleanup()
        }
    }

    @Test
    fun legacyDatabaseEnvelopeWithIntactKeyIsPreservedAndUsable() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val track = mutableListOf<KeecoSqliteBinding>()
        try {
            // A provisioned keyring with a REAL envelope stored by the caller.
            val box = box()
            val id = box.activeKeyId()
            val sealed = box.sealAad("legacy-bound-key-1234567", "connection-1")
            val db = censusDb(track, name = "legacy-intact")
            db.binding.execute(
                "INSERT INTO identity_outbound_target_credentials (target_scope, base_url, device_key) VALUES (?, ?, ?)",
                listOf("scope-1", null, sealed)
            )
            // BOTH records removed: the key predates marker AND evidence
            // (e.g. an upgrade from before either record existed).
            val marker = File(
                context.filesDir,
                "secure-storage/keeco.trusted.v1.$aliasSuffix/keyring.provisioned"
            )
            assertTrue(marker.delete())
            assertTrue(
                File(context.filesDir, "secure-storage/keeco.trusted.v1.$aliasSuffix/keyring.envelopes").delete()
            )
            // Reopen BOTH the database and the store, then census + note:
            val db2 = run {
                db.binding.close()
                val reopened = KeecoSqliteBinding.open(db.file)
                track.add(reopened)
                reopened
            }
            val reopened = box()
            assertTrue(KeecoLegacyEnvelopeCensus.survey(db2))
            KeecoKeystore.open(context, aliasSuffix = aliasSuffix)
                .notePreexistingEnvelopeEvidence()
            // The intact legacy key KEEPS its identity, the marker is
            // backfilled, the previously sealed envelope still opens, and
            // the caller's stored ref is byte-exact unchanged.
            assertEquals("legacy key keeps its identity", id, reopened.activeKeyId())
            assertTrue("record backfilled", marker.exists())
            assertEquals("legacy-bound-key-1234567", reopened.openAad(sealed, "connection-1"))
            val storedRef = db2.execute(
                "SELECT device_key AS ref FROM identity_outbound_target_credentials",
                emptyList()
            ).rows.single()["ref"]
            assertEquals("stored envelope ref unchanged", sealed, storedRef)
        } finally {
            closeAll(track)
            cleanup()
        }
    }

    @Test
    fun censusFailsClosedOnUnknownOrUnreadableEvidence() {
        val track = mutableListOf<KeecoSqliteBinding>()
        try {
            // A KNOWN owner name present as a VIEW is unknown schema state,
            // not an absent table: the census must refuse rather than answer
            // "fresh install" over possibly-hidden ciphertext. The production
            // tokenizer rightly REFUSES view bodies, so the malformed fixture
            // is created through a TEST-ONLY bundled connection BEFORE the
            // exclusive binding adopts the file — no tokenizer weakening.
            val viewFile = File(censusDir(), "owner-view.sqlite")
            viewFile.delete()
            val raw = BundledSQLiteDriver().open(
                viewFile.absolutePath,
                SQLITE_OPEN_READWRITE or SQLITE_OPEN_CREATE or SQLITE_OPEN_FULLMUTEX
            )
            try {
                val statement = raw.prepare(
                    "CREATE VIEW identity_outbound_target_credentials AS SELECT 1 AS device_key;"
                )
                try {
                    statement.step()
                } finally {
                    statement.close()
                }
            } finally {
                raw.close()
            }
            val viewBinding = KeecoSqliteBinding.open(viewFile)
            track.add(viewBinding)
            val viewFailure = assertThrows(KeecoLegacyEnvelopeCensus.CensusFailure::class.java) {
                KeecoLegacyEnvelopeCensus.survey(viewBinding)
            }
            assertEquals("envelope_census_refused", viewFailure.code)
            // A table that exists but cannot be surveyed (an older/unknown
            // column layout) is ambiguous: never a false healthy "no evidence".
            val broken = censusDb(
                track,
                name = "owner-older-schema",
                ddl = "CREATE TABLE identity_outbound_target_credentials (target_scope TEXT PRIMARY KEY);"
            )
            val probeFailure = assertThrows(KeecoLegacyEnvelopeCensus.CensusFailure::class.java) {
                KeecoLegacyEnvelopeCensus.survey(broken.binding)
            }
            assertEquals("envelope_census_failed", probeFailure.code)
            // A genuine read failure — a closed binding — also fails closed
            // instead of answering a healthy "no evidence".
            val closed = censusDb(track, name = "closed-binding", ddl = "")
            closed.binding.close()
            val closedFailure = assertThrows(KeecoLegacyEnvelopeCensus.CensusFailure::class.java) {
                KeecoLegacyEnvelopeCensus.survey(closed.binding)
            }
            assertEquals("envelope_census_failed", closedFailure.code)
        } finally {
            closeAll(track)
            cleanup()
        }
    }
}
