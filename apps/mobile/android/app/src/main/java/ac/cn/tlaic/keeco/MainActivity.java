package ac.cn.tlaic.keeco;

import ac.cn.tlaic.keeco.trusted.TrustedHostHolder;

import android.os.Bundle;

import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.BridgeActivity;

/**
 * KeeCo main activity.
 *
 * BEFORE super.onCreate() (which constructs the Capacitor Bridge and may
 * swallow a plugin load() failure during registration), the activity
 * preflights the two WebView features the hardened boundary REQUIRES:
 * WEB_MESSAGE_LISTENER and DOCUMENT_START_SCRIPT. A missing feature is a
 * fail-closed startup refusal — the app never comes up with a soft,
 * half-mediated WebView boundary.
 *
 * The hardened boundary plugin is registered before super.onCreate() so it
 * lands in the Bridge's initial plugin list: its load() then runs inside the
 * Bridge constructor — after the core plugin interfaces exist, BEFORE the
 * first page load — where removing the generic plugin transport and adding
 * the named channel actually takes effect.
 *
 * Lifecycle (ALL asynchronous — the UI thread never blocks on the engine):
 *  - the APPLICATION is the process owner and bootstraps the trusted host
 *    at process start (see KeeCoApplication);
 *  - pausing suspends admission (immediate gate; real work awaited on the
 *    serialized lifecycle coordinator);
 *  - resuming resumes the engine and REVALIDATES the session, converging
 *    to the actual state (including after a finish/relaunch in the same
 *    process);
 *  - finishing KEEPS the suspended host — authority and persisted identity
 *    are preserved for the next launch; nothing destructive runs here.
 */
public class MainActivity extends BridgeActivity {

    private boolean imeInsetsObserved = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        preflightRequiredWebViewFeatures();
        registerPlugin(KeecoBridgePlugin.class);
        super.onCreate(savedInstanceState);
        // Hardware BACK consults the page's topmost overlay over the named
        // channel (v1.4: typed intents with issuedAt + ime.visibility pushes)
        // before falling back to the platform default; the adapter registers
        // its lifecycle-aware callback after the bridge and the channel
        // exist. IME dismissal is handled by the system before the callback,
        // so the keyboard always closes first (on-device confirmation of the
        // full ordering, predictive back included, is still pending).
        KeecoBackNavigation.INSTANCE.attach(this);
        observeImeInsets();
    }

    private void preflightRequiredWebViewFeatures() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            throw new IllegalStateException(
                "KeeCo startup failure: this Android WebView cannot host the KeeCo named"
                    + " channel safely (WebMessageListener unsupported); refusing to start");
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            throw new IllegalStateException(
                "KeeCo startup failure: this Android WebView cannot inject the carrier at"
                    + " document start; refusing to start");
        }
    }

    /**
     * The host's own keyboard truth (bridge v1.4 `ime.visibility`):
     * `insets.isVisible(ime())` is derived from the window's actual insets,
     * so it stays correct across ROTATION (the keyboard stays open and the
     * viewport dimensions change — where every height heuristic breaks) and
     * across FOCUS TRANSFER between fields (no focus event accompanies it).
     *
     * The listener sits on the WEBVIEW, not the decor view, and returns the
     * insets UNCHANGED: Capacitor's SystemBars plugin owns its own decor-view
     * listener (safe-area/insets delivery to the page), and this observer
     * only READS — it never mutates insets, padding or dispatch.
     */
    private void observeImeInsets() {
        if (imeInsetsObserved) return;
        android.webkit.WebView webView = getKeeCoWebView();
        if (webView == null) {
            // The WebView can briefly be absent here (recreation timing);
            // onResume retries — keyboard evidence must not be silently lost.
            return;
        }
        ViewCompat.setOnApplyWindowInsetsListener(webView, this.imeInsetsListener);
        imeInsetsObserved = true;
    }

    private final androidx.core.view.OnApplyWindowInsetsListener imeInsetsListener = (view, insets) -> {
        boolean imeOpen = insets.isVisible(WindowInsetsCompat.Type.ime());
        KeecoBridgePlugin.Companion.reportImeVisibility(imeOpen);
        return insets;
    };

    /**
     * Test access to the hardened boundary's WebView. The inherited bridge
     * field is protected (fine for this Java class, invisible to a Kotlin
     * test), so the instrumented evidence tests read it through here.
     */
    public android.webkit.WebView getKeeCoWebView() {
        return bridge == null ? null : bridge.getWebView();
    }

    @Override
    public void onPause() {
        super.onPause();
        // A pending hardware-back consultation is unknowable once THIS host
        // pauses (the page may freeze before replying): cancel as UNKNOWN.
        // Instance-scoped — a paused OLD host behind a recreation changes
        // nothing for the new one.
        KeecoBackNavigation.INSTANCE.onHostPaused(this);
        TrustedHostHolder.requestPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        observeImeInsets();
        TrustedHostHolder.requestResume(this);
    }

    @Override
    public void onDestroy() {
        if (isFinishing()) {
            TrustedHostHolder.requestFinish(this);
        }
        // The channel's per-instance state is fenced FIRST (instance-keyed:
        // a recreation's fresh load already fenced this instance's state, so
        // this late detach is a no-op there), then the back state.
        KeecoBridgePlugin.Companion.onWebViewDetached(getKeeCoWebView());
        KeecoBackNavigation.INSTANCE.onHostDestroyed(this);
        imeInsetsObserved = false;
        super.onDestroy();
    }
}
