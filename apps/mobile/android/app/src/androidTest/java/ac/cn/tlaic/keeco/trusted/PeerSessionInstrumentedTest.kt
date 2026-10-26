package ac.cn.tlaic.keeco.trusted

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.net.Socket
import java.net.URL
import java.security.KeyStore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** Real Android trusted bundle → TLS → independent desktop session owner. */
@RunWith(AndroidJUnit4::class)
class PeerSessionInstrumentedTest {
    @Test fun continuesTheGrantedDesktopSessionWithoutCopyingIt() {
        val origin = InstrumentationRegistry.getArguments().getString("peerFixtureOrigin")
        assumeTrue("isolated desktop fixture required", origin != null && Regex("http://10\\.0\\.2\\.2:[0-9]+").matches(origin))
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val root = File(context.codeCacheDir, "peer-session-isolated")
        val aliasSuffix = "peer-session-test"
        root.deleteRecursively(); root.mkdirs()
        fun fixture(path: String): JSONObject {
            // Test-only control channel to this run's isolated loopback fixture.
            // Production peer traffic below always uses the native mutual-TLS facility.
            val url = URL(origin + path)
            return Socket(url.host, url.port).use { socket ->
                socket.soTimeout = 5000
                socket.getOutputStream().write(("GET ${url.file} HTTP/1.0\r\nHost: ${url.host}\r\nConnection: close\r\n\r\n").toByteArray())
                val response = socket.getInputStream().bufferedReader().readText()
                check(response.startsWith("HTTP/1.1 200") || response.startsWith("HTTP/1.0 200"))
                JSONObject(response.substringAfter("\r\n\r\n"))
            }
        }
        val binding = KeecoSqliteBinding.open(File(root, "identity.sqlite"))
        val secretBox = KeecoSecretBox(KeecoKeystore.open(context, aliasSuffix = aliasSuffix))
        val sink = AtomicReference<((String, String) -> Unit)?>()
        val engine = TrustedQuickJsEngine.create(
            context.assets.open("keeco/trusted-identity.js").bufferedReader().use { it.readText() },
            context.assets.open("keeco/trusted-dispatch.js").bufferedReader().use { it.readText() },
            binding, secretBox
        ) { id, json -> sink.get()?.invoke(id, json) }
        val host = TrustedHost.adopt(engine)
        sink.set { id, json -> host.onRawSettlement(id, json) }
        var deviceId: String? = null
        fun invoke(entry: String, input: Any? = null): Map<*, *> {
            val result = host.invoke(entry, TrustedWire.write(input)).get(45, TimeUnit.SECONDS)
            assertTrue("$entry: ${result.failureCode} ${result.failureDetail}", result.ok)
            return result.result as Map<*, *>
        }
        fun command(action: String, input: Map<String, Any?> = emptyMap()): Map<*, *> = invoke("peer.command", mapOf("action" to action, "input" to input))
        try {
            host.initialize().get(60, TimeUnit.SECONDS)
            val account = invoke("account.bootstrap", mapOf("userAgent" to "isolated-peer-native"))
            val interfaces = command("interfaces")["addresses"] as List<*>
            val network = interfaces.map { it as Map<*, *> }.first { it["family"] == "IPv4" && it["internal"] == false }
            val configured = command("configure", mapOf("label" to "Native phone", "interfaceName" to network["interfaceName"], "address" to network["address"], "port" to 0, "enabled" to true))
            assertNotEquals(configured.toString(), false, configured["ok"])
            deviceId = (configured["device"] as Map<*, *>)["deviceId"] as String
            val invitation = fixture("/invitation")
            assertNotEquals(account["accountId"], invitation.getString("accountId"))
            val pair = command("join", mapOf("code" to invitation.getString("code")))
            val pairingId = pair["pairingId"] as String
            val granted = fixture("/grant?pairingId=$pairingId")
            command("sync", mapOf("pairingId" to pairingId))
            val sessionId = granted.getString("sessionId")
            val grantId = granted.getString("grantId")
            val target = granted.getString("deviceId")
            val groups = command("sessions-list")["groups"] as List<*>
            assertTrue(groups.toString().contains(sessionId))
            fun request(path: String, method: String = "GET", body: Any? = null): Map<*, *> {
                val input = mutableMapOf<String, Any?>("version" to 1, "pairingId" to pairingId, "grantId" to grantId, "targetDeviceId" to target, "sessionId" to sessionId, "path" to path, "method" to method, "query" to emptyMap<String, String>())
                if (body != null) input["body"] = body
                return command("sessions-request", input)
            }
            val draft = request("/api/v1/session-drafts", "POST", emptyMap<String, String>())["body"] as Map<*, *>
            val sent = request("/api/v1/session-inputs", "POST", mapOf("submissionToken" to draft["submissionToken"], "sessionId" to sessionId, "kind" to "advance", "text" to "Native phone continues the original session", "attachmentVersionIds" to emptyList<String>()))
            assertEquals(sent.toString(), 202L, sent["status"])
            val deadline = System.currentTimeMillis() + 30000
            var answer = false
            while (!answer && System.currentTimeMillis() < deadline) {
                answer = request("/api/v1/sessions/$sessionId/items").toString().contains("Native remote answer")
                if (!answer) Thread.sleep(1000)
            }
            assertTrue("original Run did not answer", answer)
            assertTrue((invoke("session.list")["sessions"] as List<*>).isEmpty())
            host.suspendHost().get(45, TimeUnit.SECONDS)
            host.resumeHost().get(45, TimeUnit.SECONDS)
            assertEquals(deviceId, (command("status")["device"] as Map<*, *>)["deviceId"])
            assertEquals(200L, request("/api/v1/sessions/$sessionId")["status"])
            fixture("/revoke?pairingId=$pairingId&grantId=$grantId")
            val denied = request("/api/v1/sessions/$sessionId")
            assertEquals(denied.toString(), false, denied["ok"])
            assertEquals(403L, denied["status"])
        } finally {
            try { host.close().get(45, TimeUnit.SECONDS) } finally {
                root.deleteRecursively()
                File(context.filesDir, "secure-storage/keeco.trusted.v1.$aliasSuffix").deleteRecursively()
                val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
                store.aliases().toList().filter { it == "keeco.trusted.v1.$aliasSuffix" || it.startsWith("keeco.trusted.v1.$aliasSuffix.") || it == "keeco.peer.$deviceId" }.forEach { store.deleteEntry(it) }
            }
        }
    }
}
