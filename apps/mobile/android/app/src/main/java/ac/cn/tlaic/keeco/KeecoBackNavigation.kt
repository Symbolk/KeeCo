package ac.cn.tlaic.keeco

import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import java.security.SecureRandom

/**
 * Hardware BACK adapter (phase 5c, mobile native-bridge v1.4).
 *
 * The problem it solves: the shared UI owns the topmost overlay state (the
 * 项目与会话 history drawer, the 全部应用 and 个人中心 sheets, shared modals)
 * and the router/draft guards, but the Android back key never reached the
 * page — with no OnBackPressedCallback registered, BridgeActivity's default
 * back finished the activity, so BACK exited the app with a drawer open.
 *
 * The adapter is FINITE and typed, not an eval channel and not a second
 * router authority. On one back press it mints ONE `nbk-` token (SecureRandom
 * hex, the bridge correlation-key entropy class), pushes the fixed typed
 * `navigation.back` event (with `issuedAt`, so the page can refuse intents
 * older than the shared decision window) to the verified main frame over the
 * ONE named channel, and waits for the page's `navigation.back.consume`
 * reply. The DECISION rules are deliberately conservative:
 *
 *  - consumed:true — the page's topmost owner handled it; native does NOTHING
 *    (the page closed its overlay or popped its router through its own
 *    authority);
 *  - consumed:false from the CURRENT pending token AND the SAME document
 *    generation — the page explicitly declined; native runs the platform
 *    default back exactly once (see performDefaultBackLocked: the queued
 *    default re-validates the host, callback and generation at execution —
 *    a pause, recreation or navigation in between cancels it);
 *  - DEADLINE EXPIRY (no reply in [DECISION_DEADLINE_MS]) is an UNKNOWN
 *    outcome, NOT an implicit "unconsumed": a page blocked in a dirty
 *    confirmation, a busy JS thread, or a lost push must never cost the user
 *    the app. The pending intent is cleared so the press can be repeated;
 *    a late ack for the expired token is refused typed;
 *  - a page that is LOADED but never spoke on the channel (fresh document,
 *    no carrier message yet), and a page still LOADING (navigation started,
 *    nothing committed) are equally UNKNOWN: preserve, allow retry;
 *  - NO main-frame navigation EVER started — there is genuinely no UI that
 *    could ever own the press — is the only non-reply case that runs the
 *    platform default back (reasoned fail-closed);
 *  - SINGLE-FLIGHT: while one intent is pending, further presses are ignored
 *    rather than queued, so a double press can never race two decisions.
 *
 * Fencing: every pending intent is bound to BOTH the activity instance and
 * the main-frame DOCUMENT generation (bumped by the hardened WebViewClient on
 * every actual main-frame navigation AND by the channel plugin on every
 * channel install/detach). A reply from another generation, a navigation
 * that replaced the consulted document, an activity recreation and a host
 * pause all cancel the pending intent as UNKNOWN with zero effects — a
 * callback from an old frame can never act on a new one. The pending check
 * alone does not fence queued EFFECTS: the plugin re-asks
 * [isBackIntentCurrent] before delivering a queued push, and the queued
 * default back re-validates everything before stepping aside.
 *
 * IME-first is the platform's own ordering, preserved untouched: while the
 * soft keyboard is showing, BACK is handed to the IME before the activity's
 * back callbacks, so this adapter only ever sees BACK with the keyboard
 * already closed. (Platform-documented ordering; THIS adapter's on-device
 * permutations — predictive back included — are still pending evidence. The
 * only IME device evidence so far is phase R1's pre-adapter keyboard-hiding
 * test; the v1.4 `ime.visibility` insets reporting added here is unverified
 * on a device.)
 *
 * Honesty about the handshake: this is an ASYNC, bounded best-effort
 * consultation, not guaranteed delivery. The push posts through the latest
 * verified main-frame reply proxy; if the document went away the post fails
 * silently and the deadline records UNKNOWN. Nothing authenticates the page
 * (the channel's origin/main-frame checks did that when it was accepted);
 * the echoed token only proves the reply belongs to THIS intent.
 */
object KeecoBackNavigation {

    /**
     * How long the page has to answer one back intent. Expiry is UNKNOWN —
     * it never decides "exit". It only bounds how long a press stays
     * single-flighted before the user can press again. The page shares this
     * window (MOBILE_NATIVE_BACK_DECISION_WINDOW_MS in the contracts) via the
     * intent's `issuedAt`: an older event queued on a busy JS thread is
     * refused there without effect.
     */
    private const val DECISION_DEADLINE_MS = 350L

    private val mainHandler = Handler(Looper.getMainLooper())
    private val random = SecureRandom()

    private var activity: ComponentActivity? = null
    private var backCallback: OnBackPressedCallback? = null
    private var pendingId: String? = null
    private var pendingGeneration = -1L
    private var deadline: Runnable? = null

    /** A queued platform-default back that has not stepped aside yet. */
    private var queuedDefaultBack: Runnable? = null

    /**
     * Registers the always-enabled back callback. Called from
     * MainActivity.onCreate AFTER super (the Capacitor bridge and the channel
     * plugin must exist first); the callback is lifecycle-aware so it detaches
     * with the activity. A NEW activity instance (recreation) fences all
     * previous state — old deadlines, pendings and queued effects never act
     * on it (the old instance's late onDestroy is instance-checked and
     * cannot fence the replacement).
     */
    @Synchronized
    fun attach(host: ComponentActivity) {
        if (activity === host) return
        clearPendingLocked()
        backCallback = null
        activity = host
        val callback = object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                requestPageBackDecision()
            }
        }
        host.onBackPressedDispatcher.addCallback(host, callback)
        backCallback = callback
    }

    /**
     * Lifecycle: pausing THIS host makes a pending decision unknowable (the
     * page may be frozen before it replied) and any queued default back
     * unrunnable. Cancel both as UNKNOWN — never exit. Instance-scoped: a
     * paused OLD host (behind a recreated activity) changes nothing.
     */
    @Synchronized
    fun onHostPaused(host: ComponentActivity) {
        if (activity !== host) return
        clearPendingLocked()
    }

    /** Lifecycle: the destroyed host's state is fenced and its ref released. */
    @Synchronized
    fun onHostDestroyed(host: ComponentActivity) {
        if (activity !== host) return
        clearPendingLocked()
        backCallback = null
        activity = null
    }

    /**
     * A main-frame navigation started, or the channel moved to another
     * WebView (recreation): the consulted document is going away or gone, so
     * its decision is unknowable, its token must never be answered by the
     * new document, and its queued effects must never run. Cancel as UNKNOWN.
     */
    @Synchronized
    fun onFrameGenerationChanged() {
        clearPendingLocked()
    }

    /**
     * Whether [requestId] is STILL the one pending intent — the channel
     * plugin re-asks this before DELIVERING a queued `navigation.back` push:
     * if the deadline expired, a navigation fenced the generation or the host
     * paused between the decision to push and delivery, the event is dropped
     * instead of reaching a page whose answer can no longer be honored.
     */
    @Synchronized
    fun isBackIntentCurrent(requestId: String): Boolean = pendingId == requestId

    /**
     * One back press → one bounded typed consultation of the page. Public
     * for the instrumented evidence tests (the callback invokes it on the UI
     * thread; tests drive it from the instrumentation thread).
     */
    @Synchronized
    fun requestPageBackDecision() {
        if (pendingId != null) return // single-flight: one intent, one decision
        if (activity == null) return
        val requestId = mintRequestId()
        val generation = KeecoBridgePlugin.currentFrameGeneration()
        // Pending is set BEFORE the intent can possibly be answered, so even
        // a hypothetical synchronous reply cannot race the assignment.
        pendingId = requestId
        pendingGeneration = generation
        when (KeecoBridgePlugin.pushBackIntent(requestId)) {
            BackPushOutcome.PUSHED -> {
                val expire = Runnable { onDeadlineExpired(requestId) }
                deadline = expire
                mainHandler.postDelayed(expire, DECISION_DEADLINE_MS)
            }
            BackPushOutcome.PAGE_WITHOUT_CHANNEL ->
                // A document is loaded but never spoke on the channel: the
                // consultation could not even be delivered. UNKNOWN — clear
                // the pending (the press can be repeated) and preserve.
                clearPendingLocked()
            BackPushOutcome.PAGE_LOADING ->
                // A navigation started but nothing committed: the page's
                // state is unknown (it may be mid-reload with a drawer open
                // in the dying document). Preserve, allow retry.
                clearPendingLocked()
            BackPushOutcome.NO_LOADED_PAGE ->
                // No navigation EVER started on this channel: no UI owner
                // can exist. This is the only non-reply case that runs the
                // platform default back (reasoned fail-closed).
                clearPendingAndRunDefaultBackLocked()
        }
    }

    /**
     * The page's typed answer, relayed by KeecoNativeBridge after strict
     * payload validation. True iff the token matched the pending intent AND
     * the document generation is still the one that was asked; a stale,
     * late or foreign token changes nothing and reports failure typed.
     */
    @Synchronized
    fun consumeBackIntent(requestId: String, consumed: Boolean): Boolean {
        if (pendingId != requestId) return false
        if (KeecoBridgePlugin.currentFrameGeneration() != pendingGeneration) {
            clearPendingLocked()
            return false
        }
        clearPendingLocked()
        if (!consumed) performDefaultBackLocked()
        return true
    }

    /**
     * Deadline expiry is UNKNOWN, never "unconsumed": a page blocked in a
     * dirty confirmation or a busy JS thread must not lose the app. Clear
     * the pending so the press can be repeated; the late ack is refused.
     * A default back queued by an EARLIER press but not yet run is cancelled
     * too — after this point its "still valid" world may be gone.
     */
    @Synchronized
    private fun onDeadlineExpired(requestId: String) {
        if (pendingId != requestId) return
        clearPendingLocked()
    }

    @Synchronized
    private fun clearPendingLocked() {
        pendingId = null
        pendingGeneration = -1
        deadline?.let { mainHandler.removeCallbacks(it) }
        deadline = null
        queuedDefaultBack?.let { mainHandler.removeCallbacks(it) }
        queuedDefaultBack = null
    }

    @Synchronized
    private fun clearPendingAndRunDefaultBackLocked() {
        clearPendingLocked()
        performDefaultBackLocked()
    }

    /**
     * Steps aside exactly once; the system performs the default back. The
     * runnable captures the host, the callback AND the frame generation it
     * was queued under, and re-validates ALL of them at execution time: a
     * pause, recreation, channel move or navigation that happened in between
     * cancels the step-aside entirely (the press is answered UNKNOWN, never
     * re-decided here). performDefaultBackLocked is only ever called AFTER
     * clearPendingLocked, so at most ONE step-aside is queued at a time.
     */
    private fun performDefaultBackLocked() {
        val host = activity ?: return
        val callback = backCallback ?: return
        val generation = KeecoBridgePlugin.currentFrameGeneration()
        val stepAside = Runnable {
            val stillValid = synchronized(this) {
                if (queuedDefaultBack === null) return@synchronized false
                queuedDefaultBack = null
                activity === host &&
                    backCallback === callback &&
                    KeecoBridgePlugin.currentFrameGeneration() == generation &&
                    !host.isFinishing &&
                    !host.isDestroyed
            }
            if (!stillValid) return@Runnable
            callback.isEnabled = false
            host.onBackPressedDispatcher.onBackPressed()
            callback.isEnabled = true
        }
        queuedDefaultBack = stepAside
        mainHandler.post(stepAside)
    }

    private fun mintRequestId(): String {
        val bytes = ByteArray(16)
        random.nextBytes(bytes)
        val hex = StringBuilder(bytes.size * 2)
        for (value in bytes) {
            hex.append(Character.forDigit((value.toInt() shr 4) and 0xf, 16))
            hex.append(Character.forDigit(value.toInt() and 0xf, 16))
        }
        return "nbk-$hex"
    }
}
