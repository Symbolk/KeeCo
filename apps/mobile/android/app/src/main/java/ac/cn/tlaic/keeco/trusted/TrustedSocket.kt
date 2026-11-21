package ac.cn.tlaic.keeco.trusted

import android.util.Base64
import java.net.URI
import java.nio.ByteBuffer
import javax.net.ssl.SSLParameters
import org.java_websocket.client.WebSocketClient
import org.java_websocket.drafts.Draft_6455
import org.java_websocket.handshake.ServerHandshake
import org.java_websocket.protocols.Protocol

/** Bounded native WSS I/O. No account or speech-provider policy lives here. */
class TrustedSocket(private val sslFactory: javax.net.ssl.SSLSocketFactory? = null) {
    private class Job {
        lateinit var socket: WebSocketClient
        val events = mutableListOf<Map<String, Any?>>()
        val writes = mutableListOf<Pair<Int, Long>>()
        var terminal = false
        var bytes = 0
    }
    private val jobs = mutableMapOf<Int, Job>()
    private var sequence = 0
    private var disposed = false
    private val limit = 1024 * 1024
    @Synchronized private fun event(job: Job, value: Map<String, Any?>, bytes: Int = 0) {
        if (job.terminal) return
        if (job.events.size >= 32 || job.bytes + bytes > 2 * limit) { fail(job, "backpressure"); return }
        job.bytes += bytes; job.events.add(value)
    }
    @Synchronized private fun fail(job: Job, code: String) {
        if (job.terminal) return
        job.terminal = true; job.events.clear(); job.bytes = 0; job.writes.clear()
        job.events.add(mapOf("kind" to "error", "code" to code))
        job.socket.closeConnection(1008, "transport failure")
    }
    @Synchronized fun call(operation: String, payload: String): String {
        return try { TrustedWire.write(mapOf("value" to dispatch(operation, payload))) }
        catch (_: Exception) { "{\"error\":\"invalid_or_unavailable\"}" }
    }
    private fun dispatch(operation: String, payload: String): Any? {
        require(payload.length <= 2 * limit)
        val data = TrustedWire.parseFacility(payload, 2 * limit) as? Map<*, *> ?: error("invalid")
        if (operation == "dispose") { close(); return null }
        check(!disposed)
        if (operation == "open") {
            check(jobs.size < 16)
            val raw = data["url"] as? String ?: error("invalid")
            val uri = URI(raw)
            require(raw.length <= 8192 && uri.scheme == "wss" && uri.host != null && uri.rawUserInfo == null && uri.fragment == null)
            val headers = (data["headers"] as? Map<*, *>)?.entries?.associate { (key, value) ->
                require(key is String && value is String && key.matches(Regex("^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,256}$")) && value.length <= 8192 && !value.contains('\r') && !value.contains('\n'))
                require(key.lowercase() !in setOf("host", "cookie", "connection", "upgrade", "proxy-authorization", "content-length") && !key.lowercase().startsWith("sec-websocket-"))
                key to value
            } ?: emptyMap()
            require(headers.size <= 32 && headers.entries.sumOf { it.key.length + it.value.length } <= 32768)
            val protocols = (data["protocols"] as? List<*>)?.map { require(it is String && it.matches(Regex("^[A-Za-z0-9_.-]{1,100}$"))); it } ?: emptyList()
            require(protocols.size <= 4)
            val id = ++sequence; val job = Job()
            job.socket = object : WebSocketClient(uri, Draft_6455(emptyList(), (protocols.ifEmpty { listOf("") }).map { Protocol(it) }, limit), headers, 15000) {
                override fun onSetSSLParameters(parameters: SSLParameters) { parameters.endpointIdentificationAlgorithm = "HTTPS" }
                override fun onOpen(handshake: ServerHandshake) { event(job, mapOf("kind" to "ready", "protocol" to handshake.getFieldValue("Sec-WebSocket-Protocol"))) }
                override fun onMessage(message: String) { val size = message.toByteArray().size; if (size > limit) fail(job, "too_large") else event(job, mapOf("kind" to "message", "binary" to false, "data" to message), size) }
                override fun onMessage(message: ByteBuffer) { val bytes = ByteArray(message.remaining()); message.get(bytes); if (bytes.size > limit) fail(job, "too_large") else event(job, mapOf("kind" to "message", "binary" to true, "data" to Base64.encodeToString(bytes, Base64.NO_WRAP)), bytes.size) }
                override fun onClose(code: Int, reason: String, remote: Boolean) { synchronized(this@TrustedSocket) { if (!job.terminal) { event(job, mapOf("kind" to if (code == 1000 || code == 1005) "closed" else "error", "code" to "closed")); job.terminal = true } } }
                override fun onError(error: Exception) { fail(job, "network") }
            }
            sslFactory?.let { job.socket.setSocketFactory(it) }
            job.socket.connectionLostTimeout = 30
            jobs[id] = job; job.socket.connect(); return id
        }
        val id = (data["id"] as? Number)?.toInt() ?: error("invalid")
        if (operation == "close") { jobs.remove(id)?.let { it.terminal = true; it.socket.closeConnection(1000, "closed") }; return null }
        val job = jobs[id] ?: error("closed")
        if (operation == "poll") {
            if (!job.terminal && job.writes.isNotEmpty()) {
                if (System.currentTimeMillis() - job.writes.first().second > 15000) fail(job, "timeout")
                else if (!job.socket.hasBufferedData()) { job.writes.forEach { event(job, mapOf("kind" to "written", "writeId" to it.first)) }; job.writes.clear() }
            }
            val result = job.events.toList(); job.events.clear(); job.bytes = 0
            if (job.terminal) jobs.remove(id)
            return result
        }
        if (operation == "send") {
            check(!job.terminal && job.socket.isOpen && job.writes.size < 16)
            val writeId = (data["writeId"] as? Number)?.toInt() ?: error("invalid")
            val value = data["data"] as? String ?: error("invalid")
            val binary = data["binary"] == true
            val bytes = if (binary) Base64.decode(value, Base64.NO_WRAP) else value.toByteArray(Charsets.UTF_8)
            require(bytes.size <= 131072)
            if (job.socket.hasBufferedData() && job.writes.size >= 8) error("backpressure")
            if (binary) job.socket.send(bytes) else job.socket.send(value)
            job.writes.add(writeId to System.currentTimeMillis()); return null
        }
        error("invalid")
    }
    @Synchronized fun close() { disposed = true; jobs.values.forEach { it.terminal = true; it.socket.closeConnection(1000, "closed") }; jobs.clear() }
}
