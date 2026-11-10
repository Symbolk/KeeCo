package ac.cn.tlaic.keeco.trusted

import ac.cn.tlaic.keeco.trusted.shizuku.BoundedFrameInput
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** Actual Android pipes, including a live writer that never supplies bytes. No model/Binder claim. */
@RunWith(AndroidJUnit4::class)
class DeviceFramePipeInstrumentedTest {
    @Test fun idleWriterCannotOutliveReadDeadline() {
        val pipe = ParcelFileDescriptor.createPipe()
        val worker = Executors.newSingleThreadExecutor()
        try {
            val future = worker.submit<Boolean> {
                try { BoundedFrameInput.read(pipe[0], 1, SystemClock.elapsedRealtime() + 150) { true }; false }
                catch (_: IllegalStateException) { true }
            }
            assertTrue(future.get(2, TimeUnit.SECONDS))
            assertTrue(pipe[1].fileDescriptor.valid()) // The writer did not have to die to unblock reading.
        } finally { pipe.forEach { it.close() }; worker.shutdownNow() }
    }
    @Test fun cancellationReleasesIdlePipeWhileWriterIsStillAlive() {
        val pipe = ParcelFileDescriptor.createPipe()
        val active = AtomicBoolean(true)
        val worker = Executors.newSingleThreadExecutor()
        try {
            val future = worker.submit<Boolean> {
                try { BoundedFrameInput.read(pipe[0], 1, SystemClock.elapsedRealtime() + 5000) { active.get() }; false }
                catch (_: IllegalStateException) { true }
            }
            Thread.sleep(150)
            active.set(false)
            assertTrue(future.get(2, TimeUnit.SECONDS))
            assertTrue(pipe[1].fileDescriptor.valid())
        } finally { pipe.forEach { it.close() }; worker.shutdownNow() }
    }
    @Test fun readsExactBytesAndRejectsTruncatedOrOversizedFrames() {
        for (declared in listOf(65537, 65536, 65538)) {
            val pipe = ParcelFileDescriptor.createPipe()
            val bytes = ByteArray(65537) { (it % 251).toByte() }
            val writer = Thread { ParcelFileDescriptor.AutoCloseOutputStream(pipe[1]).use { it.write(bytes) } }.apply { start() }
            try {
                if (declared == bytes.size) {
                    val actual = BoundedFrameInput.read(pipe[0], declared, SystemClock.elapsedRealtime() + 5000) { true }
                    assertArrayEquals(bytes, actual.bytes.toByteArray())
                    assertEquals(java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }, actual.sha256)
                } else {
                    assertThrows(IllegalArgumentException::class.java) {
                        BoundedFrameInput.read(pipe[0], declared, SystemClock.elapsedRealtime() + 5000) { true }
                    }
                }
            } finally { pipe.forEach { it.close() }; writer.join(2000); assertFalse(writer.isAlive) }
        }
    }
}
