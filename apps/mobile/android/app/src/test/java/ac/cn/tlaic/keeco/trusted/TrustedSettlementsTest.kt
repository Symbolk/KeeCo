package ac.cn.tlaic.keeco.trusted

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * JVM tests for the native settlement validation mirror: the exact envelope
 * rules of validateTrustedSettlement — 4 keys per branch, closed failure
 * vocabulary, bounded details, callId syntax, strict ABI parse.
 */
class TrustedSettlementsTest {

    private fun validate(text: String): TrustedSettlements.Settlement? {
        val reason = ArrayDeque<String>()
        return TrustedSettlements.validate(TrustedWire.parse(text), reason)
    }

    @Test
    fun acceptsExactSuccessAndFailureShapes() {
        val ok = validate("""{"kind":"completion","callId":"host-000001","ok":true,"result":{"accountId":"a1"}}""")
        assertNotNull(ok)
        assertTrue(ok.ok)
        assertEquals(mapOf("accountId" to "a1"), ok.result)

        val failure = validate(
            """{"kind":"completion","callId":"host-000002","ok":false,"failure":{"code":"trusted_entry_failed","detail":"boom"}}"""
        )
        assertNotNull(failure)
        assertEquals("trusted_entry_failed", failure.failureCode)
        assertEquals("boom", failure.failureDetail)
    }

    @Test
    fun refusesExtraMembersBadCodesAndDetails() {
        assertNull(validate("""{"kind":"completion","callId":"h","ok":true,"result":1,"extra":2}"""))
        assertNull(validate("""{"kind":"completion","callId":"host-000001","ok":true}"""))
        assertNull(validate(
            """{"kind":"completion","callId":"host-000001","ok":false,"failure":{"code":"made_up","detail":"x"}}"""
        ))
        assertNull(validate(
            """{"kind":"completion","callId":"host-000001","ok":false,"failure":{"code":"trusted_entry_failed","detail":""}}"""
        ))
        assertNull(validate("""{"kind":"done","callId":"host-000001","ok":true,"result":1}"""))
        assertNull(validate("""{"kind":"completion","callId":"bad id!","ok":true,"result":1}"""))
    }

    @Test
    fun abiVersionParseIsStrict() {
        assertEquals(Pair(1, 0), TrustedSettlements.parseAbiVersion("1.0"))
        assertEquals(Pair(2, 13), TrustedSettlements.parseAbiVersion("2.13"))
        assertNull(TrustedSettlements.parseAbiVersion("01.0"))
        assertNull(TrustedSettlements.parseAbiVersion("1"))
        assertNull(TrustedSettlements.parseAbiVersion("1.0.0"))
        assertNull(TrustedSettlements.parseAbiVersion(" 1.0"))
        assertNull(TrustedSettlements.parseAbiVersion("+1.0"))
        // Overflow is a typed refusal, never a crash or a silent clamp.
        assertNull(TrustedSettlements.parseAbiVersion("9999999999.0"))
        assertNull(TrustedSettlements.parseAbiVersion("1.9999999999"))
    }
}
