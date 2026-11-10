package ac.cn.tlaic.keeco

import android.os.Looper
import android.view.WindowInsets
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Instrumented evidence for the hardware BACK adapter (bridge v1.4), against
 * the REAL activity, WebView, named channel and page carrier — but on a
 * TEST-ONLY controlled document (the debug asset
 * __keeco_back_fixture__.html), not the product UI.
 *
 * Why a fixture: the product page now carries a LIVE back-intent subscriber
 * (the shared overlay/router claims), so a test pointed at the real UI is
 * answered by that UI — a "silent page" premise would silently become
 * consumed:false and exit. The fixture is a TEST-ONLY debug asset
 * (src/debug/assets/public/__keeco_back_fixture__.html — release builds
 * never bundle it and the product UI never links it) served by the REAL
 * local server at the SAME verified local origin
 * (KeecoBridgePlugin.LOCAL_ORIGIN): the test navigates with loadUrl, so the
 * document-start carrier shim is injected, the ONE named channel accepts it
 * (exact origin, main frame), and the REAL load lifecycle
 * (onPageStarted/onPageFinished → LOADING/LOADED, generation fencing)
 * governs it. (A loadDataWithBaseURL fixture was tried first and NEVER
 * earned the channel — the synthetic navigation landed on
 * chrome-error://chromewebdata — which is exactly why the fixture now rides
 * the real server.) It contains no product code, records what the real
 * carrier delivered, earns the push proxy through a real host.describe, and
 * NEVER answers a back intent on its own: silence is deterministic, and
 * every answer is sent by the test through the real carrier. The product
 * UI's real-integration evidence stays with the manual on-device walk
 * (drawers, modals, keyboard), which this suite does not replace.
 *
 * Fresh-document proof (the race the previous suite died on): a marker
 * written into the old document is destroyed by the navigation that was
 * supposed to be awaited, and a readiness poll is satisfiable by the stale
 * document. Instead — as in WebViewHardeningInstrumentedTest — every load is
 * preceded by a NEW probe with a unique token installed as a
 * JavascriptInterface (only NEW documents bind it; the old document keeps
 * its old object), and readiness is the exact token observed together with
 * the LOADED state and the channel earned. The reload path swaps the probe
 * too, so a reload is proven fresh the same way.
 *
 * These pin the DECISION rules, not shapes:
 *
 *  - deadline expiry is UNKNOWN, never an exit: a page that stays silent
 *    past the deadline keeps the app alive and the press can be repeated
 *    (a fresh token is minted); the first test drives one press through the
 *    REAL back dispatcher on the UI thread (the production main-thread
 *    request path), the rest use the adapter's public entry directly;
 *    "kept alive" is asserted as REAL foreground evidence — RESUMED with
 *    window focus, read on the UI thread — because isFinishing=false alone
 *    proves nothing about the app still being in front;
 *  - consumed:true does nothing natively; consumed:false from the CURRENT
 *    pending token runs the platform default back once — asserted as REAL
 *    lifecycle evidence (exactly one ON_STOP). What the platform default
 *    then does is task-origin dependent and deliberately NOT pinned: a
 *    launcher-origin root is moved to the background on Android 12+ (the
 *    manual on-device walk covers that), while THIS instrumentation-
 *    launched task is finish()ed by the dispatcher's own default (observed
 *    isFinishing=true) — the adapter hands the press to
 *    host.onBackPressedDispatcher with its callback disabled and never
 *    calls finish itself, so the once-only DISPATCH is the invariant;
 *  - a stale/late token is refused typed with zero effects — including an
 *    ack that arrives after a RELOAD replaced the consulted document
 *    (generation fencing);
 *  - a second press while an intent is pending is single-flighted away;
 *  - QUEUED EFFECTS ARE FENCED: a queued platform-default back that is
 *    invalidated (generation change) before it runs never steps aside, and
 *    a queued intent push whose pending was cleared before delivery never
 *    reaches the page. These two park the main queue and settle the page's
 *    answer through the adapter's public consumeBackIntent entry — the
 *    carrier reply path runs ON that parked queue, so it cannot be used
 *    while the queue is held;
 *  - a page still LOADING (reload in flight) is UNKNOWN — the press is
 *    preserved, never an exit;
 *  - activity recreation fences all previous state (a fresh instance
 *    consults normally);
 *  - `ime.visibility` (v1.4) evidence is boundary-based: the carrier
 *    re-emits the CURRENT snapshot on EVERY verified main-frame message
 *    (so the fixture's record accumulates repeats), a fresh document's
 *    FIRST snapshot is checked against the window's ACTUAL insets (read on
 *    the UI thread — a reload may genuinely have dismissed the keyboard, so
 *    the truth is never assumed), and each transition assertion captures
 *    the current observation boundary BEFORE the real action and expects
 *    the FIRST observation at/after that boundary to carry the transition.
 *
 * Threading contract (as in WebViewHardeningInstrumentedTest): the WebView
 * is captured on the UI thread via scenario.onActivity, evaluate() only
 * POSTS and every wait/assert happens on the instrumentation thread. The
 * queued-effect tests deliberately PARK the main queue so a queued runnable
 * provably has not run when it is invalidated.
 */
@RunWith(AndroidJUnit4::class)
class BackNavigationInstrumentedTest {

    /**
     * JS-visible probe, ONE per loaded fixture document. The unique token is
     * readable only by a document that was loaded AFTER this probe was
     * installed (the old document keeps its old bound object), which is what
     * makes the fresh-document wait race-free. `done(correlation, value)`
     * completes only the future registered for that correlation in THIS
     * probe, so a late callback from a replaced document can never satisfy
     * the current test's request.
     *
     * The optional [gate] is the test-only load barrier: `holdGate()` (a
     * synchronous JavascriptInterface call on the WebView's bridge thread)
     * blocks the FIXTURE document's script until the test releases it, so
     * the real load completion — and the plugin's LOADING window — is held
     * open deterministically. The await is bounded so a lost release can
     * never wedge the renderer; probes without a gate return instantly.
     */
    private class Probe(val token: String, private val gate: CountDownLatch? = null) {
        private val pending = ConcurrentHashMap<String, CompletableFuture<String>>()

        fun expect(correlation: String): CompletableFuture<String> =
            pending.getOrPut(correlation) { CompletableFuture() }

        @JavascriptInterface
        fun token(): String = token

        @JavascriptInterface
        fun done(correlation: String, value: String) {
            pending[correlation]?.complete(value)
        }

        @JavascriptInterface
        fun holdGate() {
            gate?.await(15, TimeUnit.SECONDS)
        }
    }

    private class Harness(val scenario: ActivityScenario<MainActivity>, val webView: WebView) {
        var probe: Probe? = null
    }

    private companion object {
        const val DECISION_DEADLINE_MS = 350L
        const val PROBE_NAME = "keecoTestProbe"
        const val FIXTURE_PATH = "__keeco_back_fixture__.html"
        val FIXTURE_URL = KeecoBridgePlugin.LOCAL_ORIGIN + "/" + FIXTURE_PATH
        val PROBE_COUNTER = AtomicLong(0)
        val REQUEST_COUNTER = AtomicLong(0)
    }

    /**
     * Launches the REAL activity (its WebView already hosts the hardened
     * boundary: named channel, carrier shim, hardened client), then replaces
     * the product UI with the fixture over the same boundary and runs
     * [check] on the instrumentation thread.
     */
    private fun onFixture(check: (Harness) -> Unit) {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val installed = CompletableFuture<WebView>()
            scenario.onActivity { activity ->
                installed.complete(
                    activity.keeCoWebView ?: throw IllegalStateException("bridge/webview missing")
                )
            }
            val harness = Harness(scenario, installed.get(20, TimeUnit.SECONDS))
            try {
                loadFixtureInto(harness, reload = false)
                check(harness)
            } finally {
                harness.webView.post {
                    harness.webView.removeJavascriptInterface(PROBE_NAME)
                }
            }
        }
    }

    /**
     * Installs a probe with a FRESH token and loads the fixture. A real
     * main-frame navigation replaces whatever document is showing — the same
     * hardened-client boundary (onPageStarted/onPageFinished, generation
     * fencing) the product's loads and reloads use. The fixture is a REAL
     * locally-served same-origin asset (debug builds only), so loadUrl rides
     * the actual local server and document-start carrier injection. With
     * [reload] the WebView's own reload() re-fetches the current (fixture)
     * document — the reload path is exercised literally.
     */
    private fun loadFixtureInto(harness: Harness, reload: Boolean) {
        val probe = Probe("fixture-probe-" + PROBE_COUNTER.incrementAndGet())
        harness.webView.post {
            harness.webView.removeJavascriptInterface(PROBE_NAME)
            harness.webView.addJavascriptInterface(probe, PROBE_NAME)
            if (reload) {
                harness.webView.reload()
            } else {
                harness.webView.loadUrl(FIXTURE_URL)
            }
        }
        harness.probe = probe
        awaitFixtureLoaded(harness)
    }

    /**
     * Bounded, SECRET-FREE readiness evidence for a failed fixture load: the
     * WebView's current URL, the plugin's real load state, the fixture
     * document's own diagnostics (href/origin/carrier presence/readyState/
     * one-line error) and whether the current probe token answers. Nothing
     * here reads page content beyond those bounded fields.
     */
    private fun fixtureDiagnostics(harness: Harness): String {
        val document = try {
            evaluate(harness.webView, "JSON.stringify(window.__fixtureDiag || null)")
        } catch (error: Exception) {
            "unavailable: " + error.javaClass.simpleName
        }
        val url = AtomicReference<String?>(null)
        try {
            harness.scenario.onActivity { activity -> url.set(activity.keeCoWebView?.url) }
        } catch (_: IllegalStateException) {
            // The scenario's activity is gone; the WebView URL stays null.
        }
        return " (url=" + url.get() +
            ", state=" + KeecoBridgePlugin.mainFrameLoadStateForTest() +
            ", fixture=" + document + ")"
    }

    /**
     * Bounded poll until the FRESH fixture document is provably in charge:
     * the NEW probe's exact token is readable (only a document loaded after
     * the probe was installed can see it — the replaced document keeps its
     * old object and answers with the old token), the main frame COMMITTED
     * (LOADING → LOADED through the real lifecycle), and the carrier earned
     * the push proxy (the real host.describe settled). Each stage reports the
     * bounded diagnostics above on failure instead of a bare timeout.
     */
    private fun awaitFixtureLoaded(harness: Harness) {
        val probe = harness.probe ?: throw IllegalStateException("no probe installed")
        awaitCondition(
            "the fresh fixture document never loaded",
            diagnostics = { fixtureDiagnostics(harness) }
        ) {
            evaluate(
                harness.webView,
                "typeof $PROBE_NAME === 'object' && $PROBE_NAME.token ? " +
                    "String($PROBE_NAME.token()) : ''"
            ) == probe.token
        }
        awaitCondition(
            "the fixture document never committed",
            diagnostics = { fixtureDiagnostics(harness) }
        ) {
            KeecoBridgePlugin.mainFrameLoadStateForTest() == MainFrameLoadState.LOADED
        }
        awaitCondition(
            "the fixture carrier never earned the channel",
            diagnostics = { fixtureDiagnostics(harness) }
        ) {
            evaluate(harness.webView, "String(window.__fixtureReady || '')") == "true"
        }
    }

    /**
     * Evaluates JS (posted to the UI thread, awaited from the CALLING
     * thread — never called from the UI thread) and decodes the returned
     * JSON value with a real decoder.
     */
    private fun evaluate(webView: WebView, script: String): String {
        assertTrue(
            "tests must not evaluate from the UI thread",
            Looper.myLooper() != Looper.getMainLooper()
        )
        val result = CompletableFuture<String>()
        webView.post {
            webView.evaluateJavascript(script) { value -> result.complete(value) }
        }
        val raw = result.get(20, TimeUnit.SECONDS)
        val decoded = JSONTokener(raw).nextValue()
        return decoded?.toString() ?: "null"
    }

    /**
     * Bounded poll (200ms steps, 20s cap) until [probe] is true. On failure
     * the message carries [diagnostics]' bounded evidence (evaluated only
     * then, never while the poll is succeeding).
     */
    private fun awaitCondition(
        message: String,
        diagnostics: () -> String = { "" },
        probe: () -> Boolean
    ) {
        val deadline = System.currentTimeMillis() + 20_000
        while (System.currentTimeMillis() < deadline) {
            if (probe()) return
            Thread.sleep(200)
        }
        throw AssertionError(message + diagnostics())
    }

    /** Bounded poll until the page observed [count] intent tokens. */
    private fun awaitIntents(harness: Harness, count: Int): List<String> {
        var tokens = intentsObservedBy(harness)
        awaitCondition("expected $count back intents, saw ${tokens.size}") {
            tokens = intentsObservedBy(harness)
            tokens.size >= count
        }
        return tokens
    }

    private fun intentsObservedBy(harness: Harness): List<String> {
        val raw = evaluate(harness.webView, "JSON.stringify(window.__backIntents || [])")
        val array = JSONArray(JSONTokener(raw).nextValue().toString())
        return List(array.length()) { index -> array.getString(index) }
    }

    /**
     * The window's ACTUAL IME visibility, read from the platform's own root
     * insets on the UI thread. This is the truth the pushed snapshots are
     * checked against — never an assumption about what a reload left behind.
     */
    private fun actualImeOpen(harness: Harness): Boolean {
        val open = AtomicBoolean(false)
        harness.scenario.onActivity { activity ->
            val root = activity.window?.decorView
            open.set(
                root != null &&
                    ViewCompat.getRootWindowInsets(root)
                        ?.isVisible(WindowInsetsCompat.Type.ime()) == true
            )
        }
        return open.get()
    }

    /**
     * Bounded poll until the FIRST ime.visibility observation at/after the
     * [boundary] carries [open]. The boundary is captured by the caller
     * BEFORE the real action, so repeated describe snapshots recorded
     * earlier can never satisfy (or permanently defeat) the wait — the next
     * observation the carrier delivers after the action is exactly what is
     * asserted.
     */
    private fun awaitImeTransitionAfter(harness: Harness, boundary: Int, open: Boolean) {
        awaitCondition("expected ime.visibility open=$open as the first observation after $boundary") {
            imeStatesObservedBy(harness).drop(boundary).firstOrNull() == open
        }
    }

    private fun imeStatesObservedBy(harness: Harness): List<Boolean> {
        val raw = evaluate(harness.webView, "JSON.stringify(window.__imeStates || [])")
        val array = JSONArray(JSONTokener(raw).nextValue().toString())
        return List(array.length()) { index -> array.getBoolean(index) }
    }

    /**
     * Sends one typed consume reply from the FIXTURE through the real carrier
     * and returns the reply envelope the native side answered with. The
     * completion rides the CURRENT probe's correlation registry, so it can
     * only be satisfied by the document actually in charge.
     */
    private fun sendConsumeReply(
        harness: Harness,
        requestId: String,
        consumed: Boolean
    ): JSONObject {
        val probe = harness.probe ?: throw IllegalStateException("no probe installed")
        val correlation = "back-" + REQUEST_COUNTER.incrementAndGet()
        val key = "nb-" + REQUEST_COUNTER.incrementAndGet().toString().padStart(16, '0')
        val future = probe.expect(correlation)
        evaluate(
            harness.webView,
            """
            (function () {
              window.__keecoNativeBridge.request({
                kind: 'request', protocol: { major: 1, minor: 4 },
                key: '$key', operation: 'navigation.back.consume',
                payload: { requestId: '$requestId', consumed: $consumed }
              }).then(function (r) {
                $PROBE_NAME.done('$correlation', JSON.stringify({
                  kind: r && r.kind,
                  acknowledged: !!(r && r.result && r.result.acknowledged)
                }));
              }, function () {
                $PROBE_NAME.done('$correlation', '{"kind":"rejected"}');
              });
            })();
            """.trimIndent().replace("\n", " ")
        )
        return JSONObject(future.get(20, TimeUnit.SECONDS))
    }

    /**
     * REAL foreground evidence, read on the UI thread: the activity is
     * alive, RESUMED and holds window focus. isFinishing=false alone proves
     * nothing about the app still being in front (the Android 12+ default
     * root BACK moves the task to the background WITHOUT finishing), so
     * every "press preserved the app" assertion uses this instead. Only
     * called while the scenario's activity exists (never after destruction).
     */
    private fun isForeground(harness: Harness): Boolean {
        val foreground = AtomicBoolean(false)
        harness.scenario.onActivity { activity ->
            foreground.set(
                !activity.isFinishing &&
                    !activity.isDestroyed &&
                    activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
                    activity.hasWindowFocus()
            )
        }
        return foreground.get()
    }

    private fun assertStillForeground(harness: Harness, because: String) {
        Thread.sleep(500)
        assertTrue(because, isForeground(harness))
    }

    /** Focuses the fixture's real editable; the IME tests show/hide from there. */
    private fun focusFixtureInput(harness: Harness) {
        val focused = evaluate(
            harness.webView,
            "(function () {" +
                "var input = document.getElementById('keeco-fixture-input');" +
                "input.focus();" +
                "return document.activeElement === input ? 'focused' : 'no';" +
                "})()"
        )
        assertEquals("focused", focused)
    }

    private fun setIme(harness: Harness, show: Boolean) {
        harness.scenario.onActivity { activity ->
            if (show) {
                activity.window?.insetsController?.show(WindowInsets.Type.ime())
            } else {
                activity.window?.insetsController?.hide(WindowInsets.Type.ime())
            }
        }
    }

    /**
     * Parks the main queue for up to [holdMs]: every runnable posted AFTER
     * this point (queued default backs, queued intent pushes) provably has
     * NOT run when the latch is still held. [hold] runs on the
     * instrumentation thread with the queue parked; whatever it queues is
     * fenced while parked, and [release] runs after the park lifts.
     */
    private fun withParkedMainQueue(
        harness: Harness,
        holdMs: Long,
        hold: () -> Unit,
        release: () -> Unit
    ) {
        val park = CountDownLatch(1)
        harness.webView.post { park.await(holdMs, TimeUnit.MILLISECONDS) }
        // Give the park runnable a moment to reach the front of the queue.
        Thread.sleep(100)
        try {
            hold()
        } finally {
            park.countDown()
        }
        release()
    }

    @Test
    fun deadlineExpiryIsUnknownNotExitAndAllowsRetry() {
        onFixture { harness ->
            // The PRODUCTION entry: a real dispatcher press on the UI thread
            // runs the adapter's registered callback — the main-thread
            // request path every actual hardware BACK takes.
            harness.scenario.onActivity { activity ->
                activity.onBackPressedDispatcher.onBackPressed()
            }
            val tokens = awaitIntents(harness, 1)
            // NO reply: the deadline must expire as UNKNOWN — the app stays
            // in the foreground and the press can be repeated with a FRESH
            // token.
            Thread.sleep(DECISION_DEADLINE_MS + 450)
            assertStillForeground(harness, "a silent page must never cost the app the foreground")
            KeecoBackNavigation.requestPageBackDecision()
            val after = awaitIntents(harness, 2)
            assertEquals(tokens[0], after[0])
            assertTrue("a retry must mint a fresh token", after[1] != after[0])
            // The retried intent is still pending: answer it consumed.
            val reply = sendConsumeReply(harness, after[1], consumed = true)
            assertEquals("result", reply.getString("kind"))
            assertEquals(true, reply.getBoolean("acknowledged"))
        }
    }

    @Test
    fun explicitUnconsumedRunsPlatformDefaultBackExactlyOnce() {
        onFixture { harness ->
            // ONE real ON_STOP is the platform's own default-back evidence,
            // tallied BEFORE the decision so no dispatch can be missed.
            // What the platform default DOES after that is task-origin
            // dependent and NOT ours to assert as one fixed outcome: for a
            // launcher-origin task root on Android 12+ it moves the TASK to
            // the background (isFinishing stays false), but for THIS
            // instrumentation-launched task the dispatcher's default (the
            // adapter disables its own callback and hands the press to
            // host.onBackPressedDispatcher) finish()es the root — observed
            // on-device: isFinishing=true. Either way the adapter itself
            // never calls finish, and the evidence that the DEFAULT ran —
            // and ran exactly once — is the ON_STOP tally.
            val stops = AtomicInteger(0)
            harness.scenario.onActivity { activity ->
                activity.lifecycle.addObserver(
                    object : DefaultLifecycleObserver {
                        override fun onStop(owner: LifecycleOwner) {
                            stops.incrementAndGet()
                        }
                    }
                )
            }
            KeecoBackNavigation.requestPageBackDecision()
            val token = awaitIntents(harness, 1)[0]
            val reply = sendConsumeReply(harness, token, consumed = false)
            assertEquals("result", reply.getString("kind"))
            // The page explicitly declined: the platform default back runs —
            // the ONLY non-owner exit path, observed as the real lifecycle
            // transition it actually performs, exactly once.
            awaitCondition("explicit unconsumed must dispatch the platform default back") {
                stops.get() >= 1
            }
            assertEquals("one press must produce exactly one default-back dispatch", 1, stops.get())
        }
    }

    @Test
    fun staleOrLateTokenIsRefusedTypedWithNoExit() {
        onFixture { harness ->
            KeecoBackNavigation.requestPageBackDecision()
            awaitIntents(harness, 1)
            // A well-formed nbk- token that is NOT the pending one: typed
            // failure, zero effects.
            val foreign = sendConsumeReply(harness, "nbk-" + "0".repeat(32), consumed = false)
            assertEquals("failure", foreign.getString("kind"))
            // Past the deadline the pending is gone: even the TRUE token is
            // now stale, and still nothing exits.
            Thread.sleep(DECISION_DEADLINE_MS + 300)
            val token = awaitIntents(harness, 1)[0]
            val late = sendConsumeReply(harness, token, consumed = false)
            assertEquals("failure", late.getString("kind"))
            assertStillForeground(harness, "a stale/late ack must never leave the foreground")
        }
    }

    @Test
    fun duplicatePressWhilePendingIsSingleFlighted() {
        onFixture { harness ->
            KeecoBackNavigation.requestPageBackDecision()
            KeecoBackNavigation.requestPageBackDecision()
            KeecoBackNavigation.requestPageBackDecision()
            val tokens = awaitIntents(harness, 1)
            assertEquals(1, tokens.size)
            sendConsumeReply(harness, tokens[0], consumed = true)
        }
    }

    @Test
    fun reloadCancelsPendingAsUnknownAndStaleAckHasNoEffect() {
        onFixture { harness ->
            KeecoBackNavigation.requestPageBackDecision()
            val token = awaitIntents(harness, 1)[0]
            // A REAL reload of the fixture: the consulted document is
            // replaced, so the pending intent becomes UNKNOWN and its token
            // can never be honored. The fresh-token probe proves the NEW
            // document (not the stale one) is the one in charge.
            loadFixtureInto(harness, reload = true)
            val stale = sendConsumeReply(harness, token, consumed = false)
            assertEquals("failure", stale.getString("kind"))
            assertStillForeground(
                harness,
                "an ack from a replaced document must never leave the foreground"
            )
            // The NEW document consults normally with a fresh token.
            KeecoBackNavigation.requestPageBackDecision()
            val fresh = awaitIntents(harness, 1)
            assertEquals(1, fresh.size)
            assertTrue(fresh[0] != token)
            val reply = sendConsumeReply(harness, fresh[0], consumed = true)
            assertEquals("result", reply.getString("kind"))
        }
    }

    @Test
    fun queuedDefaultBackInvalidatedBeforeExecutionNeverStepsAside() {
        onFixture { harness ->
            KeecoBackNavigation.requestPageBackDecision()
            val token = awaitIntents(harness, 1)[0]
            // The page declined; the step-aside is QUEUED on the main queue —
            // but the queue is parked, so it has not run. A main-frame
            // navigation fences the press's world (generation change) BEFORE
            // the runnable executes: it must be cancelled, not merely
            // re-checked late. (The carrier reply path runs ON this parked
            // queue; the adapter's public entry is exactly what it invokes.)
            withParkedMainQueue(
                harness,
                holdMs = 2_000,
                hold = {
                    assertTrue(KeecoBackNavigation.consumeBackIntent(token, consumed = false))
                    // The main-frame navigation the default back must not
                    // survive (same call the hardened client makes on
                    // onPageStarted).
                    KeecoBackNavigation.onFrameGenerationChanged()
                },
                release = {}
            )
            assertStillForeground(
                harness,
                "a queued default back invalidated before execution must never leave the foreground"
            )
            // The adapter still consults normally afterwards.
            KeecoBackNavigation.requestPageBackDecision()
            val fresh = awaitIntents(harness, 1)
            sendConsumeReply(harness, fresh[0], consumed = true)
        }
    }

    @Test
    fun queuedIntentPushDroppedWhenPendingClearedBeforeDelivery() {
        onFixture { harness ->
            // The press DECIDES to push, but the queue is parked so the
            // delivery runnable has not run. Clearing the pending (here: the
            // same generation fence a reload/pause triggers) must drop the
            // queued delivery entirely — the page never sees the intent.
            // (Direct adapter entries for the same parked-queue reason as
            // above; the delivery under test is the plugin's own queued
            // push, still exercised for real.)
            withParkedMainQueue(
                harness,
                holdMs = 2_000,
                hold = {
                    KeecoBackNavigation.requestPageBackDecision()
                    // Fence exactly as a reload/pause would: the queued
                    // delivery must be dropped by the pending re-check.
                    KeecoBackNavigation.onFrameGenerationChanged()
                },
                release = {}
            )
            assertStillForeground(
                harness,
                "an undelivered intent must never leave the foreground"
            )
            assertEquals(
                "a fenced queued push must never reach the page",
                0,
                intentsObservedBy(harness).size
            )
            // And the next press consults normally with a fresh token.
            KeecoBackNavigation.requestPageBackDecision()
            val fresh = awaitIntents(harness, 1)
            assertEquals(1, fresh.size)
            sendConsumeReply(harness, fresh[0], consumed = true)
        }
    }

    @Test
    fun pageStillLoadingIsUnknownNeverExit() {
        onFixture { harness ->
            // DETERMINISTIC LOADING proof (no timing race): the fixture
            // holds its OWN load completion through the test-only probe
            // gate — a synchronous JavascriptInterface call delays the
            // document's script, so the REAL load lifecycle (onPageStarted
            // → LOADING, nothing committed) stays open until the test
            // releases it. The press provably happens while the plugin's
            // state is LOADING, mid real navigation of the served fixture,
            // and must be UNKNOWN — no delivery, no platform default back,
            // app preserved.
            val gate = CountDownLatch(1)
            val probe = Probe("fixture-probe-" + PROBE_COUNTER.incrementAndGet(), gate)
            harness.webView.post {
                harness.webView.removeJavascriptInterface(PROBE_NAME)
                harness.webView.addJavascriptInterface(probe, PROBE_NAME)
                harness.webView.loadUrl(FIXTURE_URL)
            }
            harness.probe = probe
            try {
                awaitCondition(
                    "the gated fixture never entered the LOADING window",
                    diagnostics = { fixtureDiagnostics(harness) }
                ) {
                    KeecoBridgePlugin.mainFrameLoadStateForTest() == MainFrameLoadState.LOADING
                }
                KeecoBackNavigation.requestPageBackDecision()
                // Preserved — never an exit — while PROVABLY still LOADING
                // (the gate holds the load open across this whole wait).
                assertStillForeground(
                    harness,
                    "a LOADING page must never be treated as no-UI"
                )
            } finally {
                // Bounded release: the gate can never outlive the test.
                gate.countDown()
            }
            awaitFixtureLoaded(harness)
            assertEquals(
                "a press during LOADING must never be delivered",
                0,
                intentsObservedBy(harness).size
            )
            // The fresh document consults normally: state is not stuck.
            KeecoBackNavigation.requestPageBackDecision()
            val fresh = awaitIntents(harness, 1)
            sendConsumeReply(harness, fresh[0], consumed = true)
        }
    }

    @Test
    fun imeVisibilityPushesReachThePageOnTransition() {
        onFixture { harness ->
            // The fresh document's FIRST snapshot (sent when its
            // host.describe earned the channel) must agree with the window's
            // ACTUAL insets at that moment — the truth is read from the
            // platform, never assumed (the environment decides whether a
            // keyboard is showing when the fixture loads).
            awaitCondition("the fixture never recorded its initial ime snapshot") {
                imeStatesObservedBy(harness).isNotEmpty()
            }
            assertEquals(
                "the fresh-document snapshot must equal the window's actual insets",
                actualImeOpen(harness),
                imeStatesObservedBy(harness).first()
            )
            focusFixtureInput(harness)
            // If the environment started with the keyboard open, close it
            // first so the show below is a REAL transition.
            if (actualImeOpen(harness)) {
                val beforeInitialHide = imeStatesObservedBy(harness).size
                setIme(harness, show = false)
                awaitImeTransitionAfter(harness, beforeInitialHide, open = false)
            }
            // Show through the window's insets controller — the same insets
            // the activity's WebView listener reads. The boundary captured
            // BEFORE the action is what the transition is searched after, so
            // the describe snapshots the fixture already recorded can
            // neither satisfy nor permanently defeat the wait (the carrier
            // re-emits the current snapshot on every verified message).
            val beforeShow = imeStatesObservedBy(harness).size
            setIme(harness, show = true)
            awaitImeTransitionAfter(harness, beforeShow, open = true)
            // Hide: the transition must push open=false to the page.
            val beforeHide = imeStatesObservedBy(harness).size
            setIme(harness, show = false)
            awaitImeTransitionAfter(harness, beforeHide, open = false)
        }
    }

    @Test
    fun imeVisibilitySnapshotReachesAFreshDocumentThatEarnsTheChannel() {
        // The reload path a ROTATED keyboard (or any reload with the IME
        // open) depends on: no transition happens, so the fresh document
        // must receive the CURRENT state as a snapshot the moment it earns
        // the channel — and that snapshot must match the window's ACTUAL
        // insets (a reload may genuinely have dismissed the keyboard, so
        // the truth is read, never assumed to be "still open").
        onFixture { harness ->
            focusFixtureInput(harness)
            val beforeShow = imeStatesObservedBy(harness).size
            setIme(harness, show = true)
            awaitImeTransitionAfter(harness, beforeShow, open = true)
            // Reload with the IME open. The fresh-token probe proves the NEW
            // document; its host.describe earns the push proxy, which is
            // where the snapshot push fires.
            loadFixtureInto(harness, reload = true)
            awaitCondition("the reloaded fixture never recorded its ime snapshot") {
                imeStatesObservedBy(harness).isNotEmpty()
            }
            // A reload may genuinely dismiss the keyboard WHILE the fresh
            // document is earning the channel: the snapshot then truthfully
            // said open=true at earn time and the close transition push
            // follows moments later. So the assertion is a bounded wait for
            // the record's LATEST state to converge with the window's ACTUAL
            // insets (the truth read from the platform every poll, never
            // assumed) — a record that never converges is a stale or missed
            // push and fails here.
            awaitCondition(
                "the post-reload ime record must converge with the window's actual insets"
            ) {
                imeStatesObservedBy(harness).lastOrNull() == actualImeOpen(harness)
            }
            // The keyboard still answers REAL transitions after the reload,
            // and the environment is restored (keyboard closed) either way:
            // if the reload dismissed it, run a REAL show first so the hide
            // below is an actual transition (both directions proven on the
            // fresh document). Ends closed.
            if (!actualImeOpen(harness)) {
                val beforeReopen = imeStatesObservedBy(harness).size
                setIme(harness, show = true)
                awaitImeTransitionAfter(harness, beforeReopen, open = true)
            }
            val beforeHide = imeStatesObservedBy(harness).size
            setIme(harness, show = false)
            awaitImeTransitionAfter(harness, beforeHide, open = false)
        }
    }

    @Test
    fun activityRecreationFencesPreviousState() {
        // Instance 1: leave an intent deliberately PENDING, then destroy.
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val installed = CompletableFuture<WebView>()
            scenario.onActivity { activity ->
                installed.complete(
                    activity.keeCoWebView ?: throw IllegalStateException("webview missing")
                )
            }
            val harness = Harness(scenario, installed.get(20, TimeUnit.SECONDS))
            try {
                loadFixtureInto(harness, reload = false)
                KeecoBackNavigation.requestPageBackDecision()
                awaitIntents(harness, 1)
            } finally {
                harness.webView.post {
                    harness.webView.removeJavascriptInterface(PROBE_NAME)
                }
            }
        }
        // Instance 2: the recreated activity consults normally — no pending,
        // deadline or token leaked from the previous instance.
        onFixture { second ->
            KeecoBackNavigation.requestPageBackDecision()
            val token = awaitIntents(second, 1)[0]
            val reply = sendConsumeReply(second, token, consumed = true)
            assertEquals("result", reply.getString("kind"))
            assertEquals(true, reply.getBoolean("acknowledged"))
        }
    }
}
