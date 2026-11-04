package ac.cn.tlaic.keeco.trusted.shizuku

import ac.cn.tlaic.keeco.KeecoChunkBuffer
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.system.Os
import android.system.OsConstants
import android.system.StructPollfd
import java.security.MessageDigest

/** A stalled FD writer cannot occupy the bounded query worker indefinitely. */
internal object BoundedFrameInput {
    data class Result(val bytes: KeecoChunkBuffer, val sha256: String)
    fun read(fd: ParcelFileDescriptor, expectedSize: Int, deadline: Long, live: () -> Boolean): Result {
        ParcelFileDescriptor.AutoCloseInputStream(fd).use { input ->
            require(expectedSize in 1..786432) { "frame_size_invalid" }
            val bytes = KeecoChunkBuffer(expectedSize)
            val hash = MessageDigest.getInstance("SHA-256")
            val chunk = ByteArray(65536)
            val poll = StructPollfd().apply { this.fd = fd.fileDescriptor; events = OsConstants.POLLIN.toShort() }
            while (true) {
                check(live() && SystemClock.elapsedRealtime() < deadline) { "frame_read_expired_or_cancelled" }
                val waitMs = (deadline - SystemClock.elapsedRealtime()).coerceIn(1, 100).toInt()
                if (Os.poll(arrayOf(poll), waitMs) == 0) continue
                check(live() && SystemClock.elapsedRealtime() < deadline) { "frame_read_expired_or_cancelled" }
                check(poll.revents.toInt() and (OsConstants.POLLERR or OsConstants.POLLNVAL) == 0) { "frame_pipe_failed" }
                // A pipe has one reader. POLLIN or HUP makes this read nonblocking in practice;
                // never call read() on an idle writer merely because a logical deadline exists.
                val count = input.read(chunk)
                if (count < 0) break
                bytes.write(chunk, 0, count)
                hash.update(chunk, 0, count)
            }
            require(bytes.size() == expectedSize) { "frame_length_mismatch" }
            check(live() && SystemClock.elapsedRealtime() < deadline) { "frame_read_expired_or_cancelled" }
            return Result(bytes, hash.digest().joinToString("") { "%02x".format(it) })
        }
    }
}
