package ac.cn.tlaic.keeco

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.assertFalse

class NativeResultTransferFramesTest {
    @Test fun navigationReleasesSettledAndLateResultsWithoutTouchingTheNewDocument() {
        val released = mutableListOf<Pair<String, String>>()
        val frames = NativeResultTransferFrames()
        fun observe(generation: Long, id: String, call: String): Boolean = frames.observe(generation, id, call) { released.add(id to call) }
        frames.advance(1)
        assertTrue(observe(1,"first","call1")); assertTrue(observe(1,"second","call2"))
        frames.advance(2)
        assertEquals(listOf("first" to "call1", "second" to "call2"), released)
        assertFalse(observe(1,"late","call3"))
        assertTrue(observe(2,"current","call4"))
        frames.forget("current","wrong-call")
        frames.advance(3)
        assertEquals(listOf("first" to "call1", "second" to "call2", "late" to "call3", "current" to "call4"), released)
    }
}
