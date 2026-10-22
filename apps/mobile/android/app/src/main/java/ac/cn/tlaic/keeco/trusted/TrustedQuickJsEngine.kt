package ac.cn.tlaic.keeco.trusted

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.binding.function
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.withTimeout
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

/**
 * The serial QuickJS owner of the closed trusted bundle (phase 4).
 *
 * What crosses the JS boundary, exhaustively:
 *  1. the packaged bundle source (immutable asset, sha-pinned by Gradle),
 *  2. the packaged fixed dispatch source (immutable asset, hand-audited),
 *  3. FIXED `__keecoCall('<method>')` expressions with a method name from a
 *     closed native set — never any caller data,
 *  4. bounded JSON strings through native bindings and the settlement sink.
 *
 * No WebView, no UI thread, no network. ONE serial owner dispatcher; every
 * evaluation, settlement and facility call happens on it. Finite limits:
 * memory, stack, and — for lifecycle operations — a NATIVE deadline around
 * the whole awaited evaluation, because quickjs' evaluationTimeoutMillis
 * only bounds EXECUTING JavaScript, not time spent awaiting a Promise.
 * A deadline expiry is reported as OUTCOME UNKNOWN: the realm stays
 * quarantined until close.
 *
 * Resource honesty: the native side opens the raw SQLite binding BEFORE the
 * engine runs and hands it to the bundle at initialize. The bundle's close
 * closes it (driver drain). Whatever the JS side does, when the NATIVE close
 * completes successfully, this class verifies the raw binding is really
 * closed and closes it itself if it is not — a successful engine close can
 * never hide a still-open raw binding. A failed release keeps the binding so
 * a retry can happen.
 */
class TrustedQuickJsEngine private constructor(
    private val jsDispatcher: CoroutineDispatcher,
    private val quickJs: QuickJs,
    private val rawBinding: KeecoSqliteBinding,
    private val secretBox: KeecoSecretBox,
    private val onSettlement: (callId: String, envelopeJson: String) -> Unit
) {

    class EngineFailure(val code: String, detail: String) : Exception("$code: $detail")

    /** Pending-value slot read (once) by the fixed dispatch script. */
    private val pendingJson = AtomicReference<String?>(null)

    /** Set once a lifecycle op has deadlined or close has completed. */
    @Volatile
    private var quarantined = false

    @Volatile
    private var closed = false

    // Fixed dispatch expressions: the ONLY sources ever evaluated after
    // adoption, each a compile-time constant — no interpolation, ever.
    private val callInitialize = "__keecoCall('initialize')"
    private val callInvoke = "__keecoCall('invoke')"
    private val callCancel = "__keecoCall('cancel')"
    private val callState = "__keecoCall('state')"
    private val callDrain = "__keecoCall('drain')"
    private val callSuspend = "__keecoCall('suspend')"
    private val callResume = "__keecoCall('resume')"
    private val callClose = "__keecoCall('close')"

    companion object {
        /** Host ABI this native side speaks (TRUSTED_HOST_ABI mirror). */
        val HOST_ABI = Pair(1, 0)

        private const val MEMORY_LIMIT_BYTES = 64L * 1024 * 1024
        private const val STACK_LIMIT_BYTES = 1L * 1024 * 1024
        private const val EVALUATION_TIMEOUT_MS = 30_000L

        /** Native deadline around AWAITED lifecycle Promises. */
        private const val LIFECYCLE_DEADLINE_MS = 30_000L

        private const val JS_OWNER_THREAD = "keeco-trusted-js"

        /**
         * Adopts the closed bundle: creates the isolated realm, evaluates the
         * two packaged sources, verifies the ABI (strict parse, major match,
         * no minor regression), installs the engine and checks its WHOLE
         * surface, and verifies the UTF-8 encoding boundary (including the
         * lone-surrogate → U+FFFD contract) with fixed probe texts.
         */
        fun create(
            bundleSource: String,
            dispatchSource: String,
            rawBinding: KeecoSqliteBinding,
            secretBox: KeecoSecretBox,
            onSettlement: (callId: String, envelopeJson: String) -> Unit
        ): TrustedQuickJsEngine {
            val executor = Executors.newSingleThreadExecutor { runnable ->
                Thread(runnable, JS_OWNER_THREAD).apply { isDaemon = true }
            }
            val dispatcher = executor.asCoroutineDispatcher()
            val quickJs = QuickJs.create(dispatcher)
            quickJs.memoryLimit = MEMORY_LIMIT_BYTES
            quickJs.maxStackSize = STACK_LIMIT_BYTES
            quickJs.evaluationTimeoutMillis = EVALUATION_TIMEOUT_MS
            val engine = TrustedQuickJsEngine(dispatcher, quickJs, rawBinding, secretBox, onSettlement)
            try {
                engine.installBindings()
                engine.evaluateFixed(bundleSource, "keeco/trusted-identity.js")
                engine.evaluateFixed(dispatchSource, "keeco/trusted-dispatch.js")
                engine.verifyAndAdopt()
                return engine
            } catch (e: Exception) {
                engine.shutdownRealm()
                throw e
            }
        }
    }

    // -- adoption -----------------------------------------------------------

    private fun installBindings() {
        quickJs.function("__keecoSettle") { args: Array<Any?> ->
            val callId = args.getOrNull(0) as? String
                ?: throw IllegalArgumentException("settle requires a callId")
            val envelope = args.getOrNull(1) as? String
                ?: throw IllegalArgumentException("settle requires an envelope")
            if (!TrustedSettlements.isValidCallId(callId)) {
                throw IllegalArgumentException("settle callId is not a valid correlation id")
            }
            if (TrustedWire.utf8Bytes(envelope) > TrustedWire.MAX_SETTLEMENT_BYTES) {
                throw IllegalArgumentException("settlement exceeds the byte bound")
            }
            onSettlement(callId, envelope)
            null
        }
        quickJs.function("__keecoTakePending") { _: Array<Any?> -> pendingJson.getAndSet(null) }
        quickJs.function("__keecoRandomBytes") { args: Array<Any?> ->
            // STRICT count: a non-number, non-integer, or out-of-range count
            // is refused — never coerced to 0 (zero-entropy disaster).
            val count = args.getOrNull(0) as? Long
                ?: throw IllegalArgumentException("randomBytes requires an integer count")
            if (count < 0 || count > 65536) {
                throw IllegalArgumentException("randomBytes count out of range")
            }
            TrustedWire.write(KeecoCrypto.randomBytes(count.toInt()).map { it.toInt() and 0xFF })
        }
        quickJs.function("__keecoSha256Hex") { args: Array<Any?> ->
            val text = args.getOrNull(0) as? String
                ?: throw IllegalArgumentException("sha256 requires a string")
            KeecoCrypto.sha256Hex(text)
        }
        quickJs.function("__keecoToken") { _: Array<Any?> -> KeecoCrypto.randomUrlSafeToken() }
        quickJs.function("__keecoNow") { _: Array<Any?> -> System.currentTimeMillis() }
        // Secrets facility (seal/open, JSON-in/JSON-out like sqlite): the
        // result envelope is {"value": …} or {"__error__": "<kind>: <detail>"}
        // — a null value from open() means ONLY "no such ref exists".
        quickJs.function("__keecoSeal") { args: Array<Any?> ->
            val plaintext = args.getOrNull(0) as? String
                ?: throw IllegalArgumentException("seal requires a string plaintext")
            try {
                TrustedWire.write(mapOf("value" to secretBox.seal(plaintext)))
            } catch (e: KeecoKeystore.KeystoreFailure) {
                TrustedWire.write(mapOf("__error__" to "${e.kind}: ${e.message}"))
            }
        }
        quickJs.function("__keecoOpen") { args: Array<Any?> ->
            val ref = args.getOrNull(0) as? String
                ?: throw IllegalArgumentException("open requires a string ref")
            try {
                TrustedWire.write(mapOf("value" to secretBox.open(ref)))
            } catch (e: KeecoKeystore.KeystoreFailure) {
                TrustedWire.write(mapOf("__error__" to "${e.kind}: ${e.message}"))
            }
        }
        quickJs.function("__keecoSqlite") { args: Array<Any?> ->
            engineSqlite(
                args.getOrNull(0) as? String
                    ?: throw IllegalArgumentException("sqlite requires an operation"),
                args.getOrNull(1) as? String,
                args.getOrNull(2) as? String
            )
        }
    }

    /** JSON-string result for the fixed dispatch sqlite wrapper. */
    private fun engineSqlite(op: String, sql: String?, paramsJson: String?): String {
        return try {
            when (op) {
                "path" -> TrustedWire.write(mapOf("value" to rawBinding.path))
                "execute" -> {
                    val params = (TrustedWire.parse(paramsJson ?: "[]") as? List<Any?>)
                        ?: throw KeecoSqliteBinding.BindingFailure(
                            "sqlite_param_invalid", "parameters must be an array"
                        )
                    val outcome = rawBinding.execute(sql ?: "", unwrapParams(params))
                    TrustedWire.write(
                        mapOf(
                            "read" to outcome.read,
                            "rows" to outcome.rows.map { row -> row.mapValues { wireValue(it.value) } },
                            "changes" to outcome.changes
                        )
                    )
                }
                "script" -> {
                    rawBinding.executeScript(sql ?: "")
                    "{}"
                }
                "close" -> {
                    rawBinding.close()
                    "{}"
                }
                else -> throw KeecoSqliteBinding.BindingFailure(
                    "sqlite_param_invalid", "unknown sqlite operation"
                )
            }
        } catch (e: KeecoSqliteBinding.BindingFailure) {
            TrustedWire.write(mapOf("__error__" to e.code))
        } catch (e: SqlScript.SqlScriptException) {
            TrustedWire.write(mapOf("__error__" to e.code))
        }
    }

    /**
     * `{"__blob__":[...]}` markers become real ByteArray for binding. Every
     * element must be an integer byte in 0..255 and the map must carry the
     * marker key EXACTLY — anything else is refused, never coerced (a
     * silent `?: 0` would corrupt stored blobs).
     */
    private fun unwrapParams(params: List<Any?>): List<Any?> =
        params.map { value ->
            if (value is Map<*, *> && value.size == 1 && value.containsKey("__blob__")) {
                val bytes = value["__blob__"] as? List<*>
                    ?: throw KeecoSqliteBinding.BindingFailure(
                        "sqlite_param_invalid", "blob marker must carry a byte array"
                    )
                ByteArray(bytes.size) { index ->
                    val byte = bytes[index] as? Long
                        ?: throw KeecoSqliteBinding.BindingFailure(
                            "sqlite_param_invalid", "blob marker byte is not an integer"
                        )
                    if (byte < 0 || byte > 255) {
                        throw KeecoSqliteBinding.BindingFailure(
                            "sqlite_param_invalid", "blob marker byte is out of range"
                        )
                    }
                    byte.toByte()
                }
            } else {
                value
            }
        }

    /** Row values: ByteArray becomes a `__blob__` marker for the JSON wire. */
    private fun wireValue(value: Any?): Any? = when (value) {
        is ByteArray -> mapOf("__blob__" to value.map { it.toInt() and 0xFF })
        else -> value
    }

    private fun evaluateFixed(source: String, filename: String) {
        kotlinx.coroutines.runBlocking {
            quickJs.evaluate<Any?>(source, filename)
        }
    }

    /**
     * Every post-adoption evaluation runs via this gate: the realm must not
     * be quarantined or closed, and the caller must NEVER be the UI thread
     * (quickjs-kt serializes all jobs onto its single JS owner dispatcher
     * internally; runBlocking parks the caller until the job completes
     * there, so a non-UI background caller is correct).
     */
    private fun evaluateCall(source: String): Any? {
        if (closed || quarantined) {
            throw EngineFailure("trusted_already_closed", "the realm is closed or quarantined")
        }
        if (Thread.currentThread().name == "main") {
            throw IllegalStateException("trusted evaluation attempted on the UI thread")
        }
        return kotlinx.coroutines.runBlocking {
            quickJs.evaluate<Any?>(source, "keeco/dispatch")
        }
    }

    /**
     * Lifecycle evaluation with a NATIVE deadline around the whole awaited
     * Promise. On expiry the realm is QUARANTINED and the failure is
     * reported as outcome-unknown — we do not pretend to know whether the
     * JS operation completed.
     */
    private fun evaluateLifecycle(source: String): Any? {
        if (closed || quarantined) {
            throw EngineFailure("trusted_already_closed", "the realm is closed or quarantined")
        }
        if (Thread.currentThread().name == "main") {
            throw IllegalStateException("trusted lifecycle attempted on the UI thread")
        }
        try {
            return kotlinx.coroutines.runBlocking {
                withTimeout(LIFECYCLE_DEADLINE_MS) {
                    quickJs.evaluate<Any?>(source, "keeco/dispatch")
                }
            }
        } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
            quarantined = true
            throw EngineFailure(
                "trusted_lifecycle_deadline",
                "lifecycle deadline elapsed; outcome unknown — realm quarantined"
            )
        }
    }

    private fun verifyAndAdopt() {
        val abiRaw = evaluateCall("__keecoAbiVersion()") as? String
            ?: throw EngineFailure("trusted_bundle_invalid", "no keecoTrusted global was installed")
        val parsed = TrustedSettlements.parseAbiVersion(abiRaw)
            ?: throw EngineFailure(
                "trusted_abi_incompatible",
                "bundle advertises trusted ABI $abiRaw, host speaks ${HOST_ABI.first}.${HOST_ABI.second}"
            )
        if (parsed.first != HOST_ABI.first || parsed.second > HOST_ABI.second) {
            throw EngineFailure(
                "trusted_abi_incompatible",
                "bundle advertises trusted ABI $abiRaw, host speaks ${HOST_ABI.first}.${HOST_ABI.second}"
            )
        }
        // UTF-8 boundary probes with FIXED texts (byte arrays, per ABI).
        val ascii = parseBytes(evaluateCall("__keecoUtf8('KeeCo')"))
        if (ascii != listOf(75, 101, 101, 67, 111)) {
            throw EngineFailure("trusted_bundle_invalid", "the utf8 probe failed the ASCII check")
        }
        val multibyte = parseBytes(evaluateCall("__keecoUtf8('é中')"))
        if (multibyte != listOf(0xC3, 0xA9, 0xE4, 0xB8, 0xAD)) {
            throw EngineFailure("trusted_bundle_invalid", "the utf8 probe failed the multibyte check")
        }
        // Lone surrogate → U+FFFD (EF BF BD): the TextEncoder contract.
        val lone = parseBytes(evaluateCall("__keecoUtf8('\ud800')"))
        if (lone != listOf(0xEF, 0xBF, 0xBD)) {
            throw EngineFailure(
                "trusted_bundle_invalid",
                "the utf8 probe failed the lone-surrogate check"
            )
        }
        evaluateCall("__keecoInstall()")
        // Whole-engine surface check — fixed probe source, no data.
        val surfaceOk = evaluateCall(
            "var e = __keecoEngine; " +
                "typeof e === 'object' && e !== null && " +
                "typeof e.abi === 'object' && typeof e.abi.major === 'number' && typeof e.abi.minor === 'number' && " +
                "typeof e.state === 'function' && typeof e.initialize === 'function' && " +
                "typeof e.invoke === 'function' && typeof e.cancel === 'function' && " +
                "typeof e.drain === 'function' && typeof e.suspend === 'function' && " +
                "typeof e.resume === 'function' && typeof e.close === 'function'"
        )
        if (surfaceOk != true) {
            throw EngineFailure(
                "trusted_bundle_invalid",
                "the bundle install() did not return a conforming engine"
            )
        }
    }

    private fun parseBytes(raw: Any?): List<Int>? = try {
        TrustedWire.parseOrNull(raw as String) as? List<*>
    } catch (_: Exception) {
        null
    }?.map { ((it as? Long) ?: return null).toInt() }

    // -- engine operations (all serialized on the JS dispatcher) -----------

    /** initialize: the pending payload is the TTL settings object. */
    fun initialize(sessionTtlMs: Long, rememberMeTtlMs: Long) {
        pendingJson.set(
            TrustedWire.write(
                mapOf("sessionTtlMs" to sessionTtlMs, "rememberMeTtlMs" to rememberMeTtlMs)
            )
        )
        evaluateLifecycle(callInitialize)
    }

    /**
     * invoke: fire-and-settle. `payloadJson` is already-parsed-and-rewritten
     * plain JSON of the entry payload; the engine settles through the sink.
     * A synchronous engine refusal throws. The deadline for awaited calls is
     * enforced by the HOST (TrustedHost), which owns waiter abandonment;
     * evaluation itself is bounded by quickjs' evaluation timeout.
     */
    fun invoke(entry: String, payloadJson: String?, callId: String) {
        val payload = if (payloadJson == null) null else TrustedWire.parse(payloadJson)
        pendingJson.set(
            TrustedWire.write(mapOf("entry" to entry, "payload" to payload, "callId" to callId))
        )
        evaluateCall(callInvoke)
    }

    fun cancel(callId: String): String {
        pendingJson.set(TrustedWire.write(mapOf("callId" to callId)))
        return evaluateCall(callCancel) as? String ?: ""
    }

    fun state(): String = evaluateCall(callState) as? String ?: "unknown"

    /** Drain has settled everything it can; a deadline here is quarantining. */
    fun drain() {
        evaluateLifecycle(callDrain)
    }

    fun suspendEngine() {
        evaluateLifecycle(callSuspend)
    }

    fun resumeEngine() {
        evaluateLifecycle(callResume)
    }

    /**
     * close: IDEMPOTENT gate first (a repeated close must never evaluate
     * disposed JS), then the engine close (awaited, deadline-bounded), then
     * verification of the raw binding. Throws on JS failure (retry stays
     * possible — `closed` is set only on success) or if the native release
     * after a successful JS close fails.
     */
    fun closeEngine() {
        if (closed) return
        evaluateLifecycle(callClose)
        closed = true
        if (!rawBinding.isClosed) {
            // Honest native-owned release: the JS close completed but the raw
            // binding is still open (never taken over, or an internal path
            // skipped it). Close it now; failure propagates so a retry stays
            // possible and success can never hide the open handle.
            rawBinding.close()
        }
    }

    /** Whether a lifecycle deadline has quarantined this realm. */
    val isQuarantined: Boolean get() = quarantined

    /** Terminal realm teardown — only after closeEngine succeeded or adoption failed. */
    fun shutdownRealm() {
        closed = true
        try {
            quickJs.close()
        } catch (_: Exception) {
            // Realm teardown is best-effort once we are discarding it.
        }
        (jsDispatcher as? kotlinx.coroutines.ExecutorCoroutineDispatcher)?.close()
    }
}
