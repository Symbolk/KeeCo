package ac.cn.tlaic.keeco.trusted.shizuku

import java.security.MessageDigest

/** Per-service protocol authority. The secret is a nonce, never a KeeCo entity ID or grant. */
internal class ShizukuSessionGuard(private val ownerUid: Int, serviceUid: Int) {
    private var secret: ByteArray? = null
    private var sequence = 0L
    private var closed = false
    init { if (ownerUid !in 10000..99999 || serviceUid != 2000) throw SecurityException("unsupported_identity") }
    @Synchronized fun connect(caller: Int, nonce: String) {
        if (closed || caller != ownerUid || secret != null || !nonce.matches(Regex("[a-f0-9]{64}")))
            throw SecurityException("invalid_binding")
        secret = nonce.toByteArray(Charsets.US_ASCII)
    }
    @Synchronized fun check(caller: Int, nonce: String, next: Long, now: Long, deadline: Long) {
        val expected = secret ?: throw SecurityException("unbound")
        if (closed || caller != ownerUid || !MessageDigest.isEqual(expected, nonce.toByteArray(Charsets.US_ASCII)) ||
            next <= sequence)
            throw SecurityException("stale_request")
        // A delayed Binder request can expire while the OS grant and binding remain valid.
        // Keep authorization failures distinct: the client treats SecurityException as revocation.
        require(deadline > now && deadline - now <= 5_000) { "invalid_deadline" }
        sequence = next
    }
    @Synchronized fun close() { closed = true; secret?.fill(0); secret = null }
}
