package ac.cn.tlaic.keeco;

import ac.cn.tlaic.keeco.trusted.TrustedHostHolder;

import android.os.Bundle;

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
 * lands in the Bridge's initial plugin list: its load() then runs inside
 * the Bridge constructor — after the core plugin interfaces exist, BEFORE
 * the first page load — where removing the generic plugin transport and
 * adding the named channel actually takes effect.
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

    @Override
    public void onCreate(Bundle savedInstanceState) {
        preflightRequiredWebViewFeatures();
        registerPlugin(KeecoBridgePlugin.class);
        super.onCreate(savedInstanceState);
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
        TrustedHostHolder.requestPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        TrustedHostHolder.requestResume(this);
    }

    @Override
    public void onDestroy() {
        if (isFinishing()) {
            TrustedHostHolder.requestFinish(this);
        }
        super.onDestroy();
    }
}
