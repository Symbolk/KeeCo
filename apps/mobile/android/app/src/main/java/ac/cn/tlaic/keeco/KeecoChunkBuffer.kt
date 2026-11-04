package ac.cn.tlaic.keeco

import java.io.ByteArrayOutputStream

/** Bounded native bytes. A read copies only its chunk, never the whole source. */
internal class KeecoChunkBuffer(private val limit: Int) : ByteArrayOutputStream() {
    init { require(limit > 0) }
    @Synchronized override fun write(value: Int) {
        require(count < limit) { "byte_budget_exceeded" }
        super.write(value)
    }
    @Synchronized override fun write(bytes: ByteArray, offset: Int, length: Int) {
        require(length >= 0 && length <= limit - count) { "byte_budget_exceeded" }
        super.write(bytes, offset, length)
    }
    @Synchronized fun copyChunk(offset: Int): ByteArray {
        require(offset >= 0 && offset < count) { "invalid_byte_offset" }
        return buf.copyOfRange(offset, minOf(offset + 65536, count))
    }
}
