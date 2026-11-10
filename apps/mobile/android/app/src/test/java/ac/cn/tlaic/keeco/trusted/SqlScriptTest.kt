package ac.cn.tlaic.keeco.trusted

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/**
 * JVM tests for the SQL script grammar: quoted/comment semicolons, multiline
 * migrations, tail refusal, WITH refusal — the exact surface AndroidX
 * `prepare` (which discards tails) cannot provide.
 */
class SqlScriptTest {

    @Test
    fun splitsOnTopLevelSemicolonsOnly() {
        val statements = SqlScript.split(
            """
            CREATE TABLE a (x TEXT); -- comment; with semicolon
            INSERT INTO a VALUES ('semi; colon');/* block; comment */
            CREATE TABLE "b;c" (y INTEGER)
            """.trimIndent()
        )
        assertEquals(3, statements.size)
        assertTrue(statements[0].sql.startsWith("CREATE TABLE a"))
        assertTrue(statements[1].sql.startsWith("INSERT INTO a VALUES ('semi; colon')"))
        assertTrue(statements[2].sql.startsWith("CREATE TABLE \"b;c\""))
    }

    @Test
    fun multilineMigrationsSurvive() {
        val statements = SqlScript.split(
            """
            CREATE TABLE accounts (
              id TEXT PRIMARY KEY,
              label TEXT NOT NULL
            );
            CREATE INDEX idx_accounts_label ON accounts(label);
            """.trimIndent()
        )
        assertEquals(2, statements.size)
        assertTrue(statements[0].sql.contains("\n"))
    }

    @Test
    fun refusesTailGarbageAndUnknownHeads() {
        assertFailsWith<SqlScript.SqlScriptException> {
            SqlScript.split("CREATE TABLE a (x); SELECT 1")
        }
        assertFailsWith<SqlScript.SqlScriptException> {
            SqlScript.split("WITH t AS (SELECT 1) SELECT * FROM t")
        }
        assertFailsWith<SqlScript.SqlScriptException> {
            SqlScript.split("")
        }
    }

    @Test
    fun refusesUnterminatedQuotingAndComments() {
        assertFailsWith<SqlScript.SqlScriptException> { SqlScript.split("INSERT INTO a VALUES ('open") }
        assertFailsWith<SqlScript.SqlScriptException> { SqlScript.split("/* never closed") }
        assertFailsWith<SqlScript.SqlScriptException> { SqlScript.split("SELECT [open FROM t") }
    }

    @Test
    fun transactionsAndPragmasAreScriptGrammar() {
        val statements = SqlScript.split(
            "BEGIN; INSERT INTO a VALUES (1); ROLLBACK; PRAGMA user_version = 1;"
        )
        assertEquals(4, statements.size)
    }

    @Test
    fun blockCommentsSeparateTokensLikeWhitespace() {
        // A comment is whitespace to SQLite: CREATE/**/TABLE is CREATE TABLE.
        val statements = SqlScript.split(
            "CREATE/**/TABLE c (x TEXT); INSERT/**/INTO c VALUES ('v')"
        )
        assertEquals(2, statements.size)
        assertTrue(statements[0].sql.contains("CREATE") && statements[0].sql.contains("TABLE"))
    }

    @Test
    fun triggerBodiesRemainSingleStatements() {
        val trigger = "CREATE TEMP TRIGGER t AFTER INSERT ON a BEGIN INSERT INTO audit VALUES(CASE WHEN NEW.x=1 THEN ';END;' ELSE 'x' END); UPDATE a SET x=2; END"
        assertEquals(2, SqlScript.split("$trigger; CREATE TABLE b (x TEXT)").size)
        SqlScript.assertSingleStatement(trigger)
        assertEquals(1, SqlScript.split("CREATE/**/TRIGGER t AFTER UPDATE ON a BEGIN SELECT 1; /*end*/ END;").size)
        assertFailsWith<SqlScript.SqlScriptException> { SqlScript.assertSingleStatement("$trigger; DROP TABLE a") }
        assertFailsWith<SqlScript.SqlScriptException> { SqlScript.split("CREATE TRIGGER t AFTER INSERT ON a BEGIN SELECT 1;") }
        assertFailsWith<SqlScript.SqlScriptException> { SqlScript.split("CREATE TRIGGER t AFTER INSERT ON a BEGIN SELECT 'END';") }
        assertFailsWith<SqlScript.SqlScriptException> { SqlScript.split("CREATE TRIGGER t AFTER INSERT ON a BEGIN SELECT 1; 'END';") }
        assertFailsWith<SqlScript.SqlScriptException> { SqlScript.assertSingleStatement("SELECT 1; /* broken") }
    }

    @Test
    fun executeAcceptsExactlyOneStatement() {
        SqlScript.assertSingleStatement("SELECT * FROM a WHERE x = ?")
        SqlScript.assertSingleStatement("SELECT * FROM a; -- trailing comment")
        SqlScript.assertSingleStatement("SELECT ';' AS semi")
        assertFailsWith<SqlScript.SqlScriptException> {
            SqlScript.assertSingleStatement("SELECT 1; SELECT 2")
        }
        assertFailsWith<SqlScript.SqlScriptException> {
            SqlScript.assertSingleStatement("SELECT 1; -- then something else\nSELECT 2")
        }
    }
}
