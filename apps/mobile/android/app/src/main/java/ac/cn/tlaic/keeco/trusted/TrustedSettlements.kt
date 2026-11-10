package ac.cn.tlaic.keeco.trusted

/**
 * Native mirror of `validateTrustedSettlement` (src/trusted-abi.ts).
 *
 * On this side the envelope already arrives as a bounded JSON string parsed
 * by TrustedWire, so the hostile-reflection traps of the JS validator reduce
 * to plain structural checks — but the RULES are the same ones, and the
 * verdict vocabulary ("fixed reason, never data") is preserved.
 */
object TrustedSettlements {

    private val CALL_ID = Regex("^[A-Za-z0-9._:-]{1,128}$")

    /** The closed failure-code vocabulary (TrustedFailureCode). */
    private val FAILURE_CODES = setOf(
        "trusted_abi_incompatible",
        "trusted_payload_invalid",
        "trusted_not_initialized",
        "trusted_entry_unknown",
        "trusted_admission_suspended",
        "trusted_call_overflow",
        "trusted_cancelled",
        "trusted_entry_failed",
        "trusted_facility_invalid",
        "trusted_already_closed",
        "trusted_engine_fatal"
    )

    /** A validated settlement, kept as plain values. */
    data class Settlement(
        val callId: String,
        val ok: Boolean,
        val result: Any?,
        val failureCode: String?,
        val failureDetail: String?
    )

    /**
     * Strict ABI version parse: `<uint>.<uint>`, no leading zeros/signs.
     * A component with more digits than Int can hold is a TYPED refusal
     * (null) — never an overflow crash and never a silent clamp.
     */
    fun parseAbiVersion(raw: String): Pair<Int, Int>? {
        val match = Regex("^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$").find(raw) ?: return null
        val (major, minor) = match.destructured
        if (major.length > 9 || minor.length > 9) return null // > 999,999,999 overflows Int
        return Pair(major.toInt(), minor.toInt())
    }

    fun isValidCallId(value: Any?): Boolean =
        value is String && CALL_ID.matches(value)

    /**
     * Validates one settlement envelope. Returns null + reason via the
     * exception-free contract the callers expect: a validated settlement, or
     * null with [reasonOut] set to a fixed reason string.
     */
    fun validate(raw: Any?, reasonOut: ArrayDeque<String>): Settlement? {
        if (raw !is Map<*, *>) {
            reasonOut.addLast("settlement must be an object")
            return null
        }
        if (raw["kind"] != "completion") {
            reasonOut.addLast("settlement kind must be \"completion\"")
            return null
        }
        val callId = raw["callId"]
        if (!isValidCallId(callId)) {
            reasonOut.addLast("settlement callId is not a valid correlation id")
            return null
        }
        val ok = raw["ok"]
        if (ok == true) {
            if (!raw.containsKey("result") || raw.size != 4) {
                reasonOut.addLast("successful settlement carries exactly kind, callId, ok and result")
                return null
            }
            return Settlement(callId as String, true, raw["result"], null, null)
        }
        if (ok != false) {
            reasonOut.addLast("settlement ok must be a boolean")
            return null
        }
        val failure = raw["failure"]
        if (failure !is Map<*, *> || failure.size != 2) {
            reasonOut.addLast("failed settlement must carry a failure object")
            return null
        }
        val code = failure["code"]
        if (code !is String || code !in FAILURE_CODES) {
            reasonOut.addLast("settlement failure code is outside the closed vocabulary")
            return null
        }
        val detail = failure["detail"]
        if (detail !is String || detail.isEmpty() || detail.length > 256) {
            reasonOut.addLast("failure detail must be bounded non-empty string")
            return null
        }
        if (raw.size != 4) {
            reasonOut.addLast("settlement carries unexpected extra members")
            return null
        }
        return Settlement(callId as String, false, null, code, detail)
    }
}
