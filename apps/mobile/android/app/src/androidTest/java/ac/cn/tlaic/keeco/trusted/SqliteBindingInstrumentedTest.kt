package ac.cn.tlaic.keeco.trusted

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Instrumented tests against the REAL bundled SQLite driver (phase 4 native
 * evidence). Fixture databases live in the instrumentation code-cache root —
 * separate from the daily/default app data — and every test cleans up in a
 * finally block.
 */
@RunWith(AndroidJUnit4::class)
class SqliteBindingInstrumentedTest {

    private fun fixture(name: String): File =
        File(ApplicationProvider.getApplicationContext<Context>().codeCacheDir, "sql-fixtures/$name")

    @Test
    fun quotedAndCommentSemicolonsDoNotSplitStatements() {
        val file = fixture("quoted.sqlite")
        try {
            val db = KeecoSqliteBinding.open(file)
            db.executeScript(
                """
                CREATE TABLE t (id INTEGER PRIMARY KEY, note TEXT NOT NULL); -- create; done
                INSERT INTO t (note) VALUES ('semi; colon');/* inline; comment */
                INSERT INTO t (note) VALUES ('it''s quoted');
                """.trimIndent()
            )
            val outcome = db.execute("SELECT note FROM t ORDER BY id", emptyList())
            assertTrue(outcome.read)
            assertEquals(
                listOf("semi; colon", "it's quoted"),
                outcome.rows.map { it["note"] }
            )
            db.close()
        } finally {
            file.parentFile?.deleteRecursively()
        }
    }

    @Test
    fun multilineMigrationsRunWholeOrNotAtAll() {
        val file = fixture("migration.sqlite")
        try {
            val db = KeecoSqliteBinding.open(file)
            // Tail head (SELECT) is outside the script grammar: refused
            // BEFORE anything runs, so the earlier CREATE never happened.
            assertThrows(SqlScript.SqlScriptException::class.java) {
                db.executeScript(
                    """
                    CREATE TABLE m (id INTEGER PRIMARY KEY,
                                    label TEXT NOT NULL);
                    SELECT * FROM m;
                    """.trimIndent()
                )
            }
            val outcome = db.execute(
                "SELECT count(*) AS n FROM sqlite_master WHERE name = 'm'", emptyList()
            )
            assertEquals(0L, outcome.rows[0]["n"])
            // The same migration without the tail applies completely.
            db.executeScript(
                "CREATE TABLE m (id INTEGER PRIMARY KEY,\n label TEXT NOT NULL);\nINSERT INTO m (label) VALUES ('ok');"
            )
            db.close()
            val reopened = KeecoSqliteBinding.open(file)
            val rows = reopened.execute("SELECT count(*) AS n FROM m", emptyList()).rows
            assertEquals(1L, rows[0]["n"])
            reopened.close()
        } finally {
            file.parentFile?.deleteRecursively()
        }
    }

    @Test
    fun transactionsRollBackAtomically() {
        val file = fixture("txn.sqlite")
        try {
            val db = KeecoSqliteBinding.open(file)
            db.executeScript("CREATE TABLE t (id INTEGER PRIMARY KEY);")
            db.executeScript("BEGIN; INSERT INTO t (id) VALUES (1); ROLLBACK;")
            assertEquals(0L, db.execute("SELECT count(*) AS n FROM t", emptyList()).rows[0]["n"])
            db.executeScript("BEGIN; INSERT INTO t (id) VALUES (2); COMMIT;")
            assertEquals(1L, db.execute("SELECT count(*) AS n FROM t", emptyList()).rows[0]["n"])
            db.close()
        } finally {
            file.parentFile?.deleteRecursively()
        }
    }

    @Test
    fun changesArePreciseAndReadsAreDetectedByColumns() {
        val file = fixture("changes.sqlite")
        try {
            val db = KeecoSqliteBinding.open(file)
            db.executeScript("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT);")
            assertEquals(1L, db.execute("INSERT INTO t (v) VALUES ('a')", emptyList()).changes)
            db.execute("INSERT INTO t (v) VALUES ('b')", emptyList())
            db.execute("INSERT INTO t (v) VALUES ('c')", emptyList())
            assertEquals(3L, db.execute("UPDATE t SET v = 'x'", emptyList()).changes)
            assertEquals(2L, db.execute("DELETE FROM t WHERE id IN (1,2)", emptyList()).changes)
            // Parameterized read: column count decides read, params bind typed.
            val read = db.execute("SELECT v FROM t WHERE id = ?", listOf(3L))
            assertTrue(read.read)
            assertEquals(listOf("x"), read.rows.map { it["v"] })
            assertFalse(db.execute("INSERT INTO t (v) VALUES (?)", listOf("typed")).read)
            db.close()
        } finally {
            file.parentFile?.deleteRecursively()
        }
    }

    @Test
    fun integersOutsideSafeRangeAreRefusedOnRead() {
        val file = fixture("range.sqlite")
        try {
            val db = KeecoSqliteBinding.open(file)
            db.executeScript("CREATE TABLE big (v INTEGER);")
            // Written through the driver's own script path is fine at the
            // SQLite level; the READ must fail closed with the taxonomy token.
            db.execute("INSERT INTO big (v) VALUES (9007199254740993)", emptyList())
            val failure = assertThrows(KeecoSqliteBinding.BindingFailure::class.java) {
                db.execute("SELECT v FROM big", emptyList())
            }
            assertEquals("sqlite_integer_out_of_range", failure.code)
            db.close()
        } finally {
            file.parentFile?.deleteRecursively()
        }
    }

    @Test
    fun blobsRoundTripTyped() {
        val file = fixture("blob.sqlite")
        try {
            val db = KeecoSqliteBinding.open(file)
            db.executeScript("CREATE TABLE b (id INTEGER PRIMARY KEY, payload BLOB);")
            val blob = byteArrayOf(0, 1, 2, -1, 127, -128)
            db.execute("INSERT INTO b (payload) VALUES (?)", listOf(blob))
            val outcome = db.execute("SELECT payload FROM b WHERE id = 1", emptyList())
            assertTrue(outcome.read)
            assertTrue(outcome.rows[0]["payload"] is ByteArray)
            assertTrue((outcome.rows[0]["payload"] as ByteArray).contentEquals(blob))
            db.close()
        } finally {
            file.parentFile?.deleteRecursively()
        }
    }

    @Test
    fun closeIsIdempotentAndSecondOwnerIsRefused() {
        val file = fixture("owner.sqlite")
        try {
            val first = KeecoSqliteBinding.open(file)
            assertThrows(KeecoSqliteBinding.BindingFailure::class.java) {
                KeecoSqliteBinding.open(file)
            }
            first.close()
            first.close() // repeated close is not an error
            assertFalse(KeecoSqliteBinding.isOwned(file))
            val second = KeecoSqliteBinding.open(file) // released claim is re-openable
            second.close()
        } finally {
            file.parentFile?.deleteRecursively()
        }
    }

    @Test
    fun blockCommentsSeparateTokensLikeWhitespace() {
        val file = fixture("comments.sqlite")
        try {
            val db = KeecoSqliteBinding.open(file)
            // A comment is whitespace to SQLite: CREATE/**/TABLE is CREATE TABLE.
            db.executeScript("CREATE/**/TABLE c (x TEXT); INSERT/**/INTO c VALUES ('v');")
            assertEquals(
                listOf("v"),
                db.execute("SELECT x FROM c", emptyList()).rows.map { it["x"] }
            )
            db.close()
        } finally {
            file.parentFile?.deleteRecursively()
        }
    }

    @Test
    fun incompleteTriggersAreRefusedAndCompleteTriggersExecuteAtomically() {
        val file = fixture("trigger.sqlite")
        try {
            val db = KeecoSqliteBinding.open(file)
            assertThrows(SqlScript.SqlScriptException::class.java) {
                db.executeScript(
                    "CREATE TABLE a (x TEXT);" +
                        "CREATE TRIGGER t AFTER INSERT ON a BEGIN SELECT 1;"
                )
            }
            // The preflight refused the WHOLE script: the earlier CREATE
            // never ran.
            assertEquals(
                0L,
                db.execute(
                    "SELECT count(*) AS n FROM sqlite_master WHERE name = 'a'",
                    emptyList()
                ).rows[0]["n"]
            )
            db.executeScript("CREATE TABLE a(x INTEGER); CREATE TABLE audit(value TEXT); CREATE TRIGGER t AFTER INSERT ON a BEGIN INSERT INTO audit VALUES(CASE WHEN NEW.x=1 THEN ';END;' ELSE 'other' END); INSERT INTO audit VALUES('second'); END; INSERT INTO a VALUES(1)")
            assertEquals(2, db.execute("SELECT value FROM audit", emptyList()).rows.size)
            assertEquals(";END;", db.execute("SELECT value FROM audit LIMIT 1", emptyList()).rows[0]["value"])
            db.execute("CREATE TRIGGER deny BEFORE INSERT ON a WHEN NEW.x=2 BEGIN SELECT RAISE(ABORT,'denied'); END", emptyList())
            assertThrows(Exception::class.java) { db.execute("INSERT INTO a VALUES(2)", emptyList()) }
            assertEquals(1L, db.execute("SELECT count(*) AS n FROM a", emptyList()).rows[0]["n"])
            db.close()
        } finally {
            file.parentFile?.deleteRecursively()
        }
    }

    @Test
    fun nonPortableParamValuesAreRefusedNotCoerced() {
        val file = fixture("params.sqlite")
        try {
            val db = KeecoSqliteBinding.open(file)
            db.executeScript("CREATE TABLE p (v);")
            // Booleans are outside the MobileSqliteValue port.
            val boolean = assertThrows(KeecoSqliteBinding.BindingFailure::class.java) {
                db.execute("INSERT INTO p (v) VALUES (?)", listOf(true))
            }
            assertEquals("sqlite_param_invalid", boolean.code)
            // NaN and Infinity are refused, never coerced to NULL/0.
            val nan = assertThrows(KeecoSqliteBinding.BindingFailure::class.java) {
                db.execute("INSERT INTO p (v) VALUES (?)", listOf(Double.NaN))
            }
            assertEquals("sqlite_param_invalid", nan.code)
            val infinite = assertThrows(KeecoSqliteBinding.BindingFailure::class.java) {
                db.execute("INSERT INTO p (v) VALUES (?)", listOf(Double.POSITIVE_INFINITY))
            }
            assertEquals("sqlite_param_invalid", infinite.code)
            // Integers outside the safe range are refused on BIND as well.
            val unsafe = assertThrows(KeecoSqliteBinding.BindingFailure::class.java) {
                db.execute("INSERT INTO p (v) VALUES (?)", listOf(9_007_199_254_740_993L))
            }
            assertEquals("sqlite_param_invalid", unsafe.code)
            // Nothing was written by any refused statement.
            assertEquals(
                0L,
                db.execute("SELECT count(*) AS n FROM p", emptyList()).rows[0]["n"]
            )
            db.close()
        } finally {
            file.parentFile?.deleteRecursively()
        }
    }
}
