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
        val controlToken = InstrumentationRegistry.getArguments().getString("peerControlToken")
        assumeTrue("isolated real-model desktop host required", origin != null && controlToken != null && controlToken.length >= 32)
        val controlUrl = URL(origin)
        check(controlUrl.protocol == "http" && (controlUrl.host.startsWith("192.168.") || controlUrl.host.startsWith("10.")))
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val root = File(context.codeCacheDir, "peer-session-isolated")
        val aliasSuffix = "peer-session-test"
        root.deleteRecursively(); root.mkdirs()
        fun fixture(path: String): JSONObject {
            // Test-only authenticated control channel to this run's isolated host.
            // Production peer traffic below always uses the native mutual-TLS facility.
            val url = URL(origin + path)
            return Socket(url.host, url.port).use { socket ->
                socket.soTimeout = 5000
                socket.getOutputStream().write(("GET ${url.file} HTTP/1.0\r\nHost: ${url.host}\r\nAuthorization: Bearer $controlToken\r\nConnection: close\r\n\r\n").toByteArray())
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
            fun request(path: String, method: String = "GET", body: Any? = null, query: Map<String, String> = emptyMap()): Map<*, *> {
                val input = mutableMapOf<String, Any?>("version" to 1, "pairingId" to pairingId, "grantId" to grantId, "targetDeviceId" to target, "sessionId" to sessionId, "path" to path, "method" to method, "query" to query)
                if (body != null) input["body"] = body
                return command("sessions-request", input)
            }
            val initialEvents = request("/api/v1/sessions/$sessionId/events", query = mapOf("from" to "head", "previewSeq" to "0"))
            assertEquals(200L, initialEvents["status"])
            val initialCursor = (initialEvents["body"] as Map<*, *>)["cursor"] as String
            val draft = request("/api/v1/session-drafts", "POST", emptyMap<String, String>())["body"] as Map<*, *>
            val sent = request("/api/v1/session-inputs", "POST", mapOf("submissionToken" to draft["submissionToken"], "sessionId" to sessionId, "kind" to "advance", "text" to "用中文写约四百字介绍海洋潮汐，最后一行写出 17 + 28 的结果。不要调用工具。", "attachmentVersionIds" to emptyList<String>()))
            assertEquals(sent.toString(), 202L, sent["status"])
            val deadline = System.currentTimeMillis() + 120000
            var answer = false
            var previewSeq = 0L
            var eventCursor = initialCursor
            var textPreviews = 0
            var previewBeforeFinal = false
            while (!answer && System.currentTimeMillis() < deadline) {
                val streaming = request("/api/v1/sessions/$sessionId/events", query = mapOf("cursor" to eventCursor, "previewSeq" to previewSeq.toString()))
                assertEquals(200L, streaming["status"])
                val streamBody = streaming["body"] as Map<*, *>
                eventCursor = streamBody["cursor"] as? String ?: eventCursor
                previewSeq = (streamBody["nextPreviewSeq"] as? Number)?.toLong() ?: previewSeq
                for (preview in streamBody["previews"] as? List<*> ?: emptyList<Any>()) {
                    val frame = (preview as Map<*, *>)["frame"] as Map<*, *>
                    assertEquals(sessionId, frame["sessionId"])
                    if ((frame["contentKind"] ?: "text") == "text" && (frame["delta"] as? String)?.isNotEmpty() == true) textPreviews++
                }
                val body = request("/api/v1/sessions/$sessionId/items")["body"] as? Map<*, *>
                val items = body?.get("items") as? List<*> ?: emptyList<Any>()
                answer = items.any { raw ->
                    val item = raw as? Map<*, *>
                    item?.get("kind") == "agent_message" && item["payload"].toString().contains("45")
                }
                if (!answer) {
                    if (textPreviews > 0) previewBeforeFinal = true
                    Thread.sleep(750)
                }
            }
            assertTrue("original Run did not answer", answer)
            assertTrue("Phone must receive text previews", textPreviews > 0)
            assertTrue("Buffered previews delivered with the final answer are not live streaming", previewBeforeFinal)
            val eventResponse = request("/api/v1/sessions/$sessionId/events", query = mapOf("cursor" to initialCursor))
            assertEquals(200L, eventResponse["status"])
            val eventBody = eventResponse["body"] as Map<*, *>
            val events = eventBody["events"] as List<*>
            assertTrue("Phone must receive actual desktop session events", events.isNotEmpty())
            assertTrue(events.all { (it as Map<*, *>)["sessionId"] == sessionId })
            assertNotEquals(initialCursor, eventBody["cursor"])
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
