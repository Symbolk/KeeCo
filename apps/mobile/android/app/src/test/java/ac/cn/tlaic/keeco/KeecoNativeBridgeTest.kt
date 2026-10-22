package ac.cn.tlaic.keeco

import ac.cn.tlaic.keeco.trusted.TrustedHostHolder
import ac.cn.tlaic.keeco.trusted.TrustedWire
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * JVM tests for the named-channel envelope catalog — failure codes mirror
 * the SHARED native-bridge vocabulary (src/native-bridge.ts), and
 * host.describe capabilities are truthful against the real trusted-host
 * readiness (NOT_READY on a bare JVM, so nothing runtime-dependent is
 * claimed true).
 */
class KeecoNativeBridgeTest {

    private fun envelope(key: String, operation: String, payload: Any? = null): String =
        TrustedWire.write(
            linkedMapOf(
                "kind" to "request",
                "protocol" to linkedMapOf("major" to 1L, "minor" to 0L),
                "key" to key,
                "operation" to operation,
                "payload" to payload
            )
        )

    private fun failureCode(raw: String): String {
        val response = TrustedWire.parse(raw) as Map<*, *>
        assertEquals("failure", response["kind"])
        return (response["failure"] as Map<*, *>)["code"] as String
    }

    @Test
    fun describeAnswersTruthfulCapabilities() {
        val response = TrustedWire.parse(
            KeecoNativeBridge.handleMessage(envelope("nb-0123abcd", "host.describe"))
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
            KeecoNativeBridge.handleMessage(envelope("nb-0123abcd", "host.events"))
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
            failureCode(KeecoNativeBridge.handleMessage(envelope("nb-0123abcd", "host.events", mapOf("topic" to ""))))
        )
        assertEquals(
            "mobile_bridge_malformed_envelope",
            failureCode(
                KeecoNativeBridge.handleMessage(
                    envelope("nb-0123abcd", "host.events", mapOf("topic" to "a", "extra" to 1))
                )
            )
        )
        assertEquals(
            "mobile_bridge_operation_unavailable",
            failureCode(KeecoNativeBridge.handleMessage(envelope("nb-0123abcd", "host.events", mapOf("topic" to "chat"))))
        )
    }

    @Test
    fun afterCursorGrammarIsShared() {
        val withCursor = TrustedWire.write(
            linkedMapOf(
                "kind" to "request",
                "protocol" to linkedMapOf("major" to 1L, "minor" to 0L),
                "key" to "nb-0123abcd",
                "operation" to "host.events",
                "payload" to null,
                "afterCursor" to "valid-cursor_1"
            )
        )
        assertEquals(
            "mobile_bridge_operation_unavailable",
            failureCode(KeecoNativeBridge.handleMessage(withCursor))
        )
        val badCursor = TrustedWire.write(
            linkedMapOf(
                "kind" to "request",
                "protocol" to linkedMapOf("major" to 1L, "minor" to 0L),
                "key" to "nb-0123abcd",
                "operation" to "host.events",
                "payload" to null,
                "afterCursor" to "bad cursor!"
            )
        )
        assertEquals(
            "mobile_bridge_cursor_invalid",
            failureCode(KeecoNativeBridge.handleMessage(badCursor))
        )
    }

    @Test
    fun malformedKeysAreRefusedWithTypedCode() {
        val badKey = TrustedWire.parse(
            KeecoNativeBridge.handleMessage(envelope("not-a-key", "host.describe"))
        ) as Map<*, *>
        assertEquals("failure", badKey["kind"])
        assertEquals(null, badKey["key"])
        assertEquals("mobile_bridge_malformed_envelope", (badKey["failure"] as Map<*, *>)["code"])

        val payloadViolation = TrustedWire.parse(
            KeecoNativeBridge.handleMessage(envelope("nb-0123abcd", "host.describe", mapOf("x" to 1)))
        ) as Map<*, *>
        assertEquals("mobile_bridge_malformed_envelope", (payloadViolation["failure"] as Map<*, *>)["code"])
    }

    @Test
    fun unknownOperationUsesTheSharedCode() {
        val unknownOp = TrustedWire.parse(
            KeecoNativeBridge.handleMessage(envelope("nb-0123abcd", "sql.query"))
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
            failureCode(KeecoNativeBridge.handleMessage(mismatch))
        )
    }

    @Test
    fun oversizedEnvelopeUsesTheSharedCode() {
        val huge = envelope("nb-0123abcd", "host.describe") + " ".repeat(256 * 1024)
        assertEquals(
            "mobile_bridge_envelope_too_large",
            failureCode(KeecoNativeBridge.handleMessage(huge))
        )
    }
}
