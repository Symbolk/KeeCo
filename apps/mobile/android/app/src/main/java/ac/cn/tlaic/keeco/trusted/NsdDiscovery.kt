package ac.cn.tlaic.keeco.trusted

import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

/** Bounded mDNS browse mirroring the desktop driver: one 3s window, up to 8
 * concurrent resolves, TXT `v=1` version parity. Candidates stay identity-free
 * (the DNS name is an untrusted external identifier, never a device id). */
internal class NsdDiscovery(
    private val manager: NsdManager,
    private val networkInterfaceName: String,
    private val appContext: android.content.Context?,
    private val emit: (JSONObject) -> Unit
) {
    private val done = AtomicBoolean(false)
    private var resolving = 0
    // Some OEMs mute multicast unless explicitly held during discovery.
    private val multicastLock: android.net.wifi.WifiManager.MulticastLock? =
        appContext?.getSystemService(android.content.Context.WIFI_SERVICE)
            ?.let { it as? android.net.wifi.WifiManager }
            ?.createMulticastLock("keeco-discovery")
            ?.apply { setReferenceCounted(false); acquire() }
    private val listener = object : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(serviceType: String) {}
        override fun onDiscoveryStopped(serviceType: String) { finish(null) }
        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) { finish("discovery_network_failed") }
        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) { finish("discovery_network_failed") }
        override fun onServiceFound(serviceInfo: NsdServiceInfo) {
            if (done.get() || resolving >= 8) return
            resolving++
            try {
                manager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) {
                        resolving--
                    }
                    override fun onServiceResolved(info: NsdServiceInfo) {
                        resolving--
                        val host = info.host?.hostAddress ?: return
                        val port = info.port
                        if (port !in 1..65535) return
                        val version = info.attributes?.get("v")?.toString(Charsets.US_ASCII) ?: ""
                        if (!version.matches(Regex("^v?\\d{1,8}$"))) return
                        val normalized = if (version.startsWith("v")) version.substring(1) else version
                        emit(
                            JSONObject()
                                .put("kind", "discovery")
                                .put("serviceName", info.serviceName ?: "")
                                .put("interfaceName", networkInterfaceName)
                                .put("address", host)
                                .put("port", port)
                                .put("version", normalized)
                        )
                    }
                })
            } catch (_: Exception) {
                resolving--
            }
        }
        override fun onServiceLost(serviceInfo: NsdServiceInfo) {
            // Desktop treats goodbye as record expiry; scans are short-lived, so
            // a lost service simply is not re-reported in this window.
        }
    }

    fun start() {
        try {
            manager.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (_: Exception) {
            finish("discovery_network_failed")
            return
        }
        val timer = Thread {
            Thread.sleep(WINDOW_MS)
            finish(null)
        }
        timer.isDaemon = true
        timer.start()
    }

    fun cancel() = finish(null)

    private fun finish(code: String?) {
        if (!done.compareAndSet(false, true)) return
        try {
            manager.stopServiceDiscovery(listener)
        } catch (_: Exception) {}
        try {
            multicastLock?.takeIf { it.isHeld }?.release()
        } catch (_: Exception) {}
        emit(
            JSONObject().put("kind", "discovery-end").let { event ->
                if (code != null) event.put("code", code) else event
            }
        )
    }

    private companion object {
        const val SERVICE_TYPE = "_keeco._tcp"
        const val WINDOW_MS = 3000L
    }
}
