package ac.cn.tlaic.keeco

import org.junit.Assert.*
import org.junit.Test

class KeecoChunkBufferTest {
    @Test fun chunkReadsPreserveOneFourAndSixteenMiBWithoutWholeBufferSnapshots() {
        for (size in listOf(1, 4, 16).map { it * 1024 * 1024 }) {
            val buffer = KeecoChunkBuffer(size)
            val block = ByteArray(65536) { (it % 251).toByte() }
            repeat(size / block.size) { buffer.write(block) }
            for (offset in 0 until size step block.size) assertArrayEquals(block, buffer.copyChunk(offset))
            val first = buffer.copyChunk(0)
            first[0] = 99
            assertEquals(0.toByte(), buffer.copyChunk(0)[0])
        }
    }
    @Test fun rejectsOverflowAndInvalidOffsetsAndCanReleaseData() {
        val buffer = KeecoChunkBuffer(5)
        buffer.write(byteArrayOf(1, 2, 3, 4, 5))
        assertThrows(IllegalArgumentException::class.java) { buffer.write(6) }
        assertThrows(IllegalArgumentException::class.java) { buffer.write(byteArrayOf(6)) }
        assertThrows(IllegalArgumentException::class.java) { buffer.copyChunk(-1) }
        assertThrows(IllegalArgumentException::class.java) { buffer.copyChunk(5) }
        assertArrayEquals(byteArrayOf(4, 5), buffer.copyChunk(3))
        buffer.reset()
        assertEquals(0, buffer.size())
    }
}
