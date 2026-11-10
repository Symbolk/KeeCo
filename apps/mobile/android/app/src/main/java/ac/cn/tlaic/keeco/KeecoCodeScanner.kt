package ac.cn.tlaic.keeco

import android.os.Bundle
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.webkit.WebViewCompat
import com.journeyapps.barcodescanner.CaptureActivity
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import org.json.JSONObject
import java.lang.ref.WeakReference

/** A private camera activity, never an exported navigation or authorization surface. */
class KeeCodeCaptureActivity : CaptureActivity() {
    companion object {
        private var current = WeakReference<KeeCodeCaptureActivity>(null)
        fun cancel() { current.get()?.finish() }
    }
    override fun onCreate(state: Bundle?) { super.onCreate(state); current = WeakReference(this) }
    override fun onDestroy() { if (current.get() === this) current.clear(); super.onDestroy() }
}

class KeecoCodeScanner(private val activity: ComponentActivity) {
    private var pending: ((String?, String?) -> Unit)? = null
    private var inFlight = false
    private val launcher = activity.registerForActivityResult(ScanContract()) { result ->
        val complete = pending
        pending = null
        inFlight = false
        val value = result.contents
        when {
            result.originalIntent?.getBooleanExtra("MISSING_CAMERA_PERMISSION", false) == true -> complete?.invoke(null, "camera_denied")
            value != null && value.toByteArray(Charsets.UTF_8).size > 16000 -> complete?.invoke(null, "code_too_large")
            else -> complete?.invoke(value, null)
        }
    }
    fun close() {
        KeeCodeCaptureActivity.cancel()
        val complete = pending
        pending = null
        complete?.invoke(null, null)
    }
    fun install(web: WebView) {
        WebViewCompat.addWebMessageListener(web, "keecoScanChannel", setOf(KeecoBridgePlugin.LOCAL_ORIGIN)) { view, message, origin, mainFrame, reply ->
            if (view !== web || !mainFrame || !KeecoBridgePlugin.isExactLocalOrigin(origin)) return@addWebMessageListener
            val raw = message.data ?: return@addWebMessageListener
            if (raw.length > 256) return@addWebMessageListener
            val body = runCatching { JSONObject(raw) }.getOrNull() ?: return@addWebMessageListener
            if (body.keys().asSequence().toSet() != setOf("action", "id")) return@addWebMessageListener
            val id = body.optString("id")
            if (!Regex("^scan-[0-9]{1,12}$").matches(id)) return@addWebMessageListener
            val generation = KeecoBridgePlugin.currentFrameGeneration()
            val answer: (String?, String?) -> Unit = { value, error ->
                if (generation == KeecoBridgePlugin.currentFrameGeneration()) {
                    val response = JSONObject().put("id", id)
                    if (error != null) response.put("error", error)
                    else response.put("status", if (value == null) "cancelled" else "scanned").apply { if (value != null) put("value", value) }
                    runCatching { reply.postMessage(response.toString()) }
                }
            }
            when (body.optString("action")) {
                "cancel" -> { close(); answer(null, null) }
                "scan" -> {
                    if (inFlight) { answer(null, "scanner_busy"); return@addWebMessageListener }
                    if (!activity.lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) { answer(null, "camera_unavailable"); return@addWebMessageListener }
                    pending = answer
                    inFlight = true
                    try {
                        launcher.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("扫一扫").setBeepEnabled(false).setBarcodeImageEnabled(false).setOrientationLocked(false).setTimeout(60000).setCaptureActivity(KeeCodeCaptureActivity::class.java))
                    } catch (_: Exception) { pending = null; inFlight = false; answer(null, "camera_unavailable") }
                }
            }
        }
        WebViewCompat.addDocumentStartJavaScript(web, """
          (function () {
            'use strict';
            var sequence = 0, pending = {};
            function send(action) {
              var id = 'scan-' + (++sequence);
              return new Promise(function(resolve, reject) {
                pending[id] = {resolve:resolve,reject:reject};
                try { keecoScanChannel.postMessage(JSON.stringify({action:action,id:id})); }
                catch (error) { delete pending[id]; reject(error); }
              });
            }
            keecoScanChannel.onmessage = function(event) {
              var result; try { result = JSON.parse(event.data); } catch (_) { return; }
              var waiter = pending[result.id]; if (!waiter) return;
              delete pending[result.id];
              if (result.error) waiter.reject(new Error(result.error)); else waiter.resolve(result);
            };
            Object.defineProperty(window, '__keecoCodeScanner', {configurable:false,writable:false,value:Object.freeze({
              scan:function(){return send('scan');}, cancel:function(){send('cancel').catch(function(){});}
            })});
          })();
        """.trimIndent(), setOf(KeecoBridgePlugin.LOCAL_ORIGIN))
    }
}
