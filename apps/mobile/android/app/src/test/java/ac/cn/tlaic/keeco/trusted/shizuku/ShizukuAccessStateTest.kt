package ac.cn.tlaic.keeco.trusted.shizuku

import org.junit.Assert.*
import org.junit.Test

/** Deterministic ordering only: not proof of a real OS dialog, Binder or process stop. */
class ShizukuAccessStateTest {
    @Test fun grantArrivingDuringPermissionDialogContinuesOnlyOnResume() {
        val state = ShizukuAccessState(true)
        state.begin(1); state.pause()
        assertNull(state.grant(1, true))
        assertFalse(state.canBind(1))
        assertEquals(1, state.resume())
        assertTrue(state.canBind(1))
        state.bound(1)
        state.pause(); assertNull(state.resume())
    }
    @Test fun disconnectInvalidatesQueuedRequestLateGrantAndAnOlderCallback() {
        val state = ShizukuAccessState(true)
        state.begin(1); state.disconnect()
        assertFalse(state.pending(1))
        assertNull(state.grant(1, true)); assertFalse(state.canBind(1))
        state.begin(2)
        assertNull(state.grant(1, true)); assertFalse(state.canBind(1))
        assertEquals(2, state.grant(2, true)); assertTrue(state.canBind(2))
        state.disconnect(); assertFalse(state.canBind(2))
    }
    @Test fun failedAndRejectedReleaseRemainOwnedAndRetryable() {
        val ledger = ShizukuReleaseLedger<String>()
        ledger.retain("original-service")
        assertEquals(listOf("original-service"), ledger.claim())
        assertTrue(ledger.claim().isEmpty())
        ledger.finish("original-service", false)
        assertFalse(ledger.isEmpty())
        assertEquals(listOf("original-service"), ledger.claim())
        ledger.finish("original-service", false)
        assertFalse(ledger.isEmpty())
        assertEquals(listOf("original-service"), ledger.claim())
        ledger.finish("original-service", true)
        assertTrue(ledger.isEmpty())
    }
    @Test fun platformAdmissionExcludesOlderAndroidRootAndOtherUsers() {
        assertFalse(ShizukuAccessState.supported(29, 13, 2000, 0))
        assertTrue(ShizukuAccessState.supported(30, 13, 2000, 0))
        assertFalse(ShizukuAccessState.supported(36, 12, 2000, 0))
        assertFalse(ShizukuAccessState.supported(36, 13, 0, 0))
        assertFalse(ShizukuAccessState.supported(36, 13, 2000, 10))
    }
}
