package ac.cn.tlaic.keeco.trusted

/**
 * Bounded STRICT JSON wire for the trusted seam (phase 4).
 *
 * The QuickJS↔Kotlin boundary exchanges ONLY:
 *  - the closed trusted bundle source (packaged asset, immutable input),
 *  - the fixed native adapter dispatch source (packaged asset, immutable),
 *  - JSON strings carrying facility calls and settlements.
 *
 * No UI-originated JavaScript is ever evaluated, and no payload value is ever
 * interpolated into evaluated source: payloads cross through the pending-value
 * native binding read by the fixed dispatch script (see trusted-dispatch.js).
 *
 * Grammar strictness mirrors the shared JSON rules exactly:
 *  - numbers follow RFC 8259 (`-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?`)
 *    — `01`, `1.`, `1e`, `.5`, `+1` are REFUSED, not best-effort accepted;
 *  - integral numbers within ±(2^53 − 1) decode as Long, everything else
 *    (including out-of-range integers) as Double, refused if non-finite;
 *  - depth ≤ 16, nodes ≤ 4096, UTF-8 bytes ≤ 256 KiB on BOTH parse and write;
 *  - NaN/Infinity, raw control characters, trailing content: refused.
 */
object TrustedWire {

    const val MAX_DEPTH = 16
    const val MAX_NODES = 4096
    const val MAX_SETTLEMENT_BYTES = 256 * 1024

    /** Kotlin has no '\f' escape; a literal form feed in a char literal is
     * fragile in tooling, so the constant is spelled by code point. */
    private const val FORM_FEED = '\u000c'

    private val SAFE_INTEGER = 9_007_199_254_740_991L // 2^53 - 1

    class WireException(message: String) : Exception(message)

    private class Parser(private val text: String) {
        var index = 0
        var nodes = 0

        fun parse(): Any? {
            val value = parseValue(0)
            skipWhitespace()
            if (index != text.length) throw WireException("trailing content after JSON value")
            return value
        }

        private fun parseValue(depth: Int): Any? {
            if (depth > MAX_DEPTH) throw WireException("JSON depth exceeds $MAX_DEPTH")
            if (++nodes > MAX_NODES) throw WireException("JSON node count exceeds $MAX_NODES")
            skipWhitespace()
            if (index >= text.length) throw WireException("unexpected end of JSON")
            return when (val c = text[index]) {
                '{' -> parseObject(depth)
                '[' -> parseArray(depth)
                '"' -> parseString()
                't' -> { expect("true"); true }
                'f' -> { expect("false"); false }
                'n' -> { expect("null"); null }
                else -> if (c == '-' || c in '0'..'9') parseNumber() else throw WireException("unexpected character '$c'")
            }
        }

        private fun parseObject(depth: Int): LinkedHashMap<String, Any?> {
            index++ // {
            val map = LinkedHashMap<String, Any?>()
            skipWhitespace()
            if (index < text.length && text[index] == '}') {
                index++; return map
            }
            while (true) {
                skipWhitespace()
                if (index >= text.length || text[index] != '"') throw WireException("object key expected")
                val key = parseString()
                skipWhitespace()
                if (index >= text.length || text[index] != ':') throw WireException("':' expected")
                index++
                map[key] = parseValue(depth + 1)
                skipWhitespace()
                if (index >= text.length) throw WireException("unterminated object")
                when (text[index]) {
                    ',' -> index++
                    '}' -> { index++; return map }
                    else -> throw WireException("',' or '}' expected")
                }
            }
        }

        private fun parseArray(depth: Int): ArrayList<Any?> {
            index++ // [
            val list = ArrayList<Any?>()
            skipWhitespace()
            if (index < text.length && text[index] == ']') {
                index++; return list
            }
            while (true) {
                list.add(parseValue(depth + 1))
                skipWhitespace()
                if (index >= text.length) throw WireException("unterminated array")
                when (text[index]) {
                    ',' -> index++
                    ']' -> { index++; return list }
                    else -> throw WireException("',' or ']' expected")
                }
            }
        }

        private fun parseString(): String {
            index++ // opening quote
            val sb = StringBuilder()
            while (index < text.length) {
                when (val c = text[index]) {
                    '"' -> { index++; return sb.toString() }
                    '\\' -> {
                        index++
                        if (index >= text.length) throw WireException("unterminated escape")
                        when (val e = text[index]) {
                            '"' -> sb.append('"')
                            '\\' -> sb.append('\\')
                            '/' -> sb.append('/')
                            'b' -> sb.append('\b')
                            'f' -> sb.append(FORM_FEED)
                            'n' -> sb.append('\n')
                            'r' -> sb.append('\r')
                            't' -> sb.append('\t')
                            'u' -> {
                                if (index + 4 >= text.length) throw WireException("bad unicode escape")
                                val code = text.substring(index + 1, index + 5).toIntOrNull(16)
                                    ?: throw WireException("bad unicode escape")
                                sb.append(code.toChar())
                                index += 4
                            }
                            else -> throw WireException("bad escape")
                        }
                        index++
                    }
                    else -> {
                        if (c.code < 0x20) throw WireException("raw control character in string")
                        sb.append(c); index++
                    }
                }
            }
            throw WireException("unterminated string")
        }

        /** Strict RFC 8259 number: no leading zeros, digits after the dot. */
        private fun parseNumber(): Any {
            val start = index
            if (text[index] == '-') index++
            // Integer part: 0 | [1-9][0-9]*
            if (index >= text.length) throw WireException("invalid number")
            if (text[index] == '0') {
                index++
                if (index < text.length && text[index] in '0'..'9') {
                    throw WireException("invalid number: leading zero")
                }
            } else if (text[index] in '1'..'9') {
                while (index < text.length && text[index] in '0'..'9') index++
            } else {
                throw WireException("invalid number")
            }
            var integral = true
            if (index < text.length && text[index] == '.') {
                integral = false
                index++
                if (index >= text.length || text[index] !in '0'..'9') {
                    throw WireException("invalid number: missing fraction digits")
                }
                while (index < text.length && text[index] in '0'..'9') index++
            }
            if (index < text.length && (text[index] == 'e' || text[index] == 'E')) {
                integral = false
                index++
                if (index < text.length && (text[index] == '+' || text[index] == '-')) index++
                if (index >= text.length || text[index] !in '0'..'9') {
                    throw WireException("invalid number: missing exponent digits")
                }
                while (index < text.length && text[index] in '0'..'9') index++
            }
            val raw = text.substring(start, index)
            if (integral) {
                // toLongOrNull accepts only exactly-representable values; the
                // direct range comparison below is overflow-safe (no abs()).
                val asLong = raw.toLongOrNull()
                if (asLong != null && asLong <= SAFE_INTEGER && asLong >= -SAFE_INTEGER) {
                    return asLong
                }
            }
            val asDouble = raw.toDoubleOrNull() ?: throw WireException("invalid number")
            if (asDouble.isNaN() || asDouble.isInfinite()) {
                throw WireException("number out of finite range")
            }
            return asDouble
        }

        private fun expect(word: String) {
            if (!text.startsWith(word, index)) throw WireException("expected literal")
            index += word.length
        }

        private fun skipWhitespace() {
            while (index < text.length &&
                (text[index] == ' ' || text[index] == '\t' || text[index] == '\n' || text[index] == '\r')
            ) index++
        }
    }

    /** Parses one bounded STRICT JSON document; throws [WireException]. */
    fun parse(text: String): Any? {
        requireBound(text)
        return Parser(text).parse()
    }

    /**
     * INTERNAL trusted-facility parse entry (phase 5d): the native HTTP
     * facility legitimately carries request documents (model context/uploads)
     * far larger than the 256 KiB UI/request/settlement wire. This entry
     * allows ONE explicitly larger byte bound with the IDENTICAL strict
     * grammar, depth, node and number rules — nothing about the parser is
     * loosened and the UI/settlement boundary ([parse]/[write]) is untouched.
     * Only the native facility bindings call this; never a host-facing seam.
     */
    fun parseFacility(text: String, maxUtf8Bytes: Int): Any? {
        if (utf8Bytes(text) > maxUtf8Bytes) {
            throw WireException("document exceeds the internal facility $maxUtf8Bytes byte bound")
        }
        return Parser(text).parse()
    }

    fun parseOrNull(text: String): Any? = try { parse(text) } catch (_: WireException) { null }

    /** Serializes plain Kotlin JSON values with the same bounds as parse. */
    fun writeFacility(value: Any?, maxUtf8Bytes: Int): String {
        val sb = StringBuilder()
        writeValue(value, 0, sb, intArrayOf(0))
        val text = sb.toString()
        if (utf8Bytes(text) > maxUtf8Bytes) throw WireException("internal facility result exceeds its byte bound")
        return text
    }

    fun write(value: Any?): String {
        val sb = StringBuilder()
        val nodes = intArrayOf(0)
        writeValue(value, 0, sb, nodes)
        val text = sb.toString()
        requireBound(text)
        return text
    }

    private fun writeValue(value: Any?, depth: Int, sb: StringBuilder, nodes: IntArray) {
        if (depth > MAX_DEPTH) throw WireException("serialization depth exceeded")
        if (++nodes[0] > MAX_NODES) throw WireException("serialization node count exceeded")
        when (value) {
            null -> sb.append("null")
            is String -> writeString(value, sb)
            is Boolean -> sb.append(if (value) "true" else "false")
            is Int -> sb.append(value.toString())
            is Long -> sb.append(value.toString())
            is Double -> {
                if (value.isNaN() || value.isInfinite()) throw WireException("cannot serialize non-finite number")
                sb.append(value.toString())
            }
            is Float -> writeValue(value.toDouble(), depth, sb, nodes)
            is Number -> throw WireException(
                "cannot serialize ${value::class.simpleName}: not a plain JSON number"
            )
            is Map<*, *> -> {
                sb.append('{')
                var first = true
                for ((k, v) in value) {
                    if (!first) sb.append(',')
                    first = false
                    writeString(k.toString(), sb)
                    sb.append(':')
                    writeValue(v, depth + 1, sb, nodes)
                }
                sb.append('}')
            }
            is Iterable<*> -> {
                sb.append('[')
                var first = true
                for (v in value) {
                    if (!first) sb.append(',')
                    first = false
                    writeValue(v, depth + 1, sb, nodes)
                }
                sb.append(']')
            }
            else -> throw WireException("cannot serialize value of type ${value::class.simpleName}")
        }
    }

    private fun writeString(text: String, sb: StringBuilder) {
        // A JSON writer MUST accept any string VALUE and encode it validly:
        // every U+0000..001F control travels as a short escape (\b \t \n
        // \f \r) or a \u00XX escape — never emitted raw and never refused.
        // (The PARSER rejects raw control characters in JSON input; that is
        // a separate, correct rule.) Surrogates pass through unchanged so
        // the WHATWG lone-surrogate semantics stay identical on the wire.
        sb.append('"')
        for (c in text) {
            when {
                c == '"' -> sb.append("\\\"")
                c == '\\' -> sb.append("\\\\")
                c == '\n' -> sb.append("\\n")
                c == '\r' -> sb.append("\\r")
                c == '\t' -> sb.append("\\t")
                c == '\b' -> sb.append("\\b")
                c == FORM_FEED -> sb.append("\\f")
                c.code < 0x20 -> sb.append("\\u").append(String.format("%04x", c.code))
                else -> sb.append(c)
            }
        }
        sb.append('"')
    }

    private fun requireBound(text: String) {
        if (utf8Bytes(text) > MAX_SETTLEMENT_BYTES) {
            throw WireException("document exceeds the $MAX_SETTLEMENT_BYTES byte bound")
        }
    }

    /** UTF-8 byte size with WHATWG semantics (lone surrogate → 3 bytes U+FFFD). */
    fun utf8Bytes(text: String): Int {
        var count = 0
        var index = 0
        while (index < text.length) {
            val code = text[index].code
            if (code < 0x80) {
                count += 1
            } else if (code < 0x800) {
                count += 2
            } else if (code in 0xD800..0xDBFF) {
                val next = if (index + 1 < text.length) text[index + 1].code else 0
                if (next in 0xDC00..0xDFFF) {
                    count += 4
                    index += 1
                } else {
                    count += 3 // lone high surrogate → U+FFFD
                }
            } else if (code in 0xDC00..0xDFFF) {
                count += 3 // lone low surrogate → U+FFFD
            } else {
                count += 3
            }
            index += 1
        }
        return count
    }
}
