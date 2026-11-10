package ac.cn.tlaic.keeco.trusted

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.security.KeyStore

@RunWith(AndroidJUnit4::class)
class PeerTlsInstrumentedTest {
    @Test fun mutualTlsUsesOsKeysAndRejectsTheWrongPin() {
        val failures = java.util.concurrent.CopyOnWriteArrayList<String>()
        val a = TrustedPeerTls { failures.add(it.toString() + ": " + it.cause.toString()) }; val b = TrustedPeerTls { failures.add(it.toString() + ": " + it.cause.toString()) }
        // Isolated fixture identities, never shared app data or the default identity.
        val ids = listOf("019a1710-4450-7611-91ee-3f37095a6a01", "019a1710-4450-7611-91ee-3f37095a6a02", "019a1710-4450-7611-91ee-3f37095a6a03")
        fun call(host: TrustedPeerTls, op: String, input: JSONObject = JSONObject()): Any {
            val result = JSONObject(host.call(op, input.toString()))
            assertFalse(result.toString(), result.has("error"))
            return result.get("value")
        }
        try {
            val certificates = ids.map { call(a, "certificate-create", JSONObject().put("deviceId", it)) as JSONObject }
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            ids.forEach { assertNull(store.getKey("keeco.peer.$it", null).encoded) }
            val listener = call(b, "listen", JSONObject().put("device", certificates[1]).put("privateKey", certificates[1].getString("privateKey")).put("address", "127.0.0.1").put("port", 0)) as JSONObject
            fun send(pin: JSONObject, compact: Boolean = false): Long = (call(a, "request", JSONObject()
                .put("endpoint", "https://127.0.0.1:${listener.getInt("port")}")
                .put("certificate", certificates[0].getString("certificate"))
                .put("privateKey", certificates[0].getString("privateKey"))
                .put(if (compact) "peerFingerprint" else "peerCertificate", pin.getString(if (compact) "fingerprint" else "certificate"))
                .put("path", "/v1/hello").put("body", JSONObject().put("version", 1))) as Number).toLong()
            val request = send(certificates[1], true)
            var result: JSONObject? = null
            val deadline = System.currentTimeMillis() + 10000
            while (result == null && System.currentTimeMillis() < deadline) {
                val incoming = call(b, "poll") as org.json.JSONArray
                for (index in 0 until incoming.length()) {
                    val event = incoming.getJSONObject(index)
                    assertEquals(ids[0], event.getJSONObject("peer").getString("deviceId"))
                    call(b, "respond", JSONObject().put("id", event.getLong("id")).put("status", 200).put("value", JSONObject().put("accepted", true)))
                }
                val outgoing = call(a, "poll") as org.json.JSONArray
                for (index in 0 until outgoing.length()) if (outgoing.getJSONObject(index).getLong("id") == request) result = outgoing.getJSONObject(index)
                Thread.sleep(20)
            }
            assertNotNull("TLS response missing", result)
            assertEquals(result.toString() + failures.joinToString(), "result", result!!.getString("kind"))
            assertTrue(result!!.getJSONObject("value").getBoolean("accepted"))
            val rejected = send(certificates[2], true); result = null
            val refusalDeadline = System.currentTimeMillis() + 10000
            while (result == null && System.currentTimeMillis() < refusalDeadline) {
                val outgoing = call(a, "poll") as org.json.JSONArray
                for (index in 0 until outgoing.length()) if (outgoing.getJSONObject(index).getLong("id") == rejected) result = outgoing.getJSONObject(index)
                Thread.sleep(20)
            }
            assertNotNull(result)
            assertEquals("error", result!!.getString("kind"))
            assertEquals(0, (call(b, "poll") as org.json.JSONArray).length())
            call(b, "stop", JSONObject().put("id", listener.getLong("id")))
        } finally {
            a.close(); b.close()
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            ids.forEach { store.deleteEntry("keeco.peer.$it") }
        }
    }
}
