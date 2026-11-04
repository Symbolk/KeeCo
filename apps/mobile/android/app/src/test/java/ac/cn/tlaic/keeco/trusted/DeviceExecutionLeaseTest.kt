package ac.cn.tlaic.keeco.trusted

import org.junit.Assert.*
import org.junit.Test

class DeviceExecutionLeaseTest {
    @Test fun cannotOutliveItsWindowAndCannotRestartAfterStop() {
        val lease = DeviceExecutionLease("binding", 1000)
        assertTrue(lease.valid("binding", 1000))
        assertFalse(lease.valid("other", 1000))
        assertFalse(lease.valid("binding", 16000))
        assertThrows(IllegalStateException::class.java) { lease.renew("binding", 1, 16000) }
        val active = DeviceExecutionLease("binding", 1000)
        for (now in 6000L..116000L step 5000) active.renew("binding", 1, now)
        assertTrue(active.valid("binding", 120999))
        assertFalse(active.valid("binding", 121000))
        active.stop()
        assertThrows(IllegalStateException::class.java) { active.renew("binding", 1, 120000) }
    }
    @Test fun rejectsChangedBindingAndRegressedFenceWithoutExtendingLease() {
        val lease = DeviceExecutionLease("binding", 1000)
        lease.renew("binding", 5, 2000)
        assertThrows(IllegalArgumentException::class.java) { lease.renew("other", 5, 3000) }
        assertThrows(IllegalArgumentException::class.java) { lease.renew("binding", 4, 3000) }
        assertFalse(lease.valid("binding", 17000))
    }
}
