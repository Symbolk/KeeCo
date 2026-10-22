package ac.cn.tlaic.keeco.trusted

import android.util.Base64
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Native crypto facility for the trusted engine (IdentityCryptoPort).
 *
 * Real SecureRandom, real SHA-256, real 32-byte base64url tokens. There is
 * no deterministic dev variant and no fallback path: the trusted bundle's
 * uuid minting and session-token minting go through these functions and
 * nothing else.
 *
 * SECRET HANDLING NOTE: `randomUrlSafeToken` output IS a session credential.
 * It never crosses the ABI, never reaches the UI, and must never be logged.
 */
object KeecoCrypto {

    private val random = SecureRandom()

    /** Fills [bytes] with cryptographically secure random values. */
    fun nextBytes(bytes: ByteArray): ByteArray {
        random.nextBytes(bytes)
        return bytes
    }

    fun randomBytes(count: Int): ByteArray {
        require(count in 0..65536) { "randomBytes count out of range" }
        val bytes = ByteArray(count)
        random.nextBytes(bytes)
        return bytes
    }

    /**
     * UTF-8 encoding with WHATWG/TextEncoder semantics: Java's
     * String.toByteArray(UTF_8) replaces unpaired surrogates with '?'
     * (0x3F), while the shared TS side replaces them with U+FFFD
     * (EF BF BD). Identity hashes must agree across languages, so the
     * encoder here performs the same replacement explicitly.
     */
    fun encodeUtf8Whatwg(text: String): ByteArray {
        val out = java.io.ByteArrayOutputStream(text.length)
        var index = 0
        while (index < text.length) {
            val code = text[index].code
            when {
                code < 0x80 -> out.write(code)
                code < 0x800 -> {
                    out.write(0xC0 or (code ushr 6))
                    out.write(0x80 or (code and 0x3F))
                }
                code in 0xD800..0xDBFF -> {
                    val next = if (index + 1 < text.length) text[index + 1].code else 0
                    if (next in 0xDC00..0xDFFF) {
                        val combined = 0x10000 + ((code - 0xD800) shl 10) + (next - 0xDC00)
                        out.write(0xF0 or (combined ushr 18))
                        out.write(0x80 or ((combined ushr 12) and 0x3F))
                        out.write(0x80 or ((combined ushr 6) and 0x3F))
                        out.write(0x80 or (combined and 0x3F))
                        index += 1
                    } else {
                        outUffd(out)
                    }
                }
                code in 0xDC00..0xDFFF -> outUffd(out) // lone low surrogate
                else -> {
                    out.write(0xE0 or (code ushr 12))
                    out.write(0x80 or ((code ushr 6) and 0x3F))
                    out.write(0x80 or (code and 0x3F))
                }
            }
            index += 1
        }
        return out.toByteArray()
    }

    private fun outUffd(out: java.io.ByteArrayOutputStream) {
        out.write(0xEF); out.write(0xBF); out.write(0xBD)
    }

    /** SHA-256 of the WHATWG UTF-8 encoding of [text], lowercase hex. */
    fun sha256Hex(text: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(encodeUtf8Whatwg(text))
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            val v = b.toInt() and 0xFF
            sb.append("0123456789abcdef"[v ushr 4]).append("0123456789abcdef"[v and 0xF])
        }
        return sb.toString()
    }

    /** 32 random bytes, unpadded base64url — the session-token shape. */
    fun randomUrlSafeToken(): String =
        Base64.encodeToString(
            randomBytes(32),
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
        )
}
