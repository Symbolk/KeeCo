package ac.cn.tlaic.keeco

import ac.cn.tlaic.keeco.trusted.TrustedHostHolder
import ac.cn.tlaic.keeco.trusted.TrustedWire

/**
 * Native handler for the named KeeCo channel (mobile native-bridge 1.0).
 *
 * This is a structural mirror of the SHARED validator
 * (src/native-bridge.ts validateMobileNativeRequestEnvelope) with the SAME
 * closed failure vocabulary:
 *  - `mobile_bridge_envelope_too_large` past the 256 KiB byte bound;
 *  - `mobile_bridge_malformed_envelope` for shape/key/protocol-object/payload
 *    violations (the shared validator does NOT enforce an exact key count,
 *    so neither does this one);
 *  - `mobile_bridge_protocol_incompatible` on major mismatch;
 *  - `mobile_bridge_unknown_operation` for an operation outside the frozen
 *    catalog — a well-formed envelope we simply do not implement;
 *  - `mobile_bridge_operation_unavailable` for catalogued ops with no real
 *    source in this build (host.events);
 *  - `mobile_bridge_cursor_invalid` for a malformed afterCursor.
 *
 * Catalog:
 *  - `host.describe`: truthful capabilities of THIS build, derived from the
 *    REAL trusted-host readiness — nothing is true before the application
 *    bootstrap has actually completed, and `local_execution` stays false
 *    (the QuickJS engine hosts IDENTITY only, never model execution);
 *  - `host.events`: honestly unavailable until a real event source is wired
 *    — never a fake stream. Payload null or {topic: 1..128}; afterCursor,
 *    when present, must match the shared cursor grammar.
 */
object KeecoNativeBridge {

    private const val PROTOCOL_MAJOR = 1L
    private const val PROTOCOL_MINOR = 0L
    private const val MAX_ENVELOPE_BYTES = 256 * 1024
    private val KEY_PATTERN = Regex("^nb-[0-9a-f]{8,64}$")
    private val CURSOR_PATTERN = Regex("^[A-Za-z0-9._:-]{1,128}$")
    private val OPERATIONS = setOf("host.describe", "host.events")

    /**
     * Truthful capability report for this build. Only what is really wired
     * AND currently live is true; everything else is false — the page can
     * never learn a capability that does not exist. `local_execution` is
     * false by design: the QuickJS realm is the identity engine, not a
     * model-execution runtime.
     */
    private fun capabilities(): Map<String, Boolean> {
        val ready = TrustedHostHolder.currentReadiness() ==
            TrustedHostHolder.Readiness.READY
        return mapOf(
            "verified_mobile_runtime" to ready,
            "local_sqlite" to ready,          // exclusive app-private binding
            "os_secure_storage" to ready,     // AndroidKeyStore-backed slots
            "local_execution" to false,       // identity-only QuickJS realm
            "private_files" to false,         // not wired in this slice
            "offline_pending_queue" to false  // not wired in this slice
        )
    }

    /** Handles one raw JSON request string; ALWAYS answers an envelope. */
    fun handleMessage(raw: String): String {
        if (TrustedWire.utf8Bytes(raw) > MAX_ENVELOPE_BYTES) {
            return failureResponse(null, "mobile_bridge_envelope_too_large")
        }
        val parsed = try {
            TrustedWire.parse(raw)
        } catch (_: TrustedWire.WireException) {
            return failureResponse(null, "mobile_bridge_malformed_envelope")
        }
        if (parsed !is Map<*, *>) return failureResponse(null, "mobile_bridge_malformed_envelope")
        val key = parsed["key"]
        val keyString = if (key is String && KEY_PATTERN.matches(key)) key else null
        // The shared validator checks: kind, protocol object shape, key
        // grammar, operation string. It does NOT enforce an exact member
        // count, and neither does this mirror.
        if (parsed["kind"] != "request" || keyString == null) {
            return failureResponse(keyString, "mobile_bridge_malformed_envelope")
        }
        val protocol = parsed["protocol"]
        if (protocol !is Map<*, *> ||
            protocol["major"] !is Long || (protocol["major"] as Long) < 1 ||
            protocol["minor"] !is Long || (protocol["minor"] as Long) < 0
        ) {
            return failureResponse(keyString, "mobile_bridge_malformed_envelope")
        }
        if ((protocol["major"] as Long) != PROTOCOL_MAJOR) {
            return failureResponse(keyString, "mobile_bridge_protocol_incompatible")
        }
        val operation = parsed["operation"]
        if (operation !is String) {
            return failureResponse(keyString, "mobile_bridge_malformed_envelope")
        }
        if (operation !in OPERATIONS) {
            return failureResponse(keyString, "mobile_bridge_unknown_operation")
        }
        val payload = parsed["payload"]
        if (payload != null && payload !is Map<*, *>) {
            return failureResponse(keyString, "mobile_bridge_malformed_envelope")
        }
        // afterCursor is legal for host.events (stream op); validated when
        // present and non-null against the shared cursor grammar.
        if (parsed.containsKey("afterCursor")) {
            val afterCursor = parsed["afterCursor"]
            if (afterCursor != null &&
                !(afterCursor is String && CURSOR_PATTERN.matches(afterCursor))
            ) {
                return failureResponse(keyString, "mobile_bridge_cursor_invalid")
            }
        }
        return when (operation) {
            "host.describe" -> {
                if (payload != null) {
                    failureResponse(keyString, "mobile_bridge_malformed_envelope")
                } else {
                    TrustedWire.write(
                        linkedMapOf(
                            "kind" to "result",
                            "protocol" to protocolOf(),
                            "key" to keyString,
                            "result" to linkedMapOf(
                                "protocol" to protocolOf(),
                                "capabilities" to capabilities(),
                                "platformLabel" to "android"
                            )
                        )
                    )
                }
            }
            "host.events" -> {
                // Payload: null or { topic: 1..128 chars } only.
                if (payload != null && !validEventsPayload(payload)) {
                    failureResponse(keyString, "mobile_bridge_malformed_envelope")
                } else {
                    // Honest: no event source is wired in this slice.
                    failureResponse(
                        keyString,
                        "mobile_bridge_operation_unavailable",
                        "host.events has no event source in this build"
                    )
                }
            }
            else -> failureResponse(keyString, "mobile_bridge_unknown_operation")
        }
    }

    private fun validEventsPayload(payload: Map<*, *>): Boolean {
        if (payload.size > 1) return false
        val topic = payload["topic"] ?: return false
        return topic is String && topic.length in 1..128
    }

    private fun protocolOf(): Map<String, Long> =
        linkedMapOf("major" to PROTOCOL_MAJOR, "minor" to PROTOCOL_MINOR)

    fun failureResponse(key: String?, code: String, detail: String? = null): String {
        val failure = LinkedHashMap<String, Any?>()
        failure["code"] = code
        if (detail != null && detail.isNotEmpty() && detail.length <= 256) {
            failure["detail"] = detail
        }
        return TrustedWire.write(
            linkedMapOf(
                "kind" to "failure",
                "protocol" to protocolOf(),
                "key" to key,
                "failure" to failure
            )
        )
    }
}
