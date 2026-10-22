package ac.cn.tlaic.keeco

import ac.cn.tlaic.keeco.trusted.TrustedHostHolder
import ac.cn.tlaic.keeco.trusted.TrustedWire
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * JVM tests for the named-channel envelope catalog — failure codes mirror
 * the SHARED native-bridge vocabulary (src/native-bridge.ts), and
 * host.describe capabilities are truthful against the real trusted-host
 * readiness (NOT_READY on a bare JVM, so nothing runtime-dependent is
 * claimed true).
 *
 * Since phase 5a (2026-10-23) `handleMessage` answers through an async
 * reply callback (the trusted-account operations settle on the engine's
 * serialized queue); every test here drives the callback synchronously where
 * the operation is synchronous, and the account tests assert the honest
 * refusal ladder a bare JVM produces: catalog + payload validation first,
 * then the not-ready/unheld typed unavailability — never a fabricated
 * account result.
 */
class KeecoNativeBridgeTest {

    private fun envelope(key: String, operation: String, payload: Any? = null): String =
        TrustedWire.write(
            linkedMapOf(
                "kind" to "request",
                "protocol" to linkedMapOf("major" to 1L, "minor" to 1L),
                "key" to key,
                "operation" to operation,
                "payload" to payload
            )
        )

    /** Runs one request and returns its (eventually delivered) envelope. */
    private fun exchange(raw: String): String {
        var answered: String? = null
        KeecoNativeBridge.handleMessage(raw) { response -> answered = response }
        return answered ?: error("the bridge never answered")
    }

    private fun failureCode(raw: String): String {
        val response = TrustedWire.parse(raw) as Map<*, *>
        assertEquals("failure", response["kind"])
        return (response["failure"] as Map<*, *>)["code"] as String
    }

    @Test
    fun describeAnswersTruthfulCapabilities() {
        val response = TrustedWire.parse(
            exchange(envelope("nb-0123abcd", "host.describe"))
        ) as Map<*, *>
        assertEquals("result", response["kind"])
        assertEquals("nb-0123abcd", response["key"])
        val result = response["result"] as Map<*, *>
        @Suppress("UNCHECKED_CAST")
        val capabilities = result["capabilities"] as Map<String, Any?>
        // On a bare JVM the trusted host never reached READY: nothing
        // runtime-dependent may be claimed true.
        val ready = TrustedHostHolder.currentReadiness() ==
            TrustedHostHolder.Readiness.READY
        assertEquals(ready, capabilities["verified_mobile_runtime"])
        assertEquals(ready, capabilities["local_sqlite"])
        assertEquals(ready, capabilities["os_secure_storage"])
        // local_execution is FALSE by design: identity-only QuickJS realm.
        assertEquals(false, capabilities["local_execution"])
        assertEquals(false, capabilities["private_files"])
        assertEquals(false, capabilities["offline_pending_queue"])
    }

    @Test
    fun eventsIsHonestlyUnavailable() {
        val response = TrustedWire.parse(
            exchange(envelope("nb-0123abcd", "host.events"))
        ) as Map<*, *>
        assertEquals("failure", response["kind"])
        assertEquals("nb-0123abcd", response["key"])
        val failure = response["failure"] as Map<*, *>
        assertEquals("mobile_bridge_operation_unavailable", failure["code"])
    }

    @Test
    fun eventsPayloadShapeIsEnforced() {
        assertEquals(
            "mobile_bridge_malformed_envelope",
            failureCode(exchange(envelope("nb-0123abcd", "host.events", mapOf("topic" to ""))))
        )
        assertEquals(
            "mobile_bridge_malformed_envelope",
            failureCode(
                exchange(envelope("nb-0123abcd", "host.events", mapOf("topic" to "a", "extra" to 1)))
            )
        )
        assertEquals(
            "mobile_bridge_operation_unavailable",
            failureCode(exchange(envelope("nb-0123abcd", "host.events", mapOf("topic" to "chat"))))
        )
    }

    @Test
    fun afterCursorGrammarIsShared() {
        val withCursor = TrustedWire.write(
            linkedMapOf(
                "kind" to "request",
                "protocol" to linkedMapOf("major" to 1L, "minor" to 1L),
                "key" to "nb-0123abcd",
                "operation" to "host.events",
                "payload" to null,
                "afterCursor" to "valid-cursor_1"
            )
        )
        assertEquals(
            "mobile_bridge_operation_unavailable",
            failureCode(exchange(withCursor))
        )
        val badCursor = TrustedWire.write(
            linkedMapOf(
                "kind" to "request",
                "protocol" to linkedMapOf("major" to 1L, "minor" to 1L),
                "key" to "nb-0123abcd",
                "operation" to "host.events",
                "payload" to null,
                "afterCursor" to "bad cursor!"
            )
        )
        assertEquals(
            "mobile_bridge_cursor_invalid",
            failureCode(exchange(badCursor))
        )
    }

    @Test
    fun malformedKeysAreRefusedWithTypedCode() {
        val badKey = TrustedWire.parse(
            exchange(envelope("not-a-key", "host.describe"))
        ) as Map<*, *>
        assertEquals("failure", badKey["kind"])
        assertEquals(null, badKey["key"])
        assertEquals("mobile_bridge_malformed_envelope", (badKey["failure"] as Map<*, *>)["code"])

        val payloadViolation = TrustedWire.parse(
            exchange(envelope("nb-0123abcd", "host.describe", mapOf("x" to 1)))
        ) as Map<*, *>
        assertEquals("mobile_bridge_malformed_envelope", (payloadViolation["failure"] as Map<*, *>)["code"])
    }

    @Test
    fun unknownOperationUsesTheSharedCode() {
        val unknownOp = TrustedWire.parse(
            exchange(envelope("nb-0123abcd", "sql.query"))
        ) as Map<*, *>
        assertEquals("mobile_bridge_unknown_operation", (unknownOp["failure"] as Map<*, *>)["code"])
        assertEquals("nb-0123abcd", unknownOp["key"])
    }

    @Test
    fun protocolMismatchUsesTheSharedCode() {
        val mismatch = TrustedWire.write(
            linkedMapOf(
                "kind" to "request",
                "protocol" to linkedMapOf("major" to 99L, "minor" to 0L),
                "key" to "nb-0123abcd",
                "operation" to "host.describe",
                "payload" to null
            )
        )
        assertEquals(
            "mobile_bridge_protocol_incompatible",
            failureCode(exchange(mismatch))
        )
    }

    @Test
    fun oversizedEnvelopeUsesTheSharedCode() {
        val huge = envelope("nb-0123abcd", "host.describe") + " ".repeat(256 * 1024)
        assertEquals(
            "mobile_bridge_envelope_too_large",
            failureCode(exchange(huge))
        )
    }

    // -- phase 5a: trusted-account operations ------------------------------

    @Test
    fun accountCurrentPayloadMustBeNull() {
        assertEquals(
            "mobile_bridge_malformed_envelope",
            failureCode(exchange(envelope("nb-0123abcd", "account.current", mapOf("x" to 1))))
        )
    }

    @Test
    fun accountBootstrapPayloadAcceptsOnlyBoundedUserAgent() {
        // On a bare JVM the host is NOT_READY: a well-formed payload answers
        // the honest typed unavailability, a malformed one the malformed
        // code — the ladder order is part of the contract.
        assertEquals(
            "mobile_bridge_malformed_envelope",
            failureCode(exchange(envelope("nb-0123abcd", "account.bootstrap", mapOf("other" to 1))))
        )
        assertEquals(
            "mobile_bridge_malformed_envelope",
            failureCode(
                exchange(envelope("nb-0123abcd", "account.bootstrap", mapOf("userAgent" to "x".repeat(257))))
            )
        )
        val honest = exchange(envelope("nb-0123abcd", "account.bootstrap", mapOf("userAgent" to "jvm-test")))
        if (TrustedHostHolder.currentReadiness() != TrustedHostHolder.Readiness.READY) {
            assertEquals("mobile_bridge_operation_unavailable", failureCode(honest))
        } else {
            // A READY host (an instrumented run reusing this class) must
            // answer a RESULT envelope carrying the sanitized account view.
            val response = TrustedWire.parse(honest) as Map<*, *>
            assertEquals("result", response["kind"])
            val view = response["result"] as Map<*, *>
            assertTrue((view["accountId"] as? String)?.isNotEmpty() == true)
        }
    }

    @Test
    fun accountOperationsRefuseHonestlyWithoutALiveHost() {
        if (TrustedHostHolder.currentReadiness() == TrustedHostHolder.Readiness.READY) return
        assertEquals(
            "mobile_bridge_operation_unavailable",
            failureCode(exchange(envelope("nb-0123abcd", "account.current")))
        )
        assertEquals(
            "mobile_bridge_operation_unavailable",
            failureCode(exchange(envelope("nb-0123abcd", "account.bootstrap")))
        )
    }
}
