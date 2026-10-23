package ac.cn.tlaic.keeco.trusted

/**
 * Quote- and comment-aware SQL script tokenizer (phase 4).
 *
 * AndroidX `SQLiteConnection.prepare` executes ONE statement and DISCARDS the
 * tail (it is only a prefix helper — see util/SQLStatementParser upstream).
 * The shared binding contract instead requires a multi-statement
 * `executeScript` that tokenizes the whole script. This tokenizer provides
 * the statement boundaries that prepare() cannot.
 *
 * It is a boundary scanner, not a SQL parser: it understands exactly the
 * lexical contexts SQLite's own tokenizer defines — whitespace, line
 * comments, block comments, single-quoted string literals with escaping,
 * double-quoted and backtick-quoted identifiers and bracket identifiers —
 * and splits statements on semicolons only OUTSIDE those contexts. Comments
 * act as token SEPARATORS: "CREATE" + a block comment + "TABLE" tokenizes as
 * two words, exactly as SQLite reads it.
 *
 * Fail-closed by construction: an unterminated literal or comment, an
 * unsupported statement head (including CREATE TRIGGER, whose body can
 * contain BEGIN..END with embedded semicolons this grammar does not parse),
 * or a non-empty tail that is not a comment throws [SqlScriptException];
 * nothing is silently skipped.
 *
 * Atomicity honesty: `executeScript` runs the statements SEQUENTIALLY; the
 * caller's driver owns transaction/atomicity semantics. This tokenizer only
 * guarantees the script is lexically complete and allowed BEFORE the first
 * statement executes.
 */
object SqlScript {

    class SqlScriptException(val code: String, detail: String) : Exception("$code: $detail")

    /**
     * Statement heads `executeScript` accepts (the signed migration
     * grammar). Everything else — including SELECT-only reads and CTEs —
     * is refused during preflight, before any statement runs.
     */
    private val ALLOWED_HEADS = setOf(
        "PRAGMA", "BEGIN", "COMMIT", "END", "ROLLBACK", "SAVEPOINT", "RELEASE",
        "CREATE", "ALTER", "DROP", "INSERT", "REPLACE", "UPDATE", "DELETE",
        "ANALYZE", "REINDEX", "VACUUM"
    )

    /** CREATE sub-forms whose bodies carry statement-like semicolons. */
    private val REFUSED_CREATE_KINDS = setOf("TRIGGER", "VIEW")

    private const val MAX_STATEMENTS = 10_000
    private const val MAX_SQL_BYTES = 4 * 1024 * 1024

    /** One scanned statement: raw SQL text (trimmed, without the terminator). */
    data class Statement(val sql: String)

    /**
     * Splits [script] into statements. Throws on any lexical violation, on
     * a head outside the grammar, or on an unsupported CREATE sub-form.
     */
    fun split(script: String): List<Statement> {
        if (TrustedWire.utf8Bytes(script) > MAX_SQL_BYTES) {
            throw SqlScriptException("sqlite_script_too_large", "script exceeds 4 MiB")
        }
        val statements = ArrayList<Statement>()
        val current = StringBuilder()
        var index = 0
        val text = script
        val length = text.length

        fun pushStatement() {
            val candidate = current.toString().trim()
            current.setLength(0)
            if (candidate.isEmpty()) return
            preflightHead(candidate)
            statements.add(Statement(candidate))
            if (statements.size > MAX_STATEMENTS) {
                throw SqlScriptException("sqlite_script_too_large", "script exceeds statement bound")
            }
        }

        while (index < length) {
            val c = text[index]
            when {
                c == '-' && index + 1 < length && text[index + 1] == '-' -> {
                    // Line comment: consumed; acts as a token separator.
                    index += 2
                    while (index < length && text[index] != '\n') index++
                    if (current.isNotEmpty()) current.append(' ')
                }
                c == '/' && index + 1 < length && text[index + 1] == '*' -> {
                    // Block comment: consumed; acts as a token separator.
                    index += 2
                    while (true) {
                        if (index + 1 >= length) {
                            throw SqlScriptException("sqlite_script_malformed", "unterminated block comment")
                        }
                        if (text[index] == '*' && text[index + 1] == '/') {
                            index += 2
                            break
                        }
                        index++
                    }
                    if (current.isNotEmpty()) current.append(' ')
                }
                c == '\'' || c == '"' || c == '`' -> {
                    // Quoted literal/identifier: copied verbatim including escapes.
                    val quote = c
                    current.append(c)
                    index++
                    while (true) {
                        if (index >= length) {
                            throw SqlScriptException(
                                "sqlite_script_malformed",
                                "unterminated " +
                                    (if (quote == '\'') "string literal" else "quoted identifier")
                            )
                        }
                        val q = text[index]
                        current.append(q)
                        index++
                        if (q == quote) {
                            if (index < length && text[index] == quote) {
                                current.append(quote) // doubled escape '' or "" or ``
                                index++
                            } else {
                                break
                            }
                        }
                    }
                }
                c == '[' -> {
                    // Bracket identifier: copied verbatim, no escape inside.
                    current.append(c)
                    index++
                    while (true) {
                        if (index >= length) {
                            throw SqlScriptException("sqlite_script_malformed", "unterminated bracket identifier")
                        }
                        val q = text[index]
                        current.append(q)
                        index++
                        if (q == ']') break
                    }
                }
                c == ';' -> {
                    pushStatement()
                    index++
                }
                else -> {
                    current.append(c)
                    index++
                }
            }
        }
        pushStatement()
        if (statements.isEmpty()) {
            throw SqlScriptException("sqlite_script_empty", "the script carries no statements")
        }
        return statements
    }

    /**
     * Head preflight, shared by every statement: the first word must be in
     * the grammar, and a CREATE must not be a TRIGGER (or VIEW) — those
     * bodies embed BEGIN..END blocks with semicolons this lexical grammar
     * deliberately does not parse, so executing a partially-parsed trigger
     * body is refused rather than risk partial writes.
     */
    private fun preflightHead(statement: String) {
        val words = headWords(statement)
        val head = words.firstOrNull() ?: throw SqlScriptException(
            "sqlite_script_statement_refused", "statement carries no head word"
        )
        if (head !in ALLOWED_HEADS) {
            throw SqlScriptException(
                "sqlite_script_statement_refused",
                "statement head '$head' is outside the allowed script grammar"
            )
        }
        if (head == "CREATE") {
            // Skip TEMP/TEMPORARY and schema qualifiers before the object kind.
            var at = 1
            while (at < words.size && words[at] in setOf("TEMP", "TEMPORARY")) at++
            val kind = words.getOrNull(at)
            if (kind in REFUSED_CREATE_KINDS) {
                throw SqlScriptException(
                    "sqlite_script_statement_refused",
                    "CREATE $kind bodies are outside the supported script grammar"
                )
            }
        }
    }

    /** First few whitespace-separated uppercased words of a statement. */
    private fun headWords(statement: String): List<String> =
        statement.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
            .take(3)
            .map { word ->
                // Stop each word at non-head characters (quotes, parens).
                val cleaned = word.takeWhile { it.isLetter() }
                cleaned.uppercase()
            }

    /**
     * `execute` runs EXACTLY one statement: this check refuses a sql string
     * whose token stream carries more than one, including a quoted or
     * commented semicolon-lookalike tail, so prepare()'s tail-discarding
     * can never silently drop work.
     */
    fun assertSingleStatement(sql: String) {
        if (TrustedWire.utf8Bytes(sql) > MAX_SQL_BYTES) {
            throw SqlScriptException("sqlite_script_too_large", "statement exceeds 4 MiB")
        }
        var index = 0
        val length = sql.length
        while (index < length) {
            val c = sql[index]
            when {
                c == '-' && index + 1 < length && sql[index + 1] == '-' -> {
                    index += 2
                    while (index < length && sql[index] != '\n') index++
                }
                c == '/' && index + 1 < length && sql[index + 1] == '*' -> {
                    index += 2
                    var closed = false
                    while (index < length) {
                        if (sql[index] == '*' && index + 1 < length && sql[index + 1] == '/') {
                            index += 2
                            closed = true
                            break
                        }
                        index++
                    }
                    if (!closed) throw SqlScriptException("sqlite_script_malformed", "unterminated block comment")
                }
                c == '\'' || c == '"' || c == '`' -> {
                    val quote = c
                    index++
                    var closed = false
                    while (index < length) {
                        if (sql[index] == quote) {
                            index++
                            if (index < length && sql[index] == quote) index++ else {
                                closed = true
                                break
                            }
                        } else {
                            index++
                        }
                    }
                    if (!closed) throw SqlScriptException("sqlite_script_malformed", "unterminated quoted context")
                }
                c == '[' -> {
                    index++
                    while (index < length && sql[index] != ']') index++
                    if (index >= length) throw SqlScriptException("sqlite_script_malformed", "unterminated bracket identifier")
                    index++
                }
                c == ';' -> {
                    // A semicolon is legal only as the trailing terminator;
                    // content after it (beyond comments and whitespace) means
                    // more than one statement.
                    var scan = index + 1
                    var tailHasContent = false
                    while (scan < length) {
                        val t = sql[scan]
                        if (t == '-' && scan + 1 < length && sql[scan + 1] == '-') {
                            while (scan < length && sql[scan] != '\n') scan++
                        } else if (t == '/' && scan + 1 < length && sql[scan + 1] == '*') {
                            scan += 2
                            while (scan < length &&
                                !(sql[scan] == '*' && scan + 1 < length && sql[scan + 1] == '/')
                            ) scan++
                            scan += 2
                        } else if (!t.isWhitespace()) {
                            tailHasContent = true
                            break
                        } else {
                            scan++
                        }
                    }
                    if (tailHasContent) {
                        throw SqlScriptException(
                            "sqlite_multiple_statements",
                            "execute() runs exactly one statement; use executeScript()"
                        )
                    }
                    return
                }
                else -> index++
            }
        }
    }
}
