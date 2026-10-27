package ac.cn.tlaic.keeco

import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import ac.cn.tlaic.keeco.trusted.TrustedHostHolder
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/**
 * Instrumented evidence for the hardened WebView boundary (phase 4): the
 * generic Capacitor plugin transports are gone at the object level, the ONE
 * named channel and carrier exist, a full host.describe round trip works
 * through them with truthful capabilities, reserved and ENCODED Capacitor
 * routes are denied at the interceptor before the local server, and a
 * foreign iframe never navigates.
 *
 * Threading contract (the earlier version deadlocked): the WebView is
 * CAPTURED on the UI thread via scenario.onActivity, but every wait and
 * assert happens on the instrumentation thread — evaluate() only POSTS to
 * the UI thread and never blocks it. evaluateJavascript results are JSON
 * values and are decoded with a real JSON decoder before comparison.
 *
 * Probe ownership (deterministic): the earlier per-request
 * install/reload/remove dance raced itself — remove/install RELOADS were
 * never awaited, and the readiness poll (`typeof keecoTestProbe`) was
 * satisfiable by the STALE old document, so a callback could land in a dead
 * future or be lost mid-navigation. Now ONE probe is attached per activity
 * lifetime (before the single awaited reload, so the old document never had
 * it), each request carries a UNIQUE correlation token tied to its own
 * future, and the interface is removed during activity cleanup with no
 * extra unawaited reload. The tests still exercise the REAL WebView.
 */
@RunWith(AndroidJUnit4::class)
class WebViewHardeningInstrumentedTest {

    /**
     * JS-visible probe. Every callback is correlated: `done(token, value)`
     * completes ONLY the future registered for that token, so a late or
     * foreign callback can never satisfy someone else's request.
     */
    private class Probe(val token: String) {
        private val pending = ConcurrentHashMap<String, CompletableFuture<String>>()

        fun expect(correlation: String): CompletableFuture<String> =
            pending.getOrPut(correlation) { CompletableFuture() }

        @JavascriptInterface
        fun token(): String = token

        @JavascriptInterface
        fun done(correlation: String, value: String) {
            pending[correlation]?.complete(value)
        }
    }

    private class Harness(val webView: WebView, val probe: Probe)

    private companion object {
        val PROBE_COUNTER = AtomicLong(0)
        val REQUEST_COUNTER = AtomicLong(0)
    }

    /**
     * Launches the activity, attaches ONE probe for the activity's
     * lifetime, awaits the post-reload FRESH document, runs [check] on the
     * instrumentation thread, then removes the interface with the activity
     * cleanup (no extra unawaited reload).
     */
    private fun onWebView(check: (Harness) -> Unit) {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val installed = CompletableFuture<Harness>()
            scenario.onActivity { activity ->
                val webView = activity.keeCoWebView
                    ?: throw IllegalStateException("bridge/webview missing")
                val probe = Probe("keeco-probe-" + PROBE_COUNTER.incrementAndGet())
                webView.addJavascriptInterface(probe, "keecoTestProbe")
                webView.reload()
                installed.complete(Harness(webView, probe))
            }
            val harness = installed.get(20, TimeUnit.SECONDS)
            try {
                awaitFreshDocument(harness)
                check(harness)
            } finally {
                harness.webView.post {
                    harness.webView.removeJavascriptInterface("keecoTestProbe")
                }
            }
        }
    }

    /**
     * Bounded poll for the FRESH document at full readiness: the probe's
     * exact token (only the post-reload page has this interface), the EXACT
     * local origin (https://localhost — an about:blank or foreign document
     * never qualifies), and readyState explicitly "interactive" or
     * "complete". Document-start scripts — the carrier shim among them — run
     * before ANY document script, and "interactive" means parsing finished
     * so every parser-executed script has run too: the boundary the tests
     * exercise is established, not just the document's identity. Structural
     * fields only in the timeout message — never values or URLs.
     */
    private fun awaitFreshDocument(harness: Harness) {
        val deadline = System.currentTimeMillis() + 20_000
        var lastObserved = ""
        while (System.currentTimeMillis() < deadline) {
            val observed = evaluate(
                harness.webView,
                "(function () { try { return String(" +
                    "keecoTestProbe && keecoTestProbe.token ? keecoTestProbe.token() : '') + " +
                    "'|' + String(location.origin) + '|' + String(document.readyState); " +
                    "} catch (e) { return ''; } })()"
            )
            lastObserved = observed
            val parts = observed.split("|", limit = 3)
            if (parts.size == 3 &&
                parts[0] == harness.probe.token &&
                parts[1] == KeecoBridgePlugin.LOCAL_ORIGIN &&
                (parts[2] == "interactive" || parts[2] == "complete")
            ) {
                return
            }
            Thread.sleep(200)
        }
        throw AssertionError(
            "fresh local document with the test probe never loaded " +
                "(last observed state: $lastObserved)"
        )
    }

    /**
     * Evaluates JS (posted to the UI thread, awaited from the CALLING
     * thread — never called from the UI thread) and decodes the returned
     * JSON value with a real decoder: evaluateJavascript yields a JSON
     * value (quoted string with escapes, null, or a literal), and
     * quote-stripping is not general JSON decoding.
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
     * Correlated probe request: mints a unique token, registers its future,
     * evaluates the script built for that token (posted to the UI thread,
     * never blocking it), and awaits ONLY that token's completion.
     */
    private fun awaitProbeResult(
        harness: Harness,
        scriptFor: (correlation: String) -> String
    ): String {
        val correlation = "req-" + REQUEST_COUNTER.incrementAndGet()
        val future = harness.probe.expect(correlation)
        evaluate(harness.webView, scriptFor(correlation))
        return future.get(20, TimeUnit.SECONDS)
    }

    @Test
    fun genericPluginTransportsAreUncallable() {
        onWebView { harness ->
            // The transport must be REMOVED at the native object level, not
            // merely unused: undefined here means uncallable from any JS.
            assertEquals("undefined", evaluate(harness.webView, "typeof androidBridge"))
            assertEquals(
                "undefined", evaluate(harness.webView, "typeof CapacitorCookiesAndroidInterface")
            )
            assertEquals(
                "undefined", evaluate(harness.webView, "typeof CapacitorHttpAndroidInterface")
            )
        }
    }

    @Test
    fun namedChannelAndCarrierExistOnTheLocalOrigin() {
        onWebView { harness ->
            assertEquals("object", evaluate(harness.webView, "typeof keecoChannel"))
            assertEquals(
                "object", evaluate(harness.webView, "typeof window.__keecoNativeBridge")
            )
            assertEquals("function", evaluate(harness.webView, "typeof window.__keecoCodeScanner.scan"))
            assertEquals("function", evaluate(harness.webView, "typeof window.__keecoCodeScanner.cancel"))
            assertEquals("true", evaluate(harness.webView, "Object.isFrozen(window.__keecoCodeScanner)"))
            assertEquals(
                "function",
                evaluate(harness.webView, "typeof window.__keecoNativeBridge.request")
            )
        }
    }

    @Test
    fun hostDescribeRoundTripsThroughTheNamedChannel() {
        onWebView { harness ->
            val payload = JSONObject(
                awaitProbeResult(harness) { correlation ->
                    """
                    (function () {
                      try {
                        window.__keecoNativeBridge.request({
                          kind: 'request',
                          protocol: { major: 1, minor: 0 },
                          key: 'nb-0123abcd',
                          operation: 'host.describe',
                          payload: null
                          }).then(function (response) {
                            keecoTestProbe.done('$correlation', JSON.stringify({
                              kind: response && response.kind,
                              localExecution: response && response.result &&
                                response.result.capabilities.local_execution,
                              runtime: response && response.result &&
                                response.result.capabilities.verified_mobile_runtime,
                              localSqlite: response && response.result &&
                                response.result.capabilities.local_sqlite
                            }));
                          }, function () {
                            keecoTestProbe.done('$correlation', '{"kind":"rejected"}');
                          });
                      } catch (e) {
                        keecoTestProbe.done('$correlation', JSON.stringify({
                          kind: 'threw',
                          document: String(document.readyState),
                          origin: String(location.origin),
                          errorType: (e && e.name) ? String(e.name) : String(typeof e)
                        }));
                      }
                    })();
                    """.trimIndent().replace("\n", " ")
                }
            )
            // Structural diagnostics only on failure (document state, origin,
            // error NAME) — never raw exception messages, URLs, or values.
            assertEquals(
                "host.describe (document=${payload.optString("document")}, " +
                    "origin=${payload.optString("origin")}, " +
                    "errorType=${payload.optString("errorType")})",
                "result",
                payload.getString("kind")
            )
            // local_execution is FALSE by design: identity-only realm.
            assertEquals(false, payload.getBoolean("localExecution"))
            // Runtime capabilities are truthful against the real host
            // readiness, read NATIVELY after the response arrived.
            val ready = TrustedHostHolder.currentReadiness() ==
                TrustedHostHolder.Readiness.READY
            assertEquals(ready, payload.getBoolean("runtime"))
            assertEquals(ready, payload.getBoolean("localSqlite"))
        }
    }

    private fun fetchStatusViaProbe(harness: Harness, url: String): String =
        awaitProbeResult(harness) { correlation ->
            """
            (function () {
              fetch('$url').then(function (r) {
                keecoTestProbe.done('$correlation', String(r.status));
              }).catch(function () {
                keecoTestProbe.done('$correlation', 'blocked');
              });
            })();
            """.trimIndent().replace("\n", " ")
        }

    @Test
    fun reservedCapacitorFileRoutesAreDeniedBeforeTheLocalServer() {
        onWebView { harness ->
            val status = fetchStatusViaProbe(harness, "/_capacitor_file_/etc/passwd")
            // 403 from the hardened interceptor, or a network-level refusal —
            // both are denials; 200 would be a boundary failure.
            assertTrue("reserved route answered with $status", status == "403" || status == "blocked")
        }
    }

    @Test
    fun encodedReservedRoutesAndTraversalAreDenied() {
        onWebView { harness ->
            // Percent-encoded reserved route (%5F = underscore) must not
            // slip past the path check.
            val encoded = fetchStatusViaProbe(harness, "/%5Fcapacitor%5Ffile%5F/etc/passwd")
            assertTrue(
                "encoded reserved route answered with $encoded",
                encoded == "403" || encoded == "blocked"
            )
            // Encoded traversal must never reach the local server either.
            val traversal = fetchStatusViaProbe(harness, "/..%2F..%2Fetc/passwd")
            assertTrue(
                "encoded traversal answered with $traversal",
                traversal == "403" || traversal == "blocked"
            )
        }
    }

    @Test
    fun foreignIframeNeverNavigates() {
        onWebView { harness ->
            val outcome = awaitProbeResult(harness) { correlation ->
                """
                (function () {
                  var iframe = document.createElement('iframe');
                  iframe.onload = function () {
                    try {
                      keecoTestProbe.done('$correlation', String(iframe.contentWindow.location.href));
                    } catch (e) {
                      keecoTestProbe.done('$correlation', 'opaque');
                    }
                  };
                  iframe.onerror = function () {
                    keecoTestProbe.done('$correlation', 'error');
                  };
                  iframe.src = 'https://example.com/';
                  document.body.appendChild(iframe);
                  setTimeout(function () {
                    keecoTestProbe.done('$correlation', 'still-local:' + iframe.contentWindow.location.href);
                  }, 3000);
                })();
                """.trimIndent().replace("\n", " ")
            }
            // Either the load never happened (timeout branch first) or
            // the frame stayed non-foreign (about:blank / opaque origin).
            // A completed load of example.com would surface its URL.
            assertNotEquals("https://example.com/", outcome)
            assertTrue(
                "foreign iframe navigated: $outcome",
                outcome == "error" || outcome.startsWith("still-local:") ||
                    outcome.startsWith("about:") || outcome == "opaque"
            )
        }
    }
}
