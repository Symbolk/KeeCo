package ac.cn.tlaic.keeco

import android.content.Intent
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeWebViewClient
import com.getcapacitor.Plugin
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.ByteArrayInputStream

/**
 * KeeCo named WebView boundary (phase 4).
 *
 * Registered as an INITIAL plugin from MainActivity BEFORE super.onCreate()
 * (which itself preflights the required WebView features fail-closed — a
 * plugin load() exception can be swallowed by Capacitor's registration, so
 * the reliable gate lives in the activity). This load() runs inside the
 * Bridge constructor — after the core plugins loaded their interfaces,
 * before the FIRST page load. It then:
 *
 *  - fails closed when WebMessageListener or DOCUMENT_START_SCRIPT is
 *    missing (redundant with the activity preflight, honest on its own);
 *  - removes the generic Capacitor plugin transport (the "androidBridge"
 *    WebMessageListener or JS interface) so EVERY standard plugin call —
 *    including WebView's serverpath mutation, CapacitorCookies and
 *    CapacitorHttp — is uncallable at the transport level, not merely
 *    disabled in JS;
 *  - disables unsafe file/content access and mixed content;
 *  - clears any stale persisted WebView deploy path;
 *  - installs the hardened WebViewClient (reserved Capacitor file/content
 *    routes, encoded traversal, and every non-local subresource denied
 *    BEFORE the local server; a ServiceWorkerClient guard denies non-local
 *    origins in SW context too; external top-level navigation is mediated
 *    — actual user gesture, main frame, not a redirect — by opening the
 *    user's chosen handler OUTSIDE the app) and the hardened
 *    WebChromeClient SSL policy is inherited from Capacitor's default (no
 *    certificate error override exists here to weaken);
 *  - installs the ONE named channel "keecoChannel", restricted to the
 *    EXACT local origin https://localhost (scheme https, host localhost,
 *    DEFAULT port only — not 127.0.0.1, not any port) and main frames
 *    only, with a bounded operation catalog (host.describe / host.events).
 *
 * The page-facing carrier (window.__keecoNativeBridge) is injected at
 * document start by a fixed shim (CARRIER_SHIM); the shim is the only code
 * the page sees and it contains no data.
 */
@CapacitorPlugin(name = "KeeCoBridge")
class KeecoBridgePlugin : Plugin() {

    companion object {
        const val CHANNEL_NAME = "keecoChannel"

        /**
         * The EXACT local origin: https scheme, localhost host, default
         * port. Capacitor's local server serves here and nothing else is
         * the local origin — not 127.0.0.1, not a non-default port.
         */
        const val LOCAL_ORIGIN = "https://localhost"

        private const val MAX_ENVELOPE_BYTES = 256 * 1024

        /** Origin rules are plain strings per androidx.webkit API. */
        private val ALLOWED_ORIGIN_RULES = setOf(LOCAL_ORIGIN)

        /** Bridge replies (including async trusted-account settlements) post here. */
        private val replyHandler = android.os.Handler(android.os.Looper.getMainLooper())

        /**
         * Fixed document-start carrier shim. No data, no capability claims:
         * it only forwards bounded JSON strings over the named channel.
         */
        private val CARRIER_SHIM = """
            (function () {
              'use strict';
              if (window.__keecoNativeBridge) return;
              var pending = {};
              var listeners = [];
              window.__keecoNativeBridge = {
                request: function (envelope) {
                  return new Promise(function (resolve, reject) {
                    try {
                      var key = envelope && envelope.key;
                      if (!key) {
                        reject(new Error('mobile_bridge_malformed_envelope'));
                        return;
                      }
                      pending[key] = { resolve: resolve, reject: reject };
                      keecoChannel.postMessage(JSON.stringify(envelope));
                    } catch (e) {
                      reject(e);
                    }
                  });
                },
                cancel: function (key) {
                  var waiter = pending[key];
                  if (waiter) {
                    delete pending[key];
                    waiter.reject(new Error('mobile_bridge_cancelled_locally'));
                  }
                },
                onEvent: function (listener) {
                  listeners.push(listener);
                  return function () {
                    var at = listeners.indexOf(listener);
                    if (at >= 0) listeners.splice(at, 1);
                  };
                }
              };
              keecoChannel.onmessage = function (message) {
                var raw = message && message.data;
                if (typeof raw !== 'string') return;
                var parsed;
                try { parsed = JSON.parse(raw); } catch (e) { return; }
                if (parsed && parsed.__keecoEvent) {
                  for (var i = 0; i < listeners.length; i++) listeners[i](parsed.__keecoEvent);
                  return;
                }
                if (parsed && parsed.key && pending[parsed.key]) {
                  var waiter = pending[parsed.key];
                  delete pending[parsed.key];
                  waiter.resolve(parsed);
                }
              };
            })();
        """.trimIndent()

        /** The EXACT local origin check, from the platform's own values. */
        internal fun isExactLocalOrigin(origin: Uri): Boolean =
            origin.scheme?.lowercase() == "https" &&
                origin.host == "localhost" &&
                origin.port == -1 // default port only

        /** Reserved Capacitor file/content proxy routes. */
        internal fun isReservedRoute(url: Uri): Boolean {
            val path = url.path ?: ""
            return path.startsWith("/_capacitor_file_/") || path.startsWith("/_capacitor_content_/")
        }

        internal fun deniedResponse(): WebResourceResponse =
            WebResourceResponse(
                "text/plain",
                "utf-8",
                403,
                "Denied",
                emptyMap(),
                ByteArrayInputStream(ByteArray(0))
            )
    }

    override fun load() {
        super.load()
        val bridge = this.bridge ?: throw startupFailure("the Capacitor bridge is missing")
        val webView = bridge.webView ?: throw startupFailure("the Capacitor WebView is missing")

        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            throw startupFailure(
                "this Android WebView cannot host the KeeCo named channel safely " +
                    "(WebMessageListener unsupported); refusing to start"
            )
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            throw startupFailure(
                "this Android WebView cannot inject the carrier at document start; " +
                    "refusing to start"
            )
        }

        // 1. Kill the generic plugin transport entirely. Capacitor 8 prefers a
        //    "androidBridge" WebMessageListener; older paths use a JS interface.
        //    Removing it makes every standard plugin call uncallable.
        try {
            WebViewCompat.removeWebMessageListener(webView, "androidBridge")
        } catch (_: Exception) {
            // Not installed on this path; the interface removal below covers it.
        }
        webView.removeJavascriptInterface("androidBridge")
        webView.removeJavascriptInterface("CapacitorCookiesAndroidInterface")
        webView.removeJavascriptInterface("CapacitorHttpAndroidInterface")

        // 2. WebView hardening.
        val settings: WebSettings = webView.settings
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.allowUniversalAccessFromFileURLs = false
        settings.allowFileAccessFromFileURLs = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.savePassword = false
        // 3. Stale persisted deploy path must never survive a hardening.
        bridge.context
            .getSharedPreferences("CapWebViewSettings", android.content.Context.MODE_PRIVATE)
            .edit()
            .remove("serverBasePath")
            .apply()

        // 4. Hardened request/navigation interception, applied before the
        //    first page load (Bridge applies its client at loadWebView time).
        bridge.setWebViewClient(HardenedWebViewClient(bridge))

        // 4b. Service worker context guard: deny non-local interception,
        // reserved Capacitor file/content routes, file/content schemes and
        // encoded traversal in the SW context too
        // (resolveServiceWorkerRequests is false in config; this is the
        // explicit belt-and-braces platform check via the compat API).
        if (WebViewFeature.isFeatureSupported(
                WebViewFeature.SERVICE_WORKER_SHOULD_INTERCEPT_REQUEST
            )
        ) {
            androidx.webkit.ServiceWorkerControllerCompat.getInstance()
                .setServiceWorkerClient(
                    object : androidx.webkit.ServiceWorkerClientCompat() {
                        override fun shouldInterceptRequest(
                            request: WebResourceRequest
                        ): WebResourceResponse? {
                            val url = request.url
                            val scheme = url.scheme?.lowercase()
                            if (scheme == "file" || scheme == "content") return deniedResponse()
                            if (!isExactLocalOrigin(url)) return deniedResponse()
                            if (isReservedRoute(url)) return deniedResponse()
                            val decoded = try {
                                Uri.decode(url.toString())
                            } catch (_: Exception) {
                                return deniedResponse()
                            }
                            if (decoded.contains("..") ||
                                decoded.contains("%2e") || decoded.contains("%2E")
                            ) {
                                return deniedResponse()
                            }
                            return null
                        }
                    }
                )
        }

        // 5. The ONE named channel, exact origin, main frames only.
        WebViewCompat.addWebMessageListener(
            webView,
            CHANNEL_NAME,
            ALLOWED_ORIGIN_RULES,
            object : WebViewCompat.WebMessageListener {
                override fun onPostMessage(
                    view: WebView,
                    message: WebMessageCompat,
                    sourceOrigin: Uri,
                    isMainFrame: Boolean,
                    jsReplyProxy: JavaScriptReplyProxy
                ) {
                    // Trust NO JS-provided claim: origin AND frame are checked
                    // from the platform's own values here, never the payload.
                    if (!isExactLocalOrigin(sourceOrigin) || !isMainFrame) return
                    val raw = message.data ?: return
                    if (raw.length > MAX_ENVELOPE_BYTES) {
                        jsReplyProxy.postMessage(
                            KeecoNativeBridge.failureResponse(
                                null,
                                "mobile_bridge_envelope_too_large"
                            )
                        )
                        return
                    }
                    // Account operations settle asynchronously on the trusted
                    // host's queue; the reply proxy is handed to the handler
                    // and every answer (sync or async) is posted through the
                    // SAME serialization on the UI thread.
                    KeecoNativeBridge.handleMessage(raw) { response ->
                        replyHandler.post {
                            try {
                                jsReplyProxy.postMessage(response)
                            } catch (_: Exception) {
                                // The frame went away mid-call; the page-side
                                // deadline owns that outcome. Nothing to clean.
                            }
                        }
                    }
                }
            }
        )

        // 6. Carrier shim at document start (feature preflighted above).
        WebViewCompat.addDocumentStartJavaScript(webView, CARRIER_SHIM, ALLOWED_ORIGIN_RULES)
    }

    private fun startupFailure(detail: String): IllegalStateException =
        IllegalStateException("KeeCo startup failure: $detail")

    /** Hardened interception: reserved routes and foreign subresources die here. */
    private class HardenedWebViewClient(bridge: Bridge) : BridgeWebViewClient(bridge) {

        override fun shouldOverrideUrlLoading(
            view: WebView,
            request: WebResourceRequest
        ): Boolean {
            val url = request.url
            val scheme = url.scheme?.lowercase() ?: return true
            val isLocal = isExactLocalOrigin(url)
            if (isLocal && !request.isForMainFrame) return false
            if (isLocal) {
                // Top-level navigation INSIDE the local origin is ours.
                return if (isReservedRoute(url)) {
                    true
                } else {
                    super.shouldOverrideUrlLoading(view, request)
                }
            }
            if (scheme == "http" || scheme == "https") {
                // Mediated external navigation: only an ACTUAL user gesture
                // on the main frame that is not a redirect is opened
                // OUTSIDE the app via the user's chosen handler; the
                // WebView never loads it. Iframes, redirects and
                // programmatic navigations never qualify.
                if (request.isForMainFrame && request.hasGesture() && !request.isRedirect) {
                    try {
                        view.context.startActivity(
                            Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        )
                    } catch (_: android.content.ActivityNotFoundException) {
                        // No handler for this scheme/host: still never loaded
                        // in the WebView; the denial below stands.
                    }
                }
                return true
            }
            return true // file:, content:, intent:, javascript:, and friends: denied
        }

        override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest
        ): WebResourceResponse? {
            if (isDeniedSubresource(request.url, request.isForMainFrame)) {
                return deniedResponse()
            }
            return super.shouldInterceptRequest(view, request)
        }

        /**
         * Everything the local UI needs is served from the exact origin
         * https://localhost by the packaged assets. Any other scheme/host,
         * non-default port, any encoded traversal, any reserved Capacitor
         * file/content route is denied BEFORE the local server is consulted.
         */
        private fun isDeniedSubresource(url: Uri, isMainFrame: Boolean): Boolean {
            if (!isExactLocalOrigin(url)) return true
            if (isReservedRoute(url)) return true
            val decoded = try {
                Uri.decode(url.toString())
            } catch (_: Exception) {
                return true
            }
            if (decoded.contains("..") || decoded.contains("%2e") || decoded.contains("%2E")) {
                return true
            }
            return false
        }
    }
}
