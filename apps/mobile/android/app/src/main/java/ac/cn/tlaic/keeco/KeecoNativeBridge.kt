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
 *  - `session.list` / `session.create` / `session.history`,
 *    `model.provider.save` / `model.model.save`, `agent.catalog`
 *    (v1.2, phase 5b): the SAME forwarding ladder against the trusted
 *    engine's durable conversation stores (the SQLite Run/session/model
 *    owners on the one driver identity claimed — provider/model writes go
 *    through the REAL catalog application service inside the engine).
 *    Payload schemas are frozen per operation below;
 *    `model.provider.save` carries an OPTIONAL WRITE-ONLY `apiKey` (sealed
 *    in the AndroidKeyStore by the trusted engine, never read back; the
 *    response carries only `hasCredential`); `model.settings.save` accepts
 *    NO `apiKey` — it belongs to `model.provider.save` only.
 *  - `navigation.back.consume` (v1.3, phase 5c): the page's answer to one
 *    hardware back intent pushed by KeecoBackNavigation over the channel.
 *    Not a trusted entry — it settles the back adapter's pending intent
 *    only; the strict `{ requestId, consumed }` mirror lives here.
 *    v1.4 (same phase, this round) adds host→page PUSHES beside requests:
 *    `navigation.back` intents now carry `issuedAt` (epoch ms) so the page
 *    can refuse intents older than the shared decision window, and a typed
 *    `ime.visibility` push reports the host's insets-derived keyboard state
 *    (snapshot on channel earn, one event per transition). No new request
 *    operations; the request catalog above is unchanged.
 */
object KeecoNativeBridge {

    private const val PROTOCOL_MAJOR = 1L
    private const val PROTOCOL_MINOR = 4L
    private const val MAX_ENVELOPE_BYTES = 256 * 1024
    private const val MAX_USER_AGENT = 256
    private const val MAX_TITLE = 200
    private const val MAX_SESSION_ID = 128
    private val KEY_PATTERN = Regex("^nb-[0-9a-f]{8,64}$")
    private val BACK_REQUEST_ID_PATTERN = Regex("^nbk-[0-9a-f]{8,64}$")
    private val CURSOR_PATTERN = Regex("^[A-Za-z0-9._:-]{1,128}$")
    private val PROVIDER_KEY_PATTERN = Regex("^[a-z0-9][a-z0-9._-]{0,63}$")
    private val HTTPS_URL_PATTERN = Regex("^https?://[^\\s]{1,500}$")
    private val PROVIDER_SAVE_FIELDS = listOf(
        "providerId", "providerKey", "name", "baseUrl", "apiKey", "status"
    )
    private val MODEL_SAVE_FIELDS = listOf(
        "providerId", "modelId", "displayName", "contextLength", "maxOutputTokens"
    )
    private val OPERATIONS = setOf(
        "host.describe",
        "host.events",
        "account.bootstrap",
        "account.current",
        "session.list",
        "session.create",
        "session.history",
        "model.settings.get",
        "model.settings.save",
        "model.provider.save",
        "model.model.save",
        "agent.catalog",
        "navigation.back.consume"
    )
    private val TRUSTED_ENTRIES = mapOf(
        "account.bootstrap" to "account.bootstrap",
        "account.current" to "account.current",
        "session.list" to "session.list",
        "session.create" to "session.create",
        "session.history" to "session.history",
        "model.settings.get" to "model.settings.get",
        "model.settings.save" to "model.settings.save",
        "model.provider.save" to "model.provider.save",
        "model.model.save" to "model.model.save",
        "agent.catalog" to "agent.catalog"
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
            "account.bootstrap", "account.current", "session.list", "session.create",
            "session.history", "model.settings.get", "model.settings.save",
            "model.provider.save", "model.model.save", "agent.catalog" ->
                // The guard above proved payload is null or a map.
                dispatchTrustedEntry(operation, payload as Map<*, *>?, keyString, reply)
            "navigation.back.consume" -> consumeBackIntent(payload, keyString, reply)
            else -> reply(failureResponse(keyString, "mobile_bridge_unknown_operation"))
        }
    }

    /**
     * `navigation.back.consume` (v1.3): the page's typed answer to ONE
     * hardware back intent. Payload is EXACTLY `{ requestId, consumed }` with
     * a host-minted `nbk-` token (the page only ever echoes it) and a
     * boolean; anything else is malformed. A token that matches the pending
     * intent settles the decision; a stale or foreign token is an honest
     * operation failure — the adapter's deadline already decided that press.
     */
    private fun consumeBackIntent(
        payload: Map<*, *>?,
        key: String,
        reply: (String) -> Unit
    ) {
        val keys = payload?.keys?.filterIsInstance<String>() ?: emptyList()
        val requestId = payload?.get("requestId")
        val consumed = payload?.get("consumed")
        val wellFormed = payload != null &&
            keys.size == payload.size &&
            keys.size == 2 &&
            keys.all { it == "requestId" || it == "consumed" } &&
            requestId is String &&
            BACK_REQUEST_ID_PATTERN.matches(requestId) &&
            consumed is Boolean
        if (!wellFormed) {
            reply(failureResponse(key, "mobile_bridge_malformed_envelope"))
            return
        }
        if (!KeecoBackNavigation.consumeBackIntent(requestId as String, consumed as Boolean)) {
            reply(
                failureResponse(
                    key,
                    "mobile_bridge_operation_failed",
                    "the back intent is no longer pending"
                )
            )
            return
        }
        reply(
            TrustedWire.write(
                linkedMapOf(
                    "kind" to "result",
                    "protocol" to protocolOf(),
                    "key" to key,
                    "result" to linkedMapOf("acknowledged" to true)
                )
            )
        )
    }

    /**
     * Forwards one trusted-entry operation (account.* v1.1; session.* /
     * model.settings.* / agent.catalog v1.2) to the LIVE trusted engine entry
     * of the same name.
     *
     * Honest refusal ladder, each rung typed with a FIXED detail:
     *  1. malformed payload (schema below) — malformed envelope;
     *  2. no live held host / host not READY — operation unavailable (the
     *     page retries; this is the honest state while the async lifecycle
     *     coordinator is still converging or after a failed bootstrap);
     *  3. engine refusal (suspended / overflow / entry failure) — operation
     *     failed, with the engine's failure CODE mapped to a fixed
     *     explanation; the engine's detail text never crosses.
     */
    private fun dispatchTrustedEntry(
        operation: String,
        payload: Map<*, *>?,
        key: String,
        reply: (String) -> Unit
    ) {
        val entry = TRUSTED_ENTRIES.getValue(operation)
        val payloadJson = when (operation) {
            "account.current", "session.list", "model.settings.get", "agent.catalog" -> {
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
            "session.create" -> {
                if (!validSessionCreatePayload(payload)) {
                    reply(failureResponse(key, "mobile_bridge_malformed_envelope"))
                    return
                }
                if (payload == null || !payload.containsKey("title")) "null"
                else TrustedWire.write(mapOf("title" to payload["title"]!!))
            }
            "session.history" -> {
                if (!validSessionHistoryPayload(payload)) {
                    reply(failureResponse(key, "mobile_bridge_malformed_envelope"))
                    return
                }
                val body = linkedMapOf<String, Any?>(
                    "sessionId" to payload!!["sessionId"]
                )
                val limit = payload["limit"]
                if (limit != null) body["limit"] = limit
                TrustedWire.write(body)
            }
            "model.settings.save" -> {
                if (!validModelSettingsSavePayload(payload)) {
                    reply(failureResponse(key, "mobile_bridge_malformed_envelope"))
                    return
                }
                val body = linkedMapOf<String, Any?>(
                    "defaultModelId" to payload!!["defaultModelId"]
                )
                val name = payload["defaultModelName"]
                if (name != null) body["defaultModelName"] = name
                TrustedWire.write(body)
            }
            "model.provider.save" -> {
                if (!validModelProviderSavePayload(payload)) {
                    reply(failureResponse(key, "mobile_bridge_malformed_envelope"))
                    return
                }
                val body = linkedMapOf<String, Any?>()
                for (field in PROVIDER_SAVE_FIELDS) {
                    val value = payload!![field]
                    if (value != null) body[field] = value
                }
                TrustedWire.write(body)
            }
            "model.model.save" -> {
                if (!validModelModelSavePayload(payload)) {
                    reply(failureResponse(key, "mobile_bridge_malformed_envelope"))
                    return
                }
                val body = linkedMapOf<String, Any?>()
                for (field in MODEL_SAVE_FIELDS) {
                    val value = payload!![field]
                    if (value != null) body[field] = value
                }
                TrustedWire.write(body)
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
                    "the trusted entry call did not settle"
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
     * session.create accepts null, {}, or { title: 0..200 chars } only (the
     * shared v1.2 validator refuses every other key).
     */
    private fun validSessionCreatePayload(payload: Map<*, *>?): Boolean {
        if (payload == null || payload.isEmpty()) return true
        if (payload.size > 1 || !payload.containsKey("title")) return false
        val title = payload["title"] ?: return false
        return title is String && title.length <= MAX_TITLE
    }

    /**
     * session.history requires { sessionId: 1..128 chars } with an optional
     * integer limit in 1..200; every other key is refused.
     */
    private fun validSessionHistoryPayload(payload: Map<*, *>?): Boolean {
        if (payload == null || payload.isEmpty()) return false
        val sessionId = payload["sessionId"]
        if (sessionId !is String || sessionId.isEmpty() || sessionId.length > MAX_SESSION_ID) {
            return false
        }
        val keys = payload.keys.filterIsInstance<String>()
        if (keys.size != payload.size) return false
        if (keys.any { it != "sessionId" && it != "limit" }) return false
        val limit = payload["limit"]
        if (limit == null) return true
        if (limit !is Long || limit < 1 || limit > 200) return false
        return true
    }

    /**
     * model.settings.save requires { defaultModelId: non-empty string } with
     * an optional string defaultModelName. An `apiKey` key is REFUSED here at
     * the protocol layer — provider keys land only in the AndroidKeyStore
     * secure-store facility (ABI 1.1), never in a bridge payload.
     */
    private fun validModelSettingsSavePayload(payload: Map<*, *>?): Boolean {
        if (payload == null) return false
        val modelId = payload["defaultModelId"]
        if (modelId !is String || modelId.isEmpty()) return false
        val keys = payload.keys.filterIsInstance<String>()
        if (keys.size != payload.size) return false
        if (keys.any { it != "defaultModelId" && it != "defaultModelName" }) return false
        val name = payload["defaultModelName"]
        if (name != null && name !is String) return false
        return true
    }

    /**
     * model.provider.save (mirror of the shared v1.2 validator): accepts only
     * providerId/providerKey/name/baseUrl/apiKey/status; NULL EQUALS ABSENT
     * for every optional field. Create (no providerId) requires providerKey
     * (lowercase slug), name and an http(s) baseUrl; update refuses providerKey
     * (immutable — providerId addresses the row). apiKey is WRITE-ONLY: a
     * string of 8..4096 chars that the trusted engine seals in the OS
     * keystore before storage; it is never read back across this bridge.
     */
    private fun validModelProviderSavePayload(payload: Map<*, *>?): Boolean {
        if (payload == null) return false
        val keys = payload.keys.filterIsInstance<String>()
        if (keys.size != payload.size) return false
        if (keys.any { it !in PROVIDER_SAVE_FIELDS }) return false
        fun has(field: String): Boolean {
            val value = payload[field]
            return value != null
        }
        for (field in keys) {
            val value = payload[field] ?: continue // null equals absent
            if (field == "apiKey") {
                if (value !is String || value.length < 8 || value.length > 4096) return false
            } else if (value !is String || value.isEmpty()) {
                return false
            }
        }
        val creating = !has("providerId")
        if (creating) {
            if (!has("providerKey") || !has("name") || !has("baseUrl")) return false
            val providerKey = payload["providerKey"] as String
            if (!PROVIDER_KEY_PATTERN.matches(providerKey)) return false
            val baseUrl = payload["baseUrl"] as String
            if (!HTTPS_URL_PATTERN.matches(baseUrl)) return false
        } else if (has("providerKey")) {
            return false
        }
        val status = payload["status"]
        if (status != null && status != "active" && status != "disabled") return false
        return true
    }

    /**
     * model.model.save (mirror of the shared v1.2 validator): requires
     * non-empty providerId and modelId (≤255), optional displayName (≤200)
     * and positive-integer contextLength/maxOutputTokens (≤10,000,000);
     * null equals absent for every optional field.
     */
    private fun validModelModelSavePayload(payload: Map<*, *>?): Boolean {
        if (payload == null) return false
        val keys = payload.keys.filterIsInstance<String>()
        if (keys.size != payload.size) return false
        if (keys.any { it !in MODEL_SAVE_FIELDS }) return false
        for (field in listOf("providerId", "modelId")) {
            val value = payload[field]
            if (value !is String || value.isEmpty()) return false
        }
        if ((payload["modelId"] as String).length > 255) return false
        val displayName = payload["displayName"]
        if (displayName != null &&
            (displayName !is String || displayName.isEmpty() || displayName.length > 200)
        ) {
            return false
        }
        for (field in listOf("contextLength", "maxOutputTokens")) {
            val value = payload[field] ?: continue
            if (value !is Long || value < 1 || value > 10_000_000L) return false
        }
        return true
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
