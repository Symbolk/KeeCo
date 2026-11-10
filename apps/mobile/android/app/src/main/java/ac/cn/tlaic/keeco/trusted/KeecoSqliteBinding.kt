package ac.cn.tlaic.keeco.trusted

import androidx.sqlite.SQLiteConnection
import androidx.sqlite.SQLiteStatement
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import androidx.sqlite.driver.bundled.SQLITE_OPEN_CREATE
import androidx.sqlite.driver.bundled.SQLITE_OPEN_FULLMUTEX
import androidx.sqlite.driver.bundled.SQLITE_OPEN_READWRITE
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

/**
 * The native MobileSqliteBinding edge (host/sqlite-binding.ts contract).
 *
 * - One exclusive owner per database file: a process-wide registry refuses a
 *   second open of the same absolute path, so two activity instances (or a
 *   leaked host) can never race the same file.
 * - `execute` runs EXACTLY one statement (enforced lexically BEFORE prepare,
 *   because AndroidX `prepare` discards any tail), reports `read` exactly as
 *   SQLite does (`columnCount > 0`), returns typed rows for reads and the
 *   precise `changes()` count for writes, and fails closed on integers
 *   outside ±(2^53 − 1) with the taxonomy token
 *   `sqlite_integer_out_of_range`.
 * - `executeScript` tokenizes the FULL script (quotes and comments aware)
 *   and preflights every statement head fail-closed BEFORE the first one
 *   runs. Execution itself is SEQUENTIAL: atomicity is the caller driver's
 *   transaction, not a native all-or-nothing promise.
 * - `close` is idempotent; the registry claim is released only after the
 *   connection actually closed, so an honest retry stays possible.
 *
 * Port values are exactly the shared `MobileSqliteValue` set — null, string,
 * number (finite, safe-integer range), blob. Booleans, NaN/Infinity and
 * out-of-range integers are REFUSED, never coerced.
 */
class KeecoSqliteBinding private constructor(
    val path: String,
    private val connection: SQLiteConnection
) {

    class BindingFailure(val code: String, detail: String) : Exception("$code: $detail")

    /** Host claim required by the shared bridge: app-private single owner. */
    val exclusive: Boolean = true

    @Volatile
    private var closed = false

    val isClosed: Boolean get() = closed

    /** Result of one `execute`, as plain JSON-serializable values. */
    data class Outcome(val read: Boolean, val rows: List<Map<String, Any?>>, val changes: Long)

    /**
     * Runs exactly one statement. [params] carries shared port values only:
     * null, String, Long/Int/Double/Float (finite, safe range), ByteArray.
     */
    fun execute(sql: String, params: List<Any?>): Outcome {
        SqlScript.assertSingleStatement(sql)
        synchronized(this) {
            ensureOpen()
            val statement = prepare(sql)
            try {
                bindParams(statement, params)
                val columnCount = statement.getColumnCount()
                return if (columnCount > 0) {
                    val names = (0 until columnCount).map { statement.getColumnName(it) }
                    val rows = ArrayList<Map<String, Any?>>()
                    while (statement.step()) {
                        val row = LinkedHashMap<String, Any?>(columnCount)
                        for (column in 0 until columnCount) {
                            row[names[column]] = readValue(statement, column)
                        }
                        rows.add(row)
                        if (rows.size > MAX_ROWS) {
                            throw BindingFailure("sqlite_read_too_large", "read exceeds $MAX_ROWS rows")
                        }
                    }
                    Outcome(read = true, rows = rows, changes = 0)
                } else {
                    while (statement.step()) { /* writes step at most once; loop is defensive */ }
                    Outcome(read = false, rows = emptyList(), changes = queryChanges())
                }
            } finally {
                statement.close()
            }
        }
    }

    /**
     * Runs a multi-statement script: full lexical preflight first (nothing
     * executes unless EVERY statement tokenizes and is inside the grammar),
     * then the statements run SEQUENTIALLY. Atomicity across the script is
     * the caller driver's transaction (see sqlite-driver.ts); a native
     * failure midway surfaces with no silent skip.
     */
    fun executeScript(sql: String) {
        val statements = SqlScript.split(sql) // preflight: throws before anything runs
        synchronized(this) {
            ensureOpen()
            for (statement in statements) {
                val prepared = prepare(statement.sql)
                try {
                    while (prepared.step()) { /* script grammar is writes/pragmas only */ }
                } finally {
                    prepared.close()
                }
            }
        }
    }

    /** Idempotent close; releases the registry claim only on real release. */
    fun close() {
        synchronized(this) {
            if (closed) return
            connection.close()
            closed = true
            registry.remove(path, this)
        }
    }

    // -- internals -----------------------------------------------------------

    private fun ensureOpen() {
        if (closed) throw BindingFailure("sqlite_closed", "the binding is closed")
    }

    private fun prepare(sql: String): SQLiteStatement =
        try {
            connection.prepare(sql)
        } catch (e: Exception) {
            throw BindingFailure("sqlite_statement_failed", e.message ?: "prepare failed")
        }

    private fun bindParams(statement: SQLiteStatement, params: List<Any?>) {
        if (params.size > 999) throw BindingFailure("sqlite_param_overflow", "too many parameters")
        for ((index, value) in params.withIndex()) {
            val position = index + 1
            try {
                when (value) {
                    null -> statement.bindNull(position)
                    is String -> statement.bindText(position, value)
                    is Long -> {
                        requireSafeInteger(value)
                        statement.bindLong(position, value)
                    }
                    is Int -> {
                        statement.bindLong(position, value.toLong())
                    }
                    is Double -> {
                        requireFinite(value)
                        statement.bindDouble(position, value)
                    }
                    is Float -> {
                        requireFinite(value.toDouble())
                        statement.bindDouble(position, value.toDouble())
                    }
                    is ByteArray -> statement.bindBlob(position, value)
                    else -> throw BindingFailure(
                        "sqlite_param_invalid",
                        "parameter ${index + 1} is outside the MobileSqliteValue port"
                    )
                }
            } catch (e: BindingFailure) {
                throw e
            } catch (e: Exception) {
                throw BindingFailure("sqlite_bind_failed", e.message ?: "bind failed")
            }
        }
    }

    private fun requireSafeInteger(value: Long) {
        if (value > SAFE_INTEGER || value < -SAFE_INTEGER) {
            throw BindingFailure(
                "sqlite_param_invalid",
                "parameter integer $value exceeds the safe integer range"
            )
        }
    }

    private fun requireFinite(value: Double) {
        if (value.isNaN() || value.isInfinite()) {
            throw BindingFailure("sqlite_param_invalid", "parameter is not a finite number")
        }
    }

    private fun readValue(statement: SQLiteStatement, column: Int): Any? {
        if (statement.isNull(column)) return null
        return when (statement.getColumnType(column)) {
            SQLITE_DATA_INTEGER -> {
                val raw = statement.getLong(column)
                // Direct range comparison: overflow-safe (no abs()).
                if (raw > SAFE_INTEGER || raw < -SAFE_INTEGER) {
                    throw BindingFailure(
                        "sqlite_integer_out_of_range",
                        "column value $raw exceeds the safe integer range"
                    )
                }
                raw
            }
            SQLITE_DATA_FLOAT -> statement.getDouble(column)
            SQLITE_DATA_TEXT -> statement.getText(column)
            SQLITE_DATA_BLOB -> statement.getBlob(column)
            else -> throw BindingFailure(
                "sqlite_value_invalid",
                "column ${column + 1} has an unreadable type"
            )
        }
    }

    /** Precise change count of the previous write on THIS connection. */
    private fun queryChanges(): Long {
        val statement = prepare("SELECT changes()")
        try {
            if (!statement.step()) {
                throw BindingFailure("sqlite_statement_failed", "changes() returned no row")
            }
            return statement.getLong(0)
        } finally {
            statement.close()
        }
    }

    companion object {
        private const val MAX_ROWS = 10_000
        private const val SAFE_INTEGER = 9_007_199_254_740_991L // 2^53 - 1

        // androidx.sqlite data-type constants (SQLite.kt).
        private const val SQLITE_DATA_INTEGER = 1
        private const val SQLITE_DATA_FLOAT = 2
        private const val SQLITE_DATA_TEXT = 3
        private const val SQLITE_DATA_BLOB = 4

        /** Registry value held only during open() itself. */
        private object Opening

        private val registry = ConcurrentHashMap<String, Any>()

        /**
         * Opens the database at [file] with this process as its only owner.
         * The canonical path is required (fail-closed — no absolute-path
         * fallback that could split ownership across path spellings), and a
         * live binding for the same path refuses with `sqlite_already_owned`.
         */
        fun open(file: File): KeecoSqliteBinding {
            val canonical = try {
                file.absoluteFile.canonicalPath
            } catch (e: IOException) {
                throw BindingFailure(
                    "sqlite_open_failed",
                    "the database path could not be canonicalized"
                )
            }
            file.parentFile?.mkdirs()
            if (registry.putIfAbsent(canonical, Opening) != null) {
                throw BindingFailure(
                    "sqlite_already_owned",
                    "another owner holds $canonical in this process"
                )
            }
            val connection = try {
                BundledSQLiteDriver().open(
                    canonical,
                    SQLITE_OPEN_READWRITE or SQLITE_OPEN_CREATE or SQLITE_OPEN_FULLMUTEX
                )
            } catch (e: Exception) {
                registry.remove(canonical, Opening)
                throw BindingFailure("sqlite_open_failed", e.message ?: "native open failed")
            }
            val binding = KeecoSqliteBinding(canonical, connection)
            registry[canonical] = binding
            return binding
        }

        /** Whether a live binding holds [file] (test/audit surface). */
        fun isOwned(file: File): Boolean {
            val canonical = try {
                file.absoluteFile.canonicalPath
            } catch (_: IOException) {
                return false
            }
            return registry[canonical] is KeecoSqliteBinding
        }
    }
}
