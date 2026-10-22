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
 *    when present, must match the shared cursor grammar;
 *  - `account.bootstrap` / `account.current` (v1.1, phase 5a): forwarded to
 *    the LIVE trusted engine entries of the same names through the process
 *    host holder. The bridge owns NO account logic: it validates the payload
 *    exactly (bootstrap: null or {userAgent ≤ 256}; current: null), refuses
 *    typed when no live host is held or the host is not READY, and maps the
 *    engine's settlement to the shared envelope vocabulary with FIXED
 *    details — engine failure text and any identity data beyond the
 *    sanitized view never cross.
 */
object KeecoNativeBridge {

    private const val PROTOCOL_MAJOR = 1L
    private const val PROTOCOL_MINOR = 1L
    private const val MAX_ENVELOPE_BYTES = 256 * 1024
    private const val MAX_USER_AGENT = 256
    private val KEY_PATTERN = Regex("^nb-[0-9a-f]{8,64}$")
    private val CURSOR_PATTERN = Regex("^[A-Za-z0-9._:-]{1,128}$")
    private val OPERATIONS = setOf(
        "host.describe",
        "host.events",
        "account.bootstrap",
        "account.current"
    )
    private val TRUSTED_ACCOUNT_ENTRIES = mapOf(
        "account.bootstrap" to "account.bootstrap",
        "account.current" to "account.current"
    )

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

    /**
     * Handles one raw JSON request string; ALWAYS answers EXACTLY ONE
     * envelope through [reply]. Synchronous operations (host.describe,
     * host.events) answer on the caller's thread; the trusted-account
     * operations answer when the engine settlement arrives — never later
     * than the caller's own bridge deadline, which the shim/page owns.
     */
    fun handleMessage(raw: String, reply: (String) -> Unit) {
        if (TrustedWire.utf8Bytes(raw) > MAX_ENVELOPE_BYTES) {
            reply(failureResponse(null, "mobile_bridge_envelope_too_large"))
            return
        }
        val parsed = try {
            TrustedWire.parse(raw)
        } catch (_: TrustedWire.WireException) {
            reply(failureResponse(null, "mobile_bridge_malformed_envelope"))
            return
        }
        if (parsed !is Map<*, *>) {
            reply(failureResponse(null, "mobile_bridge_malformed_envelope"))
            return
        }
        val key = parsed["key"]
        val keyString = if (key is String && KEY_PATTERN.matches(key)) key else null
        // The shared validator checks: kind, protocol object shape, key
        // grammar, operation string. It does NOT enforce an exact member
        // count, and neither does this mirror.
        if (parsed["kind"] != "request" || keyString == null) {
            reply(failureResponse(keyString, "mobile_bridge_malformed_envelope"))
            return
        }
        val protocol = parsed["protocol"]
        if (protocol !is Map<*, *> ||
            protocol["major"] !is Long || (protocol["major"] as Long) < 1 ||
            protocol["minor"] !is Long || (protocol["minor"] as Long) < 0
        ) {
            reply(failureResponse(keyString, "mobile_bridge_malformed_envelope"))
            return
        }
        if ((protocol["major"] as Long) != PROTOCOL_MAJOR) {
            reply(failureResponse(keyString, "mobile_bridge_protocol_incompatible"))
            return
        }
        val operation = parsed["operation"]
        if (operation !is String) {
            reply(failureResponse(keyString, "mobile_bridge_malformed_envelope"))
            return
        }
        if (operation !in OPERATIONS) {
            reply(failureResponse(keyString, "mobile_bridge_unknown_operation"))
            return
        }
        val payload = parsed["payload"]
        if (payload != null && payload !is Map<*, *>) {
            reply(failureResponse(keyString, "mobile_bridge_malformed_envelope"))
            return
        }
        // afterCursor is legal for host.events (stream op); validated when
        // present and non-null against the shared cursor grammar.
        if (parsed.containsKey("afterCursor")) {
            val afterCursor = parsed["afterCursor"]
            if (afterCursor != null &&
                !(afterCursor is String && CURSOR_PATTERN.matches(afterCursor))
            ) {
                reply(failureResponse(keyString, "mobile_bridge_cursor_invalid"))
                return
            }
        }
        when (operation) {
            "host.describe" -> {
                if (payload != null) {
                    reply(failureResponse(keyString, "mobile_bridge_malformed_envelope"))
                } else {
                    reply(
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
                    )
                }
            }
            "host.events" -> {
                // Payload: null or { topic: 1..128 chars } only.
                if (payload != null && !validEventsPayload(payload)) {
                    reply(failureResponse(keyString, "mobile_bridge_malformed_envelope"))
                } else {
                    // Honest: no event source is wired in this slice.
                    reply(
                        failureResponse(
                            keyString,
                            "mobile_bridge_operation_unavailable",
                            "host.events has no event source in this build"
                        )
                    )
                }
            }
            "account.bootstrap", "account.current" ->
                // The guard above proved payload is null or a map.
                dispatchTrustedAccount(operation, payload as Map<*, *>?, keyString, reply)
            else -> reply(failureResponse(keyString, "mobile_bridge_unknown_operation"))
        }
    }

    /**
     * Forwards one account operation to the LIVE trusted engine entry.
     *
     * Honest refusal ladder, each rung typed with a FIXED detail:
     *  1. malformed payload (schema above) — malformed envelope;
     *  2. no live held host / host not READY — operation unavailable (the
     *     page retries; this is the honest state while the async lifecycle
     *     coordinator is still converging or after a failed bootstrap);
     *  3. engine refusal (suspended / overflow / entry failure) — operation
     *     failed, with the engine's failure CODE mapped to a fixed
     *     explanation; the engine's detail text never crosses.
     */
    private fun dispatchTrustedAccount(
        operation: String,
        payload: Map<*, *>?,
        key: String,
        reply: (String) -> Unit
    ) {
        // The catalog maps both account operations; the when-arm above is
        // the only caller, so getValue cannot miss.
        val entry = TRUSTED_ACCOUNT_ENTRIES.getValue(operation)
        val payloadJson = when (operation) {
            "account.current" -> {
                if (payload != null) {
                    reply(failureResponse(key, "mobile_bridge_malformed_envelope"))
                    return
                }
                "null"
            }
            "account.bootstrap" -> {
                if (!validBootstrapPayload(payload)) {
                    reply(failureResponse(key, "mobile_bridge_malformed_envelope"))
                    return
                }
                if (payload == null || !payload.containsKey("userAgent")) {
                    // null and {} are the same call: no audit metadata.
                    "null"
                } else {
                    TrustedWire.write(mapOf("userAgent" to payload["userAgent"]!!))
                }
            }
            else -> {
                reply(failureResponse(key, "mobile_bridge_malformed_envelope"))
                return
            }
        }
        if (TrustedHostHolder.currentReadiness() != TrustedHostHolder.Readiness.READY) {
            reply(
                failureResponse(
                    key,
                    "mobile_bridge_operation_unavailable",
                    "the trusted host is not ready; the account state is not yet verified"
                )
            )
            return
        }
        val future = TrustedHostHolder.invokeIfHeld(entry, payloadJson)
        if (future == null) {
            reply(
                failureResponse(
                    key,
                    "mobile_bridge_operation_unavailable",
                    "no live trusted host is held in this process"
                )
            )
            return
        }
        future.whenComplete { settlement, failure ->
            val envelope = if (failure != null) {
                failureResponse(
                    key,
                    "mobile_bridge_operation_failed",
                    "the trusted account call did not settle"
                )
            } else if (settlement.ok) {
                TrustedWire.write(
                    linkedMapOf(
                        "kind" to "result",
                        "protocol" to protocolOf(),
                        "key" to key,
                        "result" to settlement.result
                    )
                )
            } else {
                failureResponse(
                    key,
                    "mobile_bridge_operation_failed",
                    fixedTrustedDetail(settlement.failureCode)
                )
            }
            reply(envelope)
        }
    }

    /**
     * account.bootstrap accepts null, {}, or { userAgent: 0..256 chars } only
     * (the shared validator in @keeco/contracts/mobile-native-bridge treats
     * null and {} identically — no audit metadata — and refuses every other
     * key).
     */
    private fun validBootstrapPayload(payload: Map<*, *>?): Boolean {
        if (payload == null || payload.isEmpty()) return true
        if (payload.size > 1 || !payload.containsKey("userAgent")) return false
        val userAgent = payload["userAgent"] ?: return false
        return userAgent is String && userAgent.length <= MAX_USER_AGENT
    }

    /** Fixed per-code explanations; engine detail text never crosses. */
    private fun fixedTrustedDetail(code: String?): String = when (code) {
        "trusted_admission_suspended" ->
            "the trusted host is suspended; the account state is not available right now"
        "trusted_call_overflow" ->
            "the trusted host is busy; retry the account request"
        "trusted_cancelled" -> "the trusted account call was cancelled"
        "trusted_entry_failed" -> "the trusted account entry refused the call"
        else -> "the trusted account call failed"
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
