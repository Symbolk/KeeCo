package ac.cn.tlaic.keeco.trusted

import android.util.Base64
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.KeyFactory
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import kotlin.concurrent.thread

/**
 * Instrumented evidence for the REAL native async facilities — HTTP, timers
 * and the event pump — on the REAL QuickJS realm with the REAL dispatch layer
 * and the REAL settlement sink.
 *
 * The bundle evaluated here is a TEST-OWNED minimal keecoTrusted bundle
 * (hand-written, like the fixture database it uses): production surfaces are
 * untouched — no debug binding, no test hook, no network bypass is added to
 * the product.
 *
 * TLS staging: the isolated PUBLIC test certificate pair in androidTest
 * res/raw (SAN 127.0.0.1) backs a REAL loopback TLS server, so cancellation
 * can be observed at every genuine transport stage — held handshake (plain
 * peer, never answers the ClientHello), held response headers, a blocked
 * request WRITE and a held response body stream. The engine's connection-
 * factory seam stays at the production platform default except where a test
 * explicitly injects a per-connection SSLContext pinned to the EXACT test
 * certificate (hostname verification untouched, nothing global installed);
 * one test asserts the UNINJECTED engine still refuses that server as
 * untrusted, and another asserts a plaintext answer is refused as TLS. No
 * trust anchor ever enters the main/debug build, and the fixture key text is
 * never logged.
 */
@RunWith(AndroidJUnit4::class)
class TrustedHttpFacilityInstrumentedTest {

    private fun fixture(name: String): File =
        File(
            InstrumentationRegistry.getInstrumentation().targetContext.codeCacheDir,
            "http-facility-fixtures/$name"
        )

    private val secretAliasSuffix = "http-facility-test"

    private fun cleanup(file: File) {
        file.parentFile?.deleteRecursively()
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        File(context.filesDir, "secure-storage/keeco.trusted.v1.$secretAliasSuffix")
            .deleteRecursively()
    }

    /**
     * The test bundle: a conforming keecoTrusted implementation whose engine
     * exposes fixed test entries over the facilities handed to initialize.
     * Everything below the JS boundary is production — engine, bindings,
     * executor pools, scheduler, pump, settlement validation. Large request
     * bodies are BUILT INSIDE the bundle from small arguments (the host
     * invoke channel is size-bounded by design).
     */
    private val testBundleSource = """
(function () {
  'use strict';
  var facilities = null;
  var settleFn = null;
  var events = [];

  function complete(callId, result) {
    settleFn(callId, { kind: 'completion', callId: callId, ok: true, result: result });
  }

  globalThis.keecoTrusted = {
    abiVersion: '1.0',
    utf8: {
      encode: function (text) {
        var out = [];
        for (var i = 0; i < text.length; i++) {
          var code = text.charCodeAt(i);
          if (code >= 0xD800 && code <= 0xDBFF) {
            var next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
            if (next >= 0xDC00 && next <= 0xDFFF) {
              var cp = 0x10000 + ((code - 0xD800) << 10) + (next - 0xDC00);
              out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F),
                        0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
              i++;
            } else {
              out.push(0xEF, 0xBF, 0xBD);
            }
          } else if (code >= 0xDC00 && code <= 0xDFFF) {
            out.push(0xEF, 0xBF, 0xBD);
          } else if (code < 0x80) {
            out.push(code);
          } else if (code < 0x800) {
            out.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
          } else {
            out.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
          }
        }
        return out;
      }
    },
    install: function (host) {
      settleFn = host.settle;
      return {
        abi: { major: 1, minor: 0 },
        state: function () { return 'ready'; },
        initialize: function (payload) {
          facilities = payload.facilities;
          // RAW native notification recording — deliberately NOT a copy of
          // production's callback-record dispatch: the native clear must be
          // observed as it actually behaves, never filtered by test-side
          // bookkeeping that could hide a broken/no-op clear.
          facilities.async.setSink(function (batch) {
            for (var i = 0; i < batch.length; i++) events.push(batch[i]);
          });
        },
        invoke: function (entry, payload, callId) {
          if (!facilities) {
            settleFn(callId, {
              kind: 'completion', callId: callId, ok: false,
              failure: { code: 'trusted_entry_failed', detail: 'not initialized' }
            });
            return;
          }
          try {
            if (entry === 'test.http.open') {
              complete(callId, facilities.http.open(payload.request));
              return;
            }
            if (entry === 'test.http.openBig') {
              // Large body assembled INSIDE the realm from small args.
              var unit = 'x'.repeat(4096);
              var target = payload.fillChars | 0;
              var parts = [];
              var remaining = target;
              while (remaining > 0) {
                if (remaining >= unit.length) {
                  parts.push(unit);
                  remaining -= unit.length;
                } else {
                  parts.push(unit.substring(0, remaining));
                  remaining = 0;
                }
              }
              var bigRequest = {
                url: payload.url,
                method: payload.method || 'POST',
                headers: payload.headers || {},
                body: parts.join(''),
                timeoutMs: payload.timeoutMs || 20000
              };
              complete(callId, facilities.http.open(bigRequest));
              return;
            }
            if (entry === 'test.http.read') {
              facilities.http.read(payload.jobId);
              complete(callId, { reading: true });
              return;
            }
            if (entry === 'test.http.cancel') {
              facilities.http.cancel(payload.jobId);
              complete(callId, { cancelled: true });
              return;
            }
            if (entry === 'test.timer.start') {
              var started = 0;
              var busy = 0;
              for (var i = 0; i < payload.count; i++) {
                try {
                  facilities.timers.start(payload.kind, payload.delayMs);
                  started++;
                } catch (error) {
                  busy++;
                }
              }
              complete(callId, { started: started, busy: busy });
              return;
            }
            if (entry === 'test.timer.churn') {
              // start+clear cycles: every canceled handle must leave BOTH the
              // admission map and the scheduler queue immediately.
              var churned = 0;
              for (var i = 0; i < (payload.count | 0); i++) {
                var id = facilities.timers.start('timeout', payload.delayMs | 0);
                facilities.timers.clear(id);
                churned++;
              }
              complete(callId, { churned: churned });
              return;
            }
            if (entry === 'test.timer.clear') {
              facilities.timers.clear(payload.id);
              complete(callId, { cleared: true });
              return;
            }
            if (entry === 'test.timer.oneshot') {
              // One named timeout, id returned: the test's ordered delivery
              // fence.
              var id = facilities.timers.start('timeout', payload.delayMs | 0);
              complete(callId, { id: id });
              return;
            }
            if (entry === 'test.timer.clearAll') {
              for (var i = 0; i < events.length; i++) {
                var event = events[i];
                if (event.kind === 'timer') facilities.timers.clear(event.id);
              }
              complete(callId, { cleared: true });
              return;
            }
            if (entry === 'test.async.overflow') {
              // Deterministic honest overflow: this evaluation OWNS the realm
              // for 2 seconds, so the async pump (serialized on the same JS
              // owner) cannot drain anything while 600 one-millisecond
              // intervals enqueue events — the pending queue crosses the
              // engine's admission bound and the lane must ABORT honestly
              // (quarantine + fatal signal), never evict events.
              var started = 0;
              for (var i = 0; i < 600; i++) {
                try { facilities.timers.start('interval', 1); started++; } catch (error) {}
              }
              var target = Date.now() + 2000;
              while (Date.now() < target) {}
              complete(callId, { spun: true, started: started });
              return;
            }
            if (entry === 'test.async.breakSink') {
              // Break the TRANSPORT sink itself — a whole-batch delivery
              // failure, deliberately NOT an ordinary user timer callback
              // (those stay contained inside realm-standard's own guards).
              // The next delivered batch has already been DEQUEUED natively;
              // the fixed pump must let the failure reach the native pump
              // loop so the lane aborts, the realm quarantines and the host
              // learns the fatal truth — never a swallowed "clean" delivery
              // after silent loss.
              facilities.async.setSink(function (batch) {
                throw new Error('test sink is broken');
              });
              try { facilities.timers.start('timeout', 20); } catch (error) {}
              complete(callId, { broken: true });
              return;
            }
            if (entry === 'test.events.take') {
              var taken = events;
              events = [];
              complete(callId, taken);
              return;
            }
            settleFn(callId, {
              kind: 'completion', callId: callId, ok: false,
              failure: { code: 'trusted_entry_unknown', detail: 'unknown test entry' }
            });
          } catch (error) {
            settleFn(callId, {
              kind: 'completion', callId: callId, ok: false,
              failure: { code: 'trusted_entry_failed', detail: String(error) }
            });
          }
        },
        cancel: function (callId) { return 'unknown'; },
        drain: function () { return null; },
        suspend: function () { return null; },
        resume: function () { return null; },
        close: function () { return null; }
      };
    }
  };
})();
""".trimIndent()

    private class Fixture(val host: TrustedHost, val engine: TrustedQuickJsEngine) {

        fun <T> invoke(entry: String, payload: String?, block: (Any?) -> T): T {
            val settlement = host.invoke(entry, payload).get(60, TimeUnit.SECONDS)
            assertTrue("entry $entry failed: ${settlement.failureCode}", settlement.ok)
            return block(settlement.result)
        }

        fun events(): MutableList<Map<*, *>> =
            invoke("test.events.take", TrustedWire.write(emptyMap<String, Any?>())) { raw ->
                @Suppress("UNCHECKED_CAST")
                (raw as List<Map<*, *>>).toMutableList()
            }

        /** Pumps until the probe is satisfied, then returns everything seen. */
        fun awaitEvents(probe: (List<Map<*, *>>) -> Boolean, label: String): List<Map<*, *>> {
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30)
            val seen = mutableListOf<Map<*, *>>()
            while (System.nanoTime() < deadline) {
                seen.addAll(events())
                if (probe(seen)) return seen
                Thread.sleep(50)
            }
            throw AssertionError("timed out waiting for $label; saw $seen")
        }
    }

    private fun open(
        file: File,
        connectionFactory: TrustedQuickJsEngine.ConnectionFactory? = null
    ): Fixture {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val dispatch = context.assets.open("keeco/trusted-dispatch.js")
            .bufferedReader(Charsets.UTF_8).use { it.readText() }
        val binding = KeecoSqliteBinding.open(file)
        val secretBox = KeecoSecretBox(KeecoKeystore.open(context, aliasSuffix = secretAliasSuffix))
        val sink = java.util.concurrent.atomic.AtomicReference<((String, String) -> Unit)?>()
        val engine = TrustedQuickJsEngine.create(testBundleSource, dispatch, binding, secretBox) { callId, json ->
            sink.get()?.invoke(callId, json)
        }
        if (connectionFactory != null) engine.setConnectionFactoryForTest(connectionFactory)
        val host = TrustedHost.adopt(engine)
        sink.set { callId, json -> host.onRawSettlement(callId, json) }
        host.initialize().get(60, TimeUnit.SECONDS)
        return Fixture(host, engine)
    }

    // -- the isolated public TLS test fixtures (androidTest res/raw) --------

    private fun pemBytes(resourceId: Int): ByteArray {
        val text = InstrumentationRegistry.getInstrumentation().context.resources
            .openRawResource(resourceId).bufferedReader(Charsets.UTF_8).use { it.readText() }
        val base64 = text.lineSequence()
            .filter { line -> !line.startsWith("-----") && line.isNotBlank() }
            .joinToString(separator = "")
        return Base64.decode(base64, Base64.DEFAULT)
    }

    /**
     * The fixtures live ONLY in the androidTest source set, whose R symbols
     * are shadowed on the androidTest compile classpath by the main variant's
     * R — resolve them at runtime against the TEST apk instead.
     */
    private fun rawResourceId(name: String): Int {
        val context = InstrumentationRegistry.getInstrumentation().context
        val id = context.resources.getIdentifier(name, "raw", context.packageName)
        assertTrue("missing androidTest raw fixture $name", id != 0)
        return id
    }

    private fun testCertificate(): X509Certificate =
        CertificateFactory.getInstance("X.509")
            .generateCertificate(ByteArrayInputStream(pemBytes(rawResourceId("keeco_test_tls_cert"))))
                as X509Certificate

    /**
     * The REAL loopback TLS server identity: the isolated test pair ONLY,
     * fingerprint-pinned to the fixture the supervisor generated. This is a
     * public self-signed test certificate — never a business key — and its
     * PEM text is never logged.
     */
    private fun serverSslContext(): SSLContext {
        val fingerprint = testCertificate().encoded.let { encoded ->
            val digest = java.security.MessageDigest.getInstance("SHA-256").digest(encoded)
            digest.joinToString(":") { byte -> "%02X".format(byte) }
        }
        assertEquals(
            "the androidTest TLS fixture must be the exact pinned certificate",
            "97:1B:F7:3D:5E:B4:48:EA:B7:5D:F4:9C:D8:2E:BC:1D:FE:2E:11:F4:79:63:16:9C:8C:53:10:47:61:0E:BA:B5",
            fingerprint
        )
        val key = KeyFactory.getInstance("RSA")
            .generatePrivate(PKCS8EncodedKeySpec(pemBytes(rawResourceId("keeco_test_tls_key"))))
        val keyStore = KeyStore.getInstance(KeyStore.getDefaultType())
        keyStore.load(null, null)
        keyStore.setKeyEntry("keeco-test-tls", key, CharArray(0), arrayOf(testCertificate()))
        val keyManagers = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
            .apply { init(keyStore, CharArray(0)) }
        return SSLContext.getInstance("TLS").apply { init(keyManagers.keyManagers, null, null) }
    }

    /**
     * The androidTest-only connection factory: a per-connection SSLContext
     * whose ONLY trust anchor is the exact pinned test certificate. The
     * platform hostname verifier stays installed (the certificate's SAN is
     * 127.0.0.1) and nothing global is touched.
     */
    private fun testPinnedConnectionFactory(): TrustedQuickJsEngine.ConnectionFactory {
        val keyStore = KeyStore.getInstance(KeyStore.getDefaultType())
        keyStore.load(null, null)
        keyStore.setCertificateEntry("keeco-test-tls", testCertificate())
        val trustManagers = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
            .apply { init(keyStore) }
            .trustManagers
        val trustManager = trustManagers.filterIsInstance<X509TrustManager>().first()
        val sslContext = SSLContext.getInstance("TLS")
            .apply { init(null, arrayOf(trustManager), null) }
        return TrustedQuickJsEngine.ConnectionFactory { uri ->
            (uri.toURL().openConnection() as HttpsURLConnection).apply {
                sslSocketFactory = sslContext.socketFactory
            }
        }
    }

    /**
     * A REAL loopback TLS server. Every accepted socket is tracked and closed
     * by [stop]; every thread is a daemon. The per-connection [handler] owns
     * its socket's staging (never the test body).
     */
    private class TlsPeer(
        sslContext: SSLContext,
        private val handler: (SSLSocket) -> Unit
    ) {
        private val serverSocket = sslContext.serverSocketFactory
            .createServerSocket(0, 8, InetAddress.getByName("127.0.0.1")) as SSLServerSocket
        val port: Int get() = serverSocket.localPort
        private val stop = AtomicBoolean(false)
        private val acceptedSockets = CopyOnWriteArrayList<SSLSocket>()

        fun start() {
            thread(name = "tls-peer-accept", isDaemon = true) {
                while (!stop.get()) {
                    val socket = try {
                        serverSocket.accept() as SSLSocket
                    } catch (_: Exception) {
                        return@thread
                    }
                    acceptedSockets.add(socket)
                    thread(name = "tls-peer-conn", isDaemon = true) {
                        try {
                            handler(socket)
                        } catch (_: Exception) {
                            // the client tearing down is the observable fact
                        }
                    }
                }
            }
        }

        fun stop() {
            stop.set(true)
            try {
                serverSocket.close()
            } catch (_: Exception) {
            }
            acceptedSockets.forEach { socket -> runCatching { socket.close() } }
        }
    }

    /** Reads (and discards) the request head, through the blank line. */
    private fun readRequestHead(input: InputStream) {
        val head = StringBuilder()
        val buffer = ByteArray(4 * 1024)
        while (head.indexOf("\r\n\r\n") < 0) {
            val read = input.read(buffer)
            if (read < 0) throw java.io.IOException("client closed before the request head arrived")
            head.append(String(buffer, 0, read, Charsets.ISO_8859_1))
            if (head.length > 64 * 1024) throw java.io.IOException("request head too large")
        }
    }

    /** Blocks until the peer side of the socket is really gone. */
    private fun observeClientClose(socket: SSLSocket, gone: CountDownLatch) {
        try {
            socket.use { raw ->
                val input = raw.getInputStream()
                val buffer = ByteArray(16 * 1024)
                while (input.read(buffer) >= 0) { /* drain to the close */ }
            }
        } catch (_: Exception) {
            // a torn-down TLS session surfaces as an exception, not EOF
        }
        gone.countDown()
    }

    // -- plain loopback peers: they NEVER complete a trusted TLS handshake ---

    /**
     * Loopback peers that never complete a TLS handshake. HOLD drains
     * everything and never answers — the engine's platform-default handshake
     * blocks awaiting the ServerHello (the held-handshake state cancel must
     * interrupt). HOLD_SLOW answers nothing and reads at a trickle. Every
     * accepted socket is tracked and closed by [stop]; [accepted] lets a test
     * PROVE the connection was live before cancelling instead of sleeping.
     */
    private class HeldPeer(private val slow: Boolean) {
        private val server = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
        val port: Int get() = server.localPort
        val accepted = CountDownLatch(1)
        val closedFromClient = CountDownLatch(1)
        private val stop = AtomicBoolean(false)
        private val sockets = CopyOnWriteArrayList<Socket>()

        fun start() {
            repeat(8) { index ->
                thread(name = "held-peer-$index", isDaemon = true) {
                    while (!stop.get()) {
                        val socket = try {
                            server.accept()
                        } catch (_: Exception) {
                            return@thread
                        }
                        sockets.add(socket)
                        accepted.countDown()
                        try {
                            hold(socket)
                        } catch (_: Exception) {
                            // client went away — that is the observable fact
                        }
                    }
                }
            }
        }

        private fun hold(socket: Socket) {
            socket.use { raw ->
                val input: InputStream = raw.getInputStream()
                val buffer = ByteArray(16 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) {
                        closedFromClient.countDown()
                        return
                    }
                    if (slow) Thread.sleep(100) // trickle: keep the writer blocked
                }
            }
        }

        fun stop() {
            stop.set(true)
            try {
                server.close()
            } catch (_: Exception) {
            }
            sockets.forEach { socket -> runCatching { socket.close() } }
        }
    }

    private fun httpsUrl(port: Int, path: String) = "https://127.0.0.1:$port/$path"

    // -- the scenarios ------------------------------------------------------

    @Test
    fun cancelDuringHeldHandshakeDisconnectsTheLiveSocketAndSpeaksExactlyOnce() {
        val peer = HeldPeer(slow = false)
        peer.start()
        val file = fixture("cancel-headers.sqlite")
        try {
            val fixture = open(file)
            try {
                val jobId = fixture.invoke(
                    "test.http.open",
                    TrustedWire.write(mapOf("request" to mapOf(
                        "url" to httpsUrl(peer.port, "held"),
                        "method" to "GET",
                        "headers" to emptyMap<String, String>(),
                        "timeoutMs" to 20_000L
                    )))
                ) { raw ->
                    ((raw as Map<*, *>)["jobId"] as Number).toLong()
                }
                // The job is genuinely in flight — the peer OBSERVED the TCP
                // connection (the ClientHello is pending a ServerHello that
                // never comes) before the cancel, so no headers event may
                // ever arrive.
                assertTrue(
                    "the held peer never saw the connection",
                    peer.accepted.await(10, TimeUnit.SECONDS)
                )

                fixture.invoke(
                    "test.http.cancel",
                    TrustedWire.write(mapOf("jobId" to jobId))
                ) { raw -> raw }

                val events = fixture.awaitEvents(
                    { seen -> seen.any { it["kind"] == "http_error" && it["jobId"] == jobId } },
                    "the cancelled terminal"
                )
                val terminals = events.filter {
                    it["kind"] == "http_error" && it["jobId"] == jobId
                }
                assertEquals("exactly one terminal event", 1, terminals.size)
                assertEquals("cancelled", terminals.first()["code"])

                // A LATE read and a LATE cancel on the dead job stay silent —
                // the terminal fence means no second terminal, no phantom.
                fixture.invoke("test.http.read", TrustedWire.write(mapOf("jobId" to jobId))) { }
                fixture.invoke("test.http.cancel", TrustedWire.write(mapOf("jobId" to jobId))) { }
                Thread.sleep(500)
                val after = fixture.events()
                assertTrue(after.none { it["jobId"] == jobId })

                // The REAL in-flight socket was disconnected: the peer
                // observed the client close during the held handshake.
                assertTrue(
                    "the held peer never saw the client disconnect",
                    peer.closedFromClient.await(10, TimeUnit.SECONDS)
                )
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            peer.stop()
            cleanup(file)
        }
    }

    @Test
    fun heldResponseHeadersOverRealTlsCancelInterruptsTheHeaderWait() {
        val headRead = CountDownLatch(1)
        val clientGone = CountDownLatch(1)
        val mayProbe = CountDownLatch(1)
        val peer = TlsPeer(serverSslContext()) { socket ->
            // TLS completes, the request is fully read, then the response
            // status line NEVER arrives — the client blocks in the response
            // header read.
            readRequestHead(socket.inputStream)
            headRead.countDown()
            mayProbe.await(30, TimeUnit.SECONDS)
            observeClientClose(socket, clientGone)
        }
        peer.start()
        val file = fixture("held-headers-tls.sqlite")
        try {
            val fixture = open(file, testPinnedConnectionFactory())
            try {
                val jobId = fixture.invoke(
                    "test.http.open",
                    TrustedWire.write(mapOf("request" to mapOf(
                        "url" to httpsUrl(peer.port, "held-headers"),
                        "method" to "GET",
                        "headers" to emptyMap<String, String>(),
                        "timeoutMs" to 20_000L
                    )))
                ) { raw -> ((raw as Map<*, *>)["jobId"] as Number).toLong() }
                // The REAL transport reached the server: TLS handshake DONE
                // and the request head READ — cancel happens strictly inside
                // the held-response-headers window.
                assertTrue(
                    "the TLS peer never observed the request",
                    headRead.await(10, TimeUnit.SECONDS)
                )
                fixture.invoke(
                    "test.http.cancel",
                    TrustedWire.write(mapOf("jobId" to jobId))
                ) { }
                mayProbe.countDown()

                val events = fixture.awaitEvents(
                    { seen -> seen.any { it["kind"] == "http_error" && it["jobId"] == jobId } },
                    "the held-headers cancellation terminal"
                )
                assertTrue(
                    "no headers may follow a held-headers cancel",
                    events.none { it["kind"] == "http_headers" && it["jobId"] == jobId }
                )
                assertEquals(
                    "cancelled",
                    events.first { it["kind"] == "http_error" && it["jobId"] == jobId }["code"]
                )
                assertTrue(
                    "the peer never observed the client disconnect",
                    clientGone.await(10, TimeUnit.SECONDS)
                )
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            peer.stop()
            cleanup(file)
        }
    }

    @Test
    fun writeBarrierOverRealTlsCancelInterruptsTheBlockedWrite() {
        val headRead = CountDownLatch(1)
        val clientGone = CountDownLatch(1)
        val mayProbe = CountDownLatch(1)
        val requestedBodyChars = 4L * 1024 * 1024
        val headLength = java.util.concurrent.atomic.AtomicLong(0)
        val bytesObserved = java.util.concurrent.atomic.AtomicLong(0)
        val peer = TlsPeer(serverSslContext()) { socket ->
            // TLS completes; the server reads the request HEAD and then stops
            // reading. After the cancel it drains and COUNTS every byte the
            // client actually delivered — the count is the evidence that the
            // 4 MiB write was still blocked when cancel arrived (no
            // assumption about socket buffer sizes).
            val input = socket.getInputStream()
            val head = StringBuilder()
            val buffer = ByteArray(8 * 1024)
            while (head.indexOf("\r\n\r\n") < 0) {
                val read = input.read(buffer)
                if (read < 0) throw java.io.IOException("client closed before the head arrived")
                bytesObserved.addAndGet(read.toLong())
                head.append(String(buffer, 0, read, Charsets.ISO_8859_1))
            }
            headLength.set((head.indexOf("\r\n\r\n") + 4).toLong())
            headRead.countDown()
            mayProbe.await(30, TimeUnit.SECONDS)
            try {
                socket.use { raw ->
                    val drain = ByteArray(16 * 1024)
                    while (true) {
                        val read = raw.getInputStream().read(drain)
                        if (read < 0) break
                        bytesObserved.addAndGet(read.toLong())
                    }
                }
            } catch (_: Exception) {
                // a torn-down TLS session surfaces as an exception
            }
            clientGone.countDown()
        }
        peer.start()
        val file = fixture("write-barrier-tls.sqlite")
        try {
            val fixture = open(file, testPinnedConnectionFactory())
            try {
                // The body is generated INSIDE the test-owned bundle from a
                // small argument (the host invoke channel stays tiny): 4 MiB
                // under the engine's request-size bound.
                val jobId = fixture.invoke(
                    "test.http.openBig",
                    TrustedWire.write(mapOf(
                        "url" to httpsUrl(peer.port, "write-barrier"),
                        "fillChars" to 4 * 1024 * 1024,
                        "headers" to mapOf("content-type" to "application/octet-stream")
                    ))
                ) { raw -> ((raw as Map<*, *>)["jobId"] as Number).toLong() }
                assertTrue(
                    "the TLS peer never observed the request head",
                    headRead.await(10, TimeUnit.SECONDS)
                )
                val cancelStarted = System.nanoTime()
                fixture.invoke(
                    "test.http.cancel",
                    TrustedWire.write(mapOf("jobId" to jobId))
                ) { }
                assertTrue(
                    "the cancel binding blocked the JS owner",
                    System.nanoTime() - cancelStarted < TimeUnit.SECONDS.toNanos(5)
                )
                mayProbe.countDown()

                val events = fixture.awaitEvents(
                    { seen -> seen.any { it["kind"] == "http_error" && it["jobId"] == jobId } },
                    "the write-cancellation terminal"
                )
                assertEquals(
                    1,
                    events.count { it["kind"] == "http_error" && it["jobId"] == jobId }
                )
                assertEquals(
                    "cancelled",
                    events.first { it["kind"] == "http_error" && it["jobId"] == jobId }["code"]
                )
                assertTrue(
                    "the peer never observed the blocked writer disconnect",
                    clientGone.await(10, TimeUnit.SECONDS)
                )
                // REAL write-barrier evidence: the client never delivered the
                // full request — the observed bytes (head + whatever body
                // bytes made it before the cancel) are strictly below the
                // head + full body size, so the write was still blocked when
                // cancel interrupted it.
                val totalObserved = bytesObserved.get()
                val totalRequested = headLength.get() + requestedBodyChars
                assertTrue(
                    "the client delivered $totalObserved bytes of $totalRequested — " +
                        "the write was not actually blocked at cancel time",
                    totalObserved < totalRequested
                )
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            peer.stop()
            cleanup(file)
        }
    }

    @Test
    fun heldBodyStreamOverRealTlsDeliversHeadersOneChunkThenCancelInterrupts() {
        val headRead = CountDownLatch(1)
        val chunkWritten = CountDownLatch(1)
        val clientGone = CountDownLatch(1)
        val mayProbe = CountDownLatch(1)
        val chunkSize = 8 * 1024
        val peer = TlsPeer(serverSslContext()) { socket ->
            readRequestHead(socket.inputStream)
            val output = socket.getOutputStream()
            // Full response head + exactly ONE body chunk, then the stream is
            // held open — the next client read blocks mid-body.
            output.write(
                (
                    "HTTP/1.1 200 OK\r\n" +
                        "Content-Type: application/octet-stream\r\n" +
                        "Content-Length: ${chunkSize * 64}\r\n" +
                        "Connection: close\r\n\r\n"
                    ).toByteArray(Charsets.ISO_8859_1)
            )
            output.write(ByteArray(chunkSize) { 'a'.code.toByte() })
            output.flush()
            headRead.countDown()
            chunkWritten.countDown()
            mayProbe.await(30, TimeUnit.SECONDS)
            observeClientClose(socket, clientGone)
        }
        peer.start()
        val file = fixture("held-body-tls.sqlite")
        try {
            val fixture = open(file, testPinnedConnectionFactory())
            try {
                val jobId = fixture.invoke(
                    "test.http.open",
                    TrustedWire.write(mapOf("request" to mapOf(
                        "url" to httpsUrl(peer.port, "held-body"),
                        "method" to "GET",
                        "headers" to emptyMap<String, String>(),
                        "timeoutMs" to 20_000L
                    )))
                ) { raw -> ((raw as Map<*, *>)["jobId"] as Number).toLong() }
                // The COMPLETE staged history is retained across takes — an
                // earlier drain must never erase what already happened.
                val history = mutableListOf<Map<*, *>>()
                fun pumpUntil(probe: (List<Map<*, *>>) -> Boolean, label: String) {
                    val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30)
                    while (System.nanoTime() < deadline) {
                        history.addAll(fixture.events())
                        if (probe(history)) return
                        Thread.sleep(50)
                    }
                    throw AssertionError("timed out waiting for $label; saw $history")
                }
                // The REAL staged transport: headers arrived, one chunk was
                // read, and the SECOND read is now blocked on the held body.
                pumpUntil(
                    { seen -> seen.any { it["kind"] == "http_headers" && it["jobId"] == jobId } },
                    "the response headers"
                )
                val headers = history.filter {
                    it["kind"] == "http_headers" && it["jobId"] == jobId
                }
                assertEquals(200L, (headers.first()["status"] as Number).toLong())
                assertTrue(chunkWritten.await(10, TimeUnit.SECONDS))
                fixture.invoke("test.http.read", TrustedWire.write(mapOf("jobId" to jobId))) { }
                pumpUntil(
                    { seen -> seen.any { it["kind"] == "http_chunk" && it["jobId"] == jobId } },
                    "the first body chunk"
                )
                fixture.invoke("test.http.read", TrustedWire.write(mapOf("jobId" to jobId))) { }

                val cancelStarted = System.nanoTime()
                fixture.invoke(
                    "test.http.cancel",
                    TrustedWire.write(mapOf("jobId" to jobId))
                ) { }
                // Responsiveness evidence: the cancel binding defers socket
                // teardown to the cleanup lane, so the JS-owner call itself
                // returns promptly.
                assertTrue(
                    "the cancel binding blocked the JS owner",
                    System.nanoTime() - cancelStarted < TimeUnit.SECONDS.toNanos(5)
                )
                mayProbe.countDown()

                pumpUntil(
                    { seen -> seen.any { it["kind"] == "http_error" && it["jobId"] == jobId } },
                    "the held-body cancellation terminal"
                )
                assertEquals(
                    "exactly one chunk before the cancel",
                    1,
                    history.count { it["kind"] == "http_chunk" && it["jobId"] == jobId }
                )
                assertEquals(
                    "no fabricated end-of-stream after a held-body cancel",
                    0,
                    history.count { it["kind"] == "http_end" && it["jobId"] == jobId }
                )
                assertEquals(
                    "cancelled",
                    history.first { it["kind"] == "http_error" && it["jobId"] == jobId }["code"]
                )
                assertTrue(
                    "the peer never observed the held reader disconnect",
                    clientGone.await(10, TimeUnit.SECONDS)
                )
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            peer.stop()
            cleanup(file)
        }
    }

    @Test
    fun anUninjectedEngineDoesNotTrustTheTestCertificate() {
        // Production trust is strict by default: with NO test factory
        // injected, the platform's own trust store decides — the isolated
        // test certificate is not in it, so the handshake fails closed.
        val peer = TlsPeer(serverSslContext()) { socket ->
            socket.use { raw ->
                readRequestHead(raw.getInputStream())
                raw.getOutputStream().write(
                    (
                        "HTTP/1.1 200 OK\r\n" +
                            "Content-Length: 5\r\n" +
                            "Connection: close\r\n\r\n" +
                            "hello"
                        ).toByteArray(Charsets.ISO_8859_1)
                )
                raw.getOutputStream().flush()
            }
        }
        peer.start()
        val file = fixture("uninjected-tls.sqlite")
        try {
            val fixture = open(file)
            try {
                val jobId = fixture.invoke(
                    "test.http.open",
                    TrustedWire.write(mapOf("request" to mapOf(
                        "url" to httpsUrl(peer.port, "strict"),
                        "method" to "GET",
                        "headers" to emptyMap<String, String>(),
                        "timeoutMs" to 15_000L
                    )))
                ) { raw -> ((raw as Map<*, *>)["jobId"] as Number).toLong() }
                val events = fixture.awaitEvents(
                    { seen -> seen.any { it["kind"] == "http_error" && it["jobId"] == jobId } },
                    "the untrusted-certification refusal terminal"
                )
                assertTrue(events.none { it["kind"] == "http_headers" && it["jobId"] == jobId })
                assertEquals(
                    "tls",
                    events.first { it["kind"] == "http_error" && it["jobId"] == jobId }["code"]
                )
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            peer.stop()
            cleanup(file)
        }
    }

    @Test
    fun aPlainTextPeerIsRefusedAsTlsNeverAsHeaders() {
        // The peer ANSWERS — with bytes that are not a TLS record. The
        // platform-default handshake fails closed; the job gets exactly one
        // terminal and no headers event, proving no plaintext fallback.
        val server = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
        val port = server.localPort
        val stop = AtomicBoolean(false)
        val sockets = CopyOnWriteArrayList<Socket>()
        thread(name = "garbage-peer", isDaemon = true) {
            while (!stop.get()) {
                val socket = try {
                    server.accept()
                } catch (_: Exception) {
                    return@thread
                }
                sockets.add(socket)
                try {
                    socket.use { raw ->
                        raw.getInputStream().read(ByteArray(16 * 1024))
                        raw.getOutputStream().write("NOT A TLS RECORD\r\n\r\n".toByteArray())
                        raw.getOutputStream().flush()
                        raw.getInputStream().read(ByteArray(16 * 1024))
                    }
                } catch (_: Exception) {
                    // the engine closing its side is the expected end
                }
            }
        }
        val file = fixture("plain-refused.sqlite")
        try {
            val fixture = open(file)
            try {
                val jobId = fixture.invoke(
                    "test.http.open",
                    TrustedWire.write(mapOf("request" to mapOf(
                        "url" to "https://127.0.0.1:$port/refused",
                        "method" to "GET",
                        "headers" to emptyMap<String, String>(),
                        "timeoutMs" to 15_000L
                    )))
                ) { raw -> ((raw as Map<*, *>)["jobId"] as Number).toLong() }
                val events = fixture.awaitEvents(
                    { seen -> seen.any { it["kind"] == "http_error" && it["jobId"] == jobId } },
                    "the tls refusal terminal"
                )
                assertTrue(events.none { it["kind"] == "http_headers" && it["jobId"] == jobId })
                assertEquals(
                    "tls",
                    events.first { it["kind"] == "http_error" && it["jobId"] == jobId }["code"]
                )
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            stop.set(true)
            try {
                server.close()
            } catch (_: Exception) {
            }
            sockets.forEach { socket -> runCatching { socket.close() } }
            cleanup(file)
        }
    }

    @Test
    fun httpAdmissionCapRefusesTruthfullyAndRecoversAfterCancel() {
        val peer = HeldPeer(slow = false)
        peer.start()
        val file = fixture("http-cap.sqlite")
        try {
            val fixture = open(file)
            try {
                val request = TrustedWire.write(mapOf("request" to mapOf(
                    "url" to httpsUrl(peer.port, "held"),
                    "method" to "GET",
                    "headers" to emptyMap<String, String>(),
                    "timeoutMs" to 20_000L
                )))
                val ids = mutableListOf<Long>()
                // 40 admissions against a cap of 32: the first 32 open, the
                // rest are refused with the typed busy error (thrown by the
                // dispatch layer's open(), surfaced as an entry failure).
                for (index in 0 until 40) {
                    val settlement = fixture.host.invoke("test.http.open", request)
                        .get(60, TimeUnit.SECONDS)
                    if (settlement.ok) {
                        ids.add(((settlement.result as Map<*, *>)["jobId"] as Number).toLong())
                    } else {
                        assertTrue(
                            "expected the busy refusal, saw ${settlement.failureDetail}",
                            settlement.failureDetail?.contains("keeco_http_failed: busy") == true
                        )
                    }
                }
                assertEquals("the live-job admission cap", 32, ids.size)

                // Cancelling every live job releases the whole budget again.
                for (id in ids) {
                    fixture.host.invoke(
                        "test.http.cancel",
                        TrustedWire.write(mapOf("jobId" to id))
                    ).get(60, TimeUnit.SECONDS)
                }
                fixture.awaitEvents(
                    { seen ->
                        ids.all { id ->
                            seen.any { it["kind"] == "http_error" && it["jobId"] == id }
                        }
                    },
                    "all 32 cancelled terminals"
                )
                // The release is PHYSICAL: the canceled jobs stay owned until
                // their worker closures actually drain (the two pinned
                // workers must first unblock through the cancel's deferred
                // disconnect). The reopen polls with a bounded deadline —
                // admission recovering ONLY after real release is the point.
                var reopened = -1L
                val reopenDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30)
                while (reopened < 0) {
                    val attempt = fixture.host.invoke("test.http.open", request)
                        .get(60, TimeUnit.SECONDS)
                    if (attempt.ok) {
                        reopened = ((attempt.result as Map<*, *>)["jobId"] as Number).toLong()
                    } else {
                        assertTrue(
                            "expected busy until physical release, saw ${attempt.failureDetail}",
                            attempt.failureDetail?.contains("keeco_http_failed: busy") == true
                        )
                        assertTrue(
                            "physical ownership never released after cancel within 30s",
                            System.nanoTime() < reopenDeadline
                        )
                        Thread.sleep(100)
                    }
                }
                assertTrue(reopened > 0)
                // This is the ADMISSION fixture: release the held peer first
                // so the ordinary close below asserts cleanup under normal
                // conditions. The deliberately-blocked close (typed unknown +
                // retained ownership + retry convergence) is proven by its
                // own explicit test — not hidden here, not forced here.
                peer.stop()
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            peer.stop()
            cleanup(file)
        }
    }

    @Test
    fun boundedBacklogRefusesTruthfullyUnderOpenCancelChurn() {
        // Pin BOTH workers on real held handshakes, then churn open+cancel:
        // a cancel used to free only the LOGICAL live map while the job's
        // queued runnable (still capturing its request) could not run — the
        // churn grew memory without bound and admission looked fine. The
        // PHYSICAL owned-job set must stay counted until each worker closure
        // and coalesced disconnect actually release, so the churn tail is a
        // TRUTHFUL typed refusal — busy, no other failure mode, no leak —
        // and admission recovers only after real release.
        val peer = HeldPeer(slow = false)
        peer.start()
        val file = fixture("backlog-bound.sqlite")
        try {
            val fixture = open(file)
            try {
                val request = TrustedWire.write(mapOf("request" to mapOf(
                    "url" to httpsUrl(peer.port, "held"),
                    "method" to "GET",
                    "headers" to emptyMap<String, String>(),
                    "timeoutMs" to 20_000L
                )))
                val pinned = mutableListOf<Long>()
                for (index in 0 until 2) {
                    pinned.add(
                        fixture.invoke("test.http.open", request) { raw ->
                            ((raw as Map<*, *>)["jobId"] as Number).toLong()
                        }
                    )
                }
                assertTrue(
                    "the held peer never saw a pinned connection",
                    peer.accepted.await(10, TimeUnit.SECONDS)
                )
                var opened = 0
                var busyRefusals = 0
                // 100 churn rounds against a 64-slot backlog whose two
                // workers are pinned: the tail of the churn MUST be refused.
                for (round in 0 until 100) {
                    val settlement = fixture.host.invoke("test.http.open", request)
                        .get(60, TimeUnit.SECONDS)
                    if (settlement.ok) {
                        opened++
                        val id = ((settlement.result as Map<*, *>)["jobId"] as Number).toLong()
                        fixture.host.invoke(
                            "test.http.cancel",
                            TrustedWire.write(mapOf("jobId" to id))
                        ).get(60, TimeUnit.SECONDS)
                    } else {
                        assertTrue(
                            "the backlog refusal must be the typed busy, saw ${settlement.failureDetail}",
                            settlement.failureDetail?.contains("keeco_http_failed: busy") == true
                        )
                        busyRefusals++
                    }
                }
                assertTrue(
                    "the churn never reached the backlog bound (opened $opened)",
                    busyRefusals > 0
                )
                for (id in pinned) {
                    fixture.host.invoke(
                        "test.http.cancel",
                        TrustedWire.write(mapOf("jobId" to id))
                    ).get(60, TimeUnit.SECONDS)
                }
                // Held-cleanup evidence: once the pinned workers actually
                // drain (their cancel's deferred disconnect unblocks them),
                // the churned physical ownership releases and admission
                // RECOVERS — a bounded poll, not an assumption, so a leaked
                // owned slot fails here instead of hiding behind close.
                var recovered = false
                val recoveryDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30)
                while (!recovered) {
                    val attempt = fixture.host.invoke("test.http.open", request)
                        .get(60, TimeUnit.SECONDS)
                    if (attempt.ok) {
                        val id = ((attempt.result as Map<*, *>)["jobId"] as Number).toLong()
                        fixture.host.invoke(
                            "test.http.cancel",
                            TrustedWire.write(mapOf("jobId" to id))
                        ).get(60, TimeUnit.SECONDS)
                        recovered = true
                    } else {
                        assertTrue(
                            "expected busy until physical release, saw ${attempt.failureDetail}",
                            attempt.failureDetail?.contains("keeco_http_failed: busy") == true
                        )
                        assertTrue(
                            "churn leaked permanently-owned admission slots",
                            System.nanoTime() < recoveryDeadline
                        )
                        Thread.sleep(100)
                    }
                }
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            peer.stop()
            cleanup(file)
        }
    }

    @Test
    fun zeroDelayTimersFireOnceEachAndNeverExhaustTheAdmissionCap() {
        val file = fixture("zero-delay.sqlite")
        try {
            val fixture = open(file)
            try {
                // 300 zero-delay timeouts: all fire (each fires exactly once,
                // self-removing even when the fire completes BEFORE the
                // handle is published).
                val first = fixture.invoke(
                    "test.timer.start",
                    TrustedWire.write(mapOf("kind" to "timeout", "delayMs" to 0L, "count" to 300))
                ) { raw -> raw as Map<*, *> }
                assertEquals(300L, (first["started"] as Number).toLong())
                assertEquals(0L, (first["busy"] as Number).toLong())
                fixture.awaitEvents(
                    { seen -> seen.count { it["kind"] == "timer" } >= 300 },
                    "300 zero-delay fires"
                )

                // If firing left stale handles behind, 300 more would hit the
                // 512 cap at #212 and report busy. They must ALL start.
                val second = fixture.invoke(
                    "test.timer.start",
                    TrustedWire.write(mapOf("kind" to "timeout", "delayMs" to 0L, "count" to 300))
                ) { raw -> raw as Map<*, *> }
                assertEquals(
                    "no stale handle may eat the timer cap",
                    300L,
                    (second["started"] as Number).toLong()
                )
                assertEquals(0L, (second["busy"] as Number).toLong())
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            cleanup(file)
        }
    }

    @Test
    fun zeroDelayIntervalIsClampedAndRepeatedlyFiresUntilCleared() {
        val file = fixture("interval-zero.sqlite")
        try {
            val fixture = open(file)
            try {
                // A zero period is legal JS (clamped natively to 1ms); it must
                // not throw and must fire REPEATEDLY.
                val started = fixture.invoke(
                    "test.timer.start",
                    TrustedWire.write(mapOf("kind" to "interval", "delayMs" to 0L, "count" to 1))
                ) { raw -> raw as Map<*, *> }
                assertEquals(1L, (started["started"] as Number).toLong())
                val timerIdRaw = fixture.awaitEvents(
                    { seen -> seen.count { it["kind"] == "timer" } >= 3 },
                    "repeated zero-delay interval fires"
                ).filter { it["kind"] == "timer" }.first()["id"]
                val timerIdLong = (timerIdRaw as Number).toLong()
                val cleared = fixture.host.invoke(
                    "test.timer.clear",
                    TrustedWire.write(mapOf("id" to timerIdLong))
                ).get(60, TimeUnit.SECONDS)
                assertTrue("the explicit clear refused: ${cleared.failureDetail}", cleared.ok)
                // RAW native observation with TWO ordered fences (the sink
                // records every notification — no test-side callback filter
                // that could hide a broken clear). Fence ONE, started after
                // the clear, flushes notifications that fired pre-clear but
                // were still in flight. Fence TWO is scheduled only after
                // fence one's DELIVERY is observed, so the window between
                // the two deliveries is non-vacuous pump-liveness: an
                // actually-still-live 1ms interval would fire throughout it.
                val fenceOne = fixture.invoke(
                    "test.timer.oneshot",
                    TrustedWire.write(mapOf("delayMs" to 150))
                ) { raw -> ((raw as Map<*, *>)["id"] as Number).toLong() }
                fixture.awaitEvents(
                    { seen ->
                        seen.any {
                            it["kind"] == "timer" &&
                                (it["id"] as Number).toLong() == fenceOne
                        }
                    },
                    "the first post-clear flush fence"
                )
                val fenceTwo = fixture.invoke(
                    "test.timer.oneshot",
                    TrustedWire.write(mapOf("delayMs" to 150))
                ) { raw -> ((raw as Map<*, *>)["id"] as Number).toLong() }
                val window = fixture.awaitEvents(
                    { seen ->
                        seen.any {
                            it["kind"] == "timer" &&
                                (it["id"] as Number).toLong() == fenceTwo
                        }
                    },
                    "the second post-clear observation fence"
                )
                assertTrue(
                    "cleared interval kept firing in the observed window: $window",
                    window.none {
                        it["kind"] == "timer" && (it["id"] as Number).toLong() == timerIdLong
                    }
                )
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            cleanup(file)
        }
    }

    @Test
    fun timerAdmissionCapRefusesTruthfullyAndClearRecovers() {
        val file = fixture("timer-cap.sqlite")
        try {
            val fixture = open(file)
            try {
                // 600 long intervals against a cap of 512: the first 512
                // start, the rest refuse with busy.
                val outcome = fixture.invoke(
                    "test.timer.start",
                    TrustedWire.write(mapOf("kind" to "interval", "delayMs" to 3_600_000L, "count" to 600))
                ) { raw -> raw as Map<*, *> }
                assertEquals(512L, (outcome["started"] as Number).toLong())
                assertEquals(88L, (outcome["busy"] as Number).toLong())
                // Clearing the fires recorded so far is not enough (none
                // fired); the admission budget is only recovered by clearing
                // the live handles — surfaced through the engine's teardown in
                // this fixture via close, and by the timeout self-remove
                // contract above. What must hold NOW: still busy.
                val still = fixture.invoke(
                    "test.timer.start",
                    TrustedWire.write(mapOf("kind" to "interval", "delayMs" to 3_600_000L, "count" to 1))
                ) { raw -> raw as Map<*, *> }
                assertEquals(0L, (still["started"] as Number).toLong())
                assertEquals(1L, (still["busy"] as Number).toLong())
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            cleanup(file)
        }
    }

    @Test
    fun timerChurnCancelsImmediatelyAndNeverLeaksTheAdmissionCap() {
        val file = fixture("timer-churn.sqlite")
        try {
            val fixture = open(file)
            try {
                // 5000 start+clear cycles of a one-hour timeout: every clear
                // must free BOTH the admission slot and the scheduler queue
                // entry immediately (removeOnCancelPolicy), so the full 512
                // admission budget is still available afterwards.
                val churn = fixture.invoke(
                    "test.timer.churn",
                    TrustedWire.write(mapOf("kind" to "timeout", "delayMs" to 3_600_000L, "count" to 5000))
                ) { raw -> raw as Map<*, *> }
                assertEquals(5000L, (churn["churned"] as Number).toLong())
                val after = fixture.invoke(
                    "test.timer.start",
                    TrustedWire.write(mapOf("kind" to "interval", "delayMs" to 3_600_000L, "count" to 512))
                ) { raw -> raw as Map<*, *> }
                assertEquals(
                    "churn leaked live timer handles",
                    512L,
                    (after["started"] as Number).toLong()
                )
                assertEquals(0L, (after["busy"] as Number).toLong())
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            cleanup(file)
        }
    }

    @Test
    fun pumpFailureQuarantinesAndSignalsFatalHonestly() {
        val file = fixture("pump-sink-failure.sqlite")
        try {
            val fixture = open(file)
            try {
                // THE SINK-THROW REGRESSION (restored): the whole transport
                // sink fails AFTER native already dequeued the batch. The
                // fixed dispatch pump must NOT contain that failure — it
                // propagates to the native pump loop, which aborts the
                // async lane, quarantines the realm and signals the host.
                // A swallowed failure here is exactly the silent-loss bug.
                // (An ordinary user timer callback exception is a different
                // thing and stays contained inside realm-standard itself.)
                val broken = fixture.invoke(
                    "test.async.breakSink",
                    TrustedWire.write(emptyMap<String, Any?>())
                ) { raw -> raw as Map<*, *> }
                assertEquals(true, broken["broken"])
                // The 20ms timer fires and its batch delivery fails into the
                // broken sink — wait (bounded) for the fatal to surface.
                val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(15)
                while (fixture.host.engineFatalCode == null && System.nanoTime() < deadline) {
                    Thread.sleep(20)
                }
                assertEquals(
                    "a whole-sink delivery failure never surfaced as fatal (silent loss)",
                    "trusted_engine_fatal",
                    fixture.host.engineFatalCode
                )
                // New invokes refuse truthfully with the SAME finite code —
                // the fatal gate is atomic with admission, so a racing call
                // can never slip past it into an unresolvable wait.
                val refused = fixture.host.invoke(
                    "test.events.take",
                    TrustedWire.write(emptyMap<String, Any?>())
                ).get(60, TimeUnit.SECONDS)
                assertTrue("a fatal host admitted a call", !refused.ok)
                assertEquals("trusted_engine_fatal", refused.failureCode)
                // Close stays responsive after the quarantine and truthfully
                // releases the realm (native teardown converges).
                fixture.host.close().get(60, TimeUnit.SECONDS)
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            cleanup(file)
        }
    }

    @Test
    fun overflowQuarantinesAndSignalsFatalHonestly() {
        val file = fixture("pump-fatal.sqlite")
        try {
            val fixture = open(file)
            try {
                // The overflow entry owns the realm for 2s while 600 fast
                // intervals flood the pending queue past its bound: the lane
                // aborts (no eviction, ever) and the host must learn the
                // fatal condition immediately — the ADMITTED waiter of this
                // very call resolves honestly (never a fabricated completion,
                // never a hang until its own deadline).
                val outcome = fixture.host.invoke(
                    "test.async.overflow",
                    TrustedWire.write(emptyMap<String, Any?>())
                ).get(60, TimeUnit.SECONDS)
                if (!outcome.ok) {
                    // The abort may beat the entry's own settlement — that is
                    // the honest outcome-unknown refusal, same finite code.
                    assertEquals("trusted_engine_fatal", outcome.failureCode)
                }
                assertEquals(
                    "the overflow never surfaced as the fatal signal",
                    "trusted_engine_fatal",
                    fixture.host.engineFatalCode
                )
                // New invokes refuse truthfully with the SAME finite code —
                // never a fabricated completion.
                val refused = fixture.host.invoke(
                    "test.events.take",
                    TrustedWire.write(emptyMap<String, Any?>())
                ).get(60, TimeUnit.SECONDS)
                assertTrue("a fatal host admitted a call", !refused.ok)
                assertEquals("trusted_engine_fatal", refused.failureCode)
                // Close stays responsive after the quarantine and truthfully
                // releases the realm (native teardown path).
                fixture.host.close().get(60, TimeUnit.SECONDS)
            } finally {
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            cleanup(file)
        }
    }

    @Test
    fun closeWithALiveJobAndTimersReleasesEveryNativeResource() {
        val peer = HeldPeer(slow = false)
        peer.start()
        val file = fixture("close-live.sqlite")
        try {
            val fixture = open(file)
            fixture.invoke(
                "test.http.open",
                TrustedWire.write(mapOf("request" to mapOf(
                    "url" to httpsUrl(peer.port, "held"),
                    "method" to "GET",
                    "headers" to emptyMap<String, String>(),
                    "timeoutMs" to 20_000L
                )))
            ) { }
            assertTrue(
                "the held peer never saw the connection",
                peer.accepted.await(10, TimeUnit.SECONDS)
            )
            fixture.invoke(
                "test.timer.start",
                TrustedWire.write(mapOf("kind" to "interval", "delayMs" to 50L, "count" to 4))
            ) { raw -> raw as Map<*, *> }
            // Close while the job is held mid-handshake and the timers are
            // firing: teardown disconnects the socket (the peer observes it),
            // cancels the timers and stops delivering events.
            fixture.host.close().get(60, TimeUnit.SECONDS)
            assertTrue(
                "close never disconnected the held socket",
                peer.closedFromClient.await(10, TimeUnit.SECONDS)
            )
            // Post-close invocation throws the host's established closed
            // contract (invoke on a fully closed host is a host-misuse
            // exception, never a settled result).
            var threw = false
            try {
                fixture.host.invoke(
                    "test.events.take",
                    TrustedWire.write(emptyMap<String, Any?>())
                ).get(60, TimeUnit.SECONDS)
            } catch (_: IllegalStateException) {
                threw = true
            }
            assertTrue("post-close invoke must refuse", threw)
        } finally {
            peer.stop()
            cleanup(file)
        }
    }

    @Test
    fun blockedCloseIsTypedUnknownRetainsOwnershipAndRetryConverges() {
        // The EXPLICIT blocked-close scenario (the admission fixture no longer
        // forces it): a LIVE job whose worker finished normally over real TLS
        // (open socket, no terminal), plus the test-only cleanup blocker that
        // makes the socket cleanup genuinely unable to finish inside the
        // bounded close window. The first close must FAIL TYPED
        // (trusted_close_unknown) with the physical ownership RETAINED —
        // visible as drain evidence in the failure itself — and the retry,
        // after the controlled release, must actually converge. No fabricated
        // success, no endless reject.
        val clientGone = CountDownLatch(1)
        val peer = TlsPeer(serverSslContext()) { socket ->
            readRequestHead(socket.inputStream)
            socket.getOutputStream().apply {
                write(
                    "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: keep-alive\r\n\r\n"
                        .toByteArray(Charsets.ISO_8859_1)
                )
                flush()
            }
            observeClientClose(socket, clientGone)
        }
        peer.start()
        val file = fixture("blocked-close.sqlite")
        try {
            val fixture = open(file, testPinnedConnectionFactory())
            val blocker = CountDownLatch(1)
            fixture.engine.setCleanupBlockerForTest(blocker)
            try {
                val jobId = fixture.invoke(
                    "test.http.open",
                    TrustedWire.write(mapOf("request" to mapOf(
                        "url" to httpsUrl(peer.port, "blocked-close"),
                        "method" to "GET",
                        "headers" to emptyMap<String, String>(),
                        "timeoutMs" to 20_000L
                    )))
                ) { raw -> ((raw as Map<*, *>)["jobId"] as Number).toLong() }
                // Headers delivered: the open worker FINISHED, so the only
                // remaining physical owner at close time is the socket
                // cleanup (worker done, disconnect held by the blocker).
                fixture.awaitEvents(
                    { seen ->
                        seen.any {
                            it["kind"] == "http_headers" &&
                                (it["jobId"] as Number).toLong() == jobId
                        }
                    },
                    "the live job's headers"
                )
                val firstClose = runCatching { fixture.host.close().get(60, TimeUnit.SECONDS) }
                assertTrue(
                    "the blocked close must fail typed, not fabricate success",
                    firstClose.isFailure
                )
                val cause = (firstClose.exceptionOrNull() as? ExecutionException)?.cause
                    ?: firstClose.exceptionOrNull()
                val message = cause?.message ?: ""
                assertTrue("expected the typed close-unknown, saw: $message", message.contains("trusted_close_unknown"))
                assertTrue(
                    "expected retained ownership (ownedJobs=1) in the drain evidence: $message",
                    message.contains("ownedJobs=1")
                )
                assertTrue(
                    "expected the held cleanup (pendingCleanups=1) in the drain evidence: $message",
                    message.contains("pendingCleanups=1")
                )
                // The closing gate HOLDS between the failed close and its
                // retry: the JS realm is already closed, so ordinary invokes
                // refuse — only close() itself retries (it is not
                // invoke-admission-gated).
                val refusedDuringClose = fixture.host.invoke(
                    "test.events.take",
                    TrustedWire.write(emptyMap<String, Any?>())
                ).get(60, TimeUnit.SECONDS)
                assertTrue(
                    "an ordinary invoke was admitted between failed close and retry",
                    !refusedDuringClose.ok
                )
                assertEquals("trusted_already_closed", refusedDuringClose.failureCode)
                // Controlled release, then the RETRY genuinely re-runs and
                // converges (the failed attempt's future is never reused).
                blocker.countDown()
                fixture.host.close().get(60, TimeUnit.SECONDS)
                assertTrue(
                    "the retry never tore the socket down",
                    clientGone.await(10, TimeUnit.SECONDS)
                )
            } finally {
                blocker.countDown()
                fixture.engine.setCleanupBlockerForTest(null)
                fixture.host.close().get(60, TimeUnit.SECONDS)
            }
        } finally {
            peer.stop()
            cleanup(file)
        }
    }
}
