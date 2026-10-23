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
import java.util.concurrent.TimeUnit

/**
 * Instrumented evidence against the REAL QuickJS realm executing the REAL
 * closed trusted bundle (assets/keeco/trusted-identity.js): initialize →
 * account.bootstrap → account.current, portability (a fresh engine over the
 * same database restarts the SAME default account id), lifecycle
 * suspend/resume, close, and the deadline path (queued calls are skipped,
 * waiters resolve with host refusals — never fabricated results).
 *
 * The fixture database lives in the code-cache fixture root, isolated from
 * the daily/default app data; every test releases its host in finally.
 */
@RunWith(AndroidJUnit4::class)
class TrustedEngineInstrumentedTest {

    private fun fixture(name: String): File =
        File(
            InstrumentationRegistry.getInstrumentation().targetContext.codeCacheDir,
            "engine-fixtures/$name"
        )

    /** Isolated keystore alias for the engine's secret box (never production). */
    private val secretAliasSuffix = "engine-test"

    private class Fixture(
        val host: TrustedHost,
        val binding: KeecoSqliteBinding
    )

    /** Deletes the fixture database AND the isolated keystore slots. */
    private fun cleanup(file: File) {
        file.parentFile?.deleteRecursively()
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        File(context.filesDir, "secure-storage/keeco.trusted.v1.$secretAliasSuffix")
            .deleteRecursively()
    }

    /** Opens an isolated engine over a fixture database (NOT the default one). */
    private fun open(file: File): Fixture {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val bundle = context.assets.open("keeco/trusted-identity.js")
            .bufferedReader(Charsets.UTF_8).use { it.readText() }
        val dispatch = context.assets.open("keeco/trusted-dispatch.js")
            .bufferedReader(Charsets.UTF_8).use { it.readText() }
        val binding = KeecoSqliteBinding.open(file)
        val secretBox = KeecoSecretBox(KeecoKeystore.open(context, aliasSuffix = secretAliasSuffix))
        val sink = java.util.concurrent.atomic.AtomicReference<((String, String) -> Unit)?>()
        val engine = TrustedQuickJsEngine.create(bundle, dispatch, binding, secretBox) { callId, json ->
            sink.get()?.invoke(callId, json)
        }
        val host = TrustedHost.adopt(engine)
        sink.set { callId, json -> host.onRawSettlement(callId, json) }
        return Fixture(host, binding)
    }

    private fun bootstrap(host: TrustedHost): Map<*, *> {
        val settlement = host.invoke("account.bootstrap", TrustedWire.write(mapOf("userAgent" to "keeco-test")))
            .get(60, TimeUnit.SECONDS)
        assertTrue("bootstrap failed: ${settlement.failureCode} ${settlement.failureDetail}", settlement.ok)
        return settlement.result as Map<*, *>
    }

    @Test
    fun initializeBootstrapCurrentRoundTrip() {
        val file = fixture("identity.sqlite")
        try {
            val fixture = open(file)
            try {
                fixture.host.initialize().get(60, TimeUnit.SECONDS)
                val account = bootstrap(fixture.host)
                assertNotNull(account["accountId"])
                assertTrue((account["accountId"] as String).isNotEmpty())
                val current = fixture.host.invoke("account.current", "null")
                    .get(60, TimeUnit.SECONDS)
                assertTrue(current.ok)
                assertEquals(account["accountId"], (current.result as Map<*, *>)["accountId"])
                // State: a real engine state string, not a Kotlin invention.
                // Read through the HOST's serialized queue — a direct
                // engine.state() eval interleaving with a queued invoke
                // could consume its pending-value payload slot.
                assertTrue(
                    fixture.host.engineState().get(60, TimeUnit.SECONDS).isNotEmpty()
                )
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            cleanup(file)
        }
    }

    @Test
    fun restartOverTheSameDatabaseKeepsTheSameDefaultAccount() {
        val file = fixture("portable.sqlite")
        try {
            val first = open(file)
            val firstAccount: Map<*, *>
            try {
                first.host.initialize().get(60, TimeUnit.SECONDS)
                firstAccount = bootstrap(first.host)
            } finally {
                first.host.close().get(60, TimeUnit.SECONDS)
            }
            // A truthful close released the raw binding with the engine.
            assertTrue(first.binding.isClosed)
            // A FRESH engine over the SAME file must bootstrap the SAME id —
            // the bundle's portability contract, not a native identity store.
            val second = open(file)
            try {
                second.host.initialize().get(60, TimeUnit.SECONDS)
                val secondAccount = bootstrap(second.host)
                assertEquals(firstAccount["accountId"], secondAccount["accountId"])
            } finally {
                second.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            cleanup(file)
        }
    }

    @Test
    fun deadlineElapsedWhileQueuedSkipsTheCallTruthfully() {
        val file = fixture("deadline.sqlite")
        try {
            val fixture = open(file)
            try {
                fixture.host.initialize().get(60, TimeUnit.SECONDS)
                // An impossible deadline: the call is refused by the host
                // deadline path with a fixed refusal detail, never a
                // fabricated entry result.
                val settlement = fixture.host.invoke(
                    "account.bootstrap",
                    TrustedWire.write(mapOf("userAgent" to "keeco-test")),
                    deadlineMs = 1L
                ).get(60, TimeUnit.SECONDS)
                assertTrue(!settlement.ok)
                assertEquals("trusted_entry_failed", settlement.failureCode)
                assertNotNull(settlement.failureDetail)
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            cleanup(file)
        }
    }

    @Test
    fun suspendResumeAndCloseAreRealLifecycleOps() {
        val file = fixture("lifecycle.sqlite")
        try {
            val fixture = open(file)
            try {
                fixture.host.initialize().get(60, TimeUnit.SECONDS)
                bootstrap(fixture.host)
                fixture.host.suspendHost().get(60, TimeUnit.SECONDS)
                // Suspended admission refuses new entry work honestly.
                val suspended = fixture.host.invoke("account.current", "null").get(60, TimeUnit.SECONDS)
                assertTrue(!suspended.ok)
                assertEquals("trusted_admission_suspended", suspended.failureCode)
                fixture.host.resumeHost().get(60, TimeUnit.SECONDS)
                val resumed = fixture.host.invoke("account.current", "null").get(60, TimeUnit.SECONDS)
                assertTrue(resumed.ok)
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
            // After close, the raw binding is really released.
            val reopened = open(file)
            try {
                reopened.host.initialize().get(60, TimeUnit.SECONDS)
                bootstrap(reopened.host)
            } finally {
                reopened.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            cleanup(file)
        }
    }

    @Test
    fun badPayloadsAreRefusedTyped() {
        val file = fixture("payload.sqlite")
        try {
            val fixture = open(file)
            try {
                fixture.host.initialize().get(60, TimeUnit.SECONDS)
                val settlement = fixture.host.invoke(
                    "account.bootstrap",
                    TrustedWire.write(mapOf("userAgent" to 42))
                ).get(60, TimeUnit.SECONDS)
                assertTrue(!settlement.ok)
                assertEquals("trusted_payload_invalid", settlement.failureCode)
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            cleanup(file)
        }
    }
}
