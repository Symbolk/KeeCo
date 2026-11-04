package ac.cn.tlaic.keeco.trusted.shizuku

import org.junit.Assert.*
import org.junit.Test

/** JVM state/authority tests, not Binder or Android device acceptance. */
class ShizukuSessionGuardTest {
    @Test fun rejectsOtherUidUserReplayAndClosedBinding() {
        val guard = ShizukuSessionGuard(10123, 2000)
        assertThrows(SecurityException::class.java) { guard.connect(10124, "a".repeat(64)) }
        guard.connect(10123, "a".repeat(64))
        assertThrows(SecurityException::class.java) { guard.check(10124, "a".repeat(64), 1, 100, 101) }
        assertThrows(SecurityException::class.java) { guard.check(10123, "b".repeat(64), 1, 100, 101) }
        guard.check(10123, "a".repeat(64), 1, 100, 101)
        assertThrows(SecurityException::class.java) { guard.check(10123, "a".repeat(64), 1, 100, 101) }
        guard.close()
        assertThrows(SecurityException::class.java) { guard.check(10123, "a".repeat(64), 3, 100, 101) }
        assertThrows(SecurityException::class.java) { ShizukuSessionGuard(110123, 2000) }
        assertThrows(SecurityException::class.java) { ShizukuSessionGuard(10123, 0) }
    }

    @Test fun expiredRequestDoesNotRevokeValidBindingOrWeakenCallerChecks() {
        val guard = ShizukuSessionGuard(10123, 2000)
        guard.connect(10123, "a".repeat(64))
        // Binder transports this category as a request failure, not an authorization failure.
        assertThrows(IllegalArgumentException::class.java) { guard.check(10123, "a".repeat(64), 1, 101, 101) }
        assertThrows(IllegalArgumentException::class.java) { guard.check(10123, "a".repeat(64), 2, 100, 10_101) }
        assertThrows(SecurityException::class.java) { guard.check(10124, "a".repeat(64), 3, 101, 101) }
        assertThrows(SecurityException::class.java) { guard.check(10123, "b".repeat(64), 3, 101, 101) }
        guard.check(10123, "a".repeat(64), 3, 101, 102)
        assertThrows(SecurityException::class.java) { guard.check(10123, "a".repeat(64), 3, 101, 102) }
    }
}
