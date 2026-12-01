package ac.cn.tlaic.keeco.trusted

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/**
 * JVM tests for the bounded JSON wire (mirrors the shared plain-JSON rules:
 * depth/nodes bounds, safe integers, no NaN/Infinity, no trailing content).
 */
class TrustedWireTest {

    @Test
    fun parsesPlainValues() {
        assertEquals(mapOf("a" to 1L, "b" to "x", "c" to null, "d" to true),
            TrustedWire.parse("""{"a":1,"b":"x","c":null,"d":true}"""))
        assertEquals(listOf(1L, 2L, 3L), TrustedWire.parse("[1,2,3]"))
        assertEquals(3.5, TrustedWire.parse("3.5"))
        assertEquals(null, TrustedWire.parse("null"))
    }

    @Test
    fun safeIntegersStayLongAndOversizedBecomeDouble() {
        assertEquals(9_007_199_254_740_991L, TrustedWire.parse("9007199254740991"))
        assertTrue(TrustedWire.parse("9007199254740993") is Double)
    }

    @Test
    fun strictRfc8259NumberGrammar() {
        // Leading zeros, bare dot, trailing dot, dangling exponent, plus
        // sign: all refused — never leniently coerced.
        assertFailsWith<TrustedWire.WireException> { TrustedWire.parse("01") }
        assertFailsWith<TrustedWire.WireException> { TrustedWire.parse("1.") }
        assertFailsWith<TrustedWire.WireException> { TrustedWire.parse(".5") }
        assertFailsWith<TrustedWire.WireException> { TrustedWire.parse("+1") }
        assertFailsWith<TrustedWire.WireException> { TrustedWire.parse("1e") }
        assertFailsWith<TrustedWire.WireException> { TrustedWire.parse("1e+") }
        assertFailsWith<TrustedWire.WireException> { TrustedWire.parse("-") }
        // Extreme magnitudes are handled without overflow crash:
        // MIN/MAX long stay in safe-double territory or refuse cleanly.
        assertTrue(TrustedWire.parse("-9007199254740993") is Double)
        assertTrue(TrustedWire.parse("9223372036854775808") is Double) // MAX_LONG + 1
        assertTrue(TrustedWire.parse("-9223372036854775809") is Double) // MIN_LONG - 1
    }

    @Test
    fun rejectsDepthNodesAndTrailingContent() {
        val deep = "[".repeat(20) + "]".repeat(20)
        assertFailsWith<TrustedWire.WireException> { TrustedWire.parse(deep) }
        val wide = "[" + (1..5000).joinToString(",") { "1" } + "]"
        assertFailsWith<TrustedWire.WireException> { TrustedWire.parse(wide) }
        assertFailsWith<TrustedWire.WireException> { TrustedWire.parse("{} {}") }
    }

    @Test
    fun roundTripsBlobMarkersAndEscapes() {
        // A SQLite blob larger than the node budget still crosses as one Base64 scalar.
        val blob = ByteArray(TrustedWire.MAX_NODES + 1) { it.toByte() }
        val value = mapOf(
            "blob" to mapOf("__blob__" to java.util.Base64.getEncoder().encodeToString(blob)),
            "text" to "line\n\"quoted\"\t\\"
        )
        assertEquals(value, TrustedWire.parse(TrustedWire.write(value)))
    }

    @Test
    fun writerEncodesEveryControlCharAndParserRefusesRawOnes() {
        // EVERY U+0000..001F must be writable (short or \u00XX escape) and
        // round-trip exactly — the writer never refuses a string value.
        val allControls = (0..0x1F).map { it.toChar() }.joinToString("")
        assertEquals(allControls, TrustedWire.parse(TrustedWire.write(allControls)))
        // Parsed JSON numbers stay Long per the number contract.
        assertEquals(
            listOf(0L, 1L, 15L, 16L, 255L),
            TrustedWire.parse(TrustedWire.write(listOf(0, 1, 15, 16, 255)))
        )
        // The PARSER still rejects a RAW control character inside a string.
        assertFailsWith<TrustedWire.WireException> {
            TrustedWire.parse("\"a\u0000b\"")
        }
        // \u0000 escapes are legal JSON input.
        assertEquals("a\u0000b", TrustedWire.parse("\"a\\u0000b\""))
    }

    @Test
    fun utf8ByteCountUsesEncodingSemantics() {
        assertEquals(1, TrustedWire.utf8Bytes("K"))
        assertEquals(2, TrustedWire.utf8Bytes("é"))
        assertEquals(3, TrustedWire.utf8Bytes("中"))
        // Lone surrogate encodes as U+FFFD: 3 bytes.
        assertEquals(3, TrustedWire.utf8Bytes("\ud800"))
    }
}
