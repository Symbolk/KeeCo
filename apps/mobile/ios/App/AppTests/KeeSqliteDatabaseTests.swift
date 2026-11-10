import Darwin
import XCTest
@testable import App

/**
 * Module-wide test helper (the test target is one module): a fresh, uniquely
 * OWNED private directory per test via mkdtemp(3) — atomic creation, 0700,
 * guaranteed-unique name. A preexisting root is never reused or deleted, an
 * ownership collision is a hard failure, and no UUIDs are minted anywhere.
 *
 * The Swift String is constructed INSIDE the buffer-pointer closure: the raw
 * mkdtemp pointer must never outlive that scope. The path is then validated
 * — a direct child of the temporary root carrying the fresh template prefix
 * — before anything uses it.
 */
private enum KeeTestDirectoryError: Error {
  case mkdtempFailed
  case mkdtempInvalid
}

func keeTestDirectory(_ label: String) throws -> URL {
  let temporaryRoot = FileManager.default.temporaryDirectory.standardizedFileURL
  let prefix = "keeco-ios-tests-\(label)-"
  let template = "\(temporaryRoot.path)/\(prefix)XXXXXX"
  var buffer = [UInt8](template.utf8) + [0]
  let created: String? = buffer.withUnsafeMutableBufferPointer { raw in
    guard mkdtemp(raw.baseAddress) != nil else { return nil }
    return String(cString: raw.baseAddress!)
  }
  guard let created else { throw KeeTestDirectoryError.mkdtempFailed }
  let url = URL(fileURLWithPath: created, isDirectory: true)
  guard url.deletingLastPathComponent() == temporaryRoot,
    url.lastPathComponent.hasPrefix(prefix),
    url.lastPathComponent.count > prefix.count
  else {
    // Unverified path: never used, never deleted here.
    throw KeeTestDirectoryError.mkdtempInvalid
  }
  return url
}

func hostErrorCode(_ error: Error) -> KeeCoHostErrorCode? {
  (error as? KeeCoHostError)?.code
}

final class KeeSqliteDatabaseTests: XCTestCase {
  private var database: KeeSqliteDatabase!
  private var directory: URL!

  override func setUpWithError() throws {
    directory = try keeTestDirectory("sqlite")
    database = try KeeSqliteDatabase(path: directory.appendingPathComponent("test.sqlite").path)
  }

  override func tearDown() {
    database = nil
    if let directory {
      try? FileManager.default.removeItem(at: directory)
    }
    super.tearDown()
  }

  func testBindCountMismatchIsExplicit() throws {
    try database.executeScript("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT);")
    XCTAssertThrowsError(
      try database.execute("INSERT INTO t (id, name) VALUES (?, ?)", params: [.integer(1)])
    ) { error in
      XCTAssertEqual(hostErrorCode(error), .sqliteBindCountMismatch)
      // Explicit bounds error, but never SQL or values.
      let detail = (error as? KeeCoHostError)?.detail ?? ""
      XCTAssertTrue(detail.contains("expects 2"))
      XCTAssertFalse(detail.contains("INSERT"))
    }
  }

  func testSingleStatementWithRoundTripAcrossAllValueKinds() throws {
    try database.executeScript("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, score REAL, data BLOB, note TEXT);")
    try database.execute(
      "INSERT INTO t (id, name, score, data, note) VALUES (?, ?, ?, ?, ?)",
      params: [.integer(7), .text("keeco"), .real(1.25), .blob(Data([9, 8, 7])), .null]
    )
    let read = try database.execute("SELECT id, name, score, data, note FROM t WHERE id = ?", params: [.integer(7)])
    XCTAssertTrue(read.read)
    XCTAssertEqual(read.rows.count, 1)
    let row = read.rows[0]
    XCTAssertEqual(row["id"], .integer(7))
    XCTAssertEqual(row["name"], .text("keeco"))
    XCTAssertEqual(row["score"], .real(1.25))
    XCTAssertEqual(row["data"], .blob(Data([9, 8, 7])))
    XCTAssertEqual(row["note"], .null)

    let write = try database.execute("UPDATE t SET name = ? WHERE id = ?", params: [.text("renamed"), .integer(7)])
    XCTAssertFalse(write.read)
    XCTAssertEqual(write.changes, 1)
  }

  func testExecuteRefusesMultipleStatements() throws {
    XCTAssertThrowsError(
      try database.execute("CREATE TABLE a (x); CREATE TABLE b (x);")
    ) { error in
      XCTAssertEqual(hostErrorCode(error), .sqliteMultipleStatements)
    }
    // Trailing separators are not a second statement.
    XCTAssertNoThrow(try database.execute("CREATE TABLE a (x);"))
  }

  func testIntegerExactnessBoundary() throws {
    try database.executeScript("CREATE TABLE t (v INTEGER);")
    let exact: Int64 = 9_007_199_254_740_991 // 2^53 − 1: still exact
    try database.execute("INSERT INTO t (v) VALUES (?)", params: [.integer(exact)])
    let within = try database.execute("SELECT v FROM t")
    XCTAssertEqual(within.rows[0]["v"], .integer(exact))

    try database.execute("INSERT INTO t (v) VALUES (?)", params: [.integer(exact + 1)])
    XCTAssertThrowsError(try database.execute("SELECT v FROM t")) { error in
      // R22: refused, never rounded to a lossy double.
      XCTAssertEqual(hostErrorCode(error), .sqliteIntegerOutOfRange)
    }
  }

  func testNegativeIntegerExactnessBoundary() throws {
    try database.executeScript("CREATE TABLE t (v INTEGER);")
    try database.execute("INSERT INTO t (v) VALUES (?)", params: [.integer(-9_007_199_254_740_991)])
    let read = try database.execute("SELECT v FROM t")
    XCTAssertEqual(read.rows[0]["v"], .integer(-9_007_199_254_740_991))
  }

  func testScriptRunsManyStatementsWhileExecuteKeepsOne() throws {
    try database.executeScript(
      """
      CREATE TABLE s (n INTEGER);
      INSERT INTO s (n) VALUES (1);
      INSERT INTO s (n) VALUES (2);
      BEGIN IMMEDIATE;
      UPDATE s SET n = n + 10;
      COMMIT;
      """
    )
    let read = try database.execute("SELECT SUM(n) AS total FROM s")
    XCTAssertEqual(read.rows[0]["total"], .integer(23))
  }

  func testCloseIsIdempotentAndUseAfterCloseFailsClosed() throws {
    try database.executeScript("CREATE TABLE t (x);")
    database.close()
    database.close() // idempotent by contract
    XCTAssertTrue(database.isClosed)
    XCTAssertThrowsError(try database.execute("SELECT 1")) { error in
      XCTAssertEqual(hostErrorCode(error), .sqliteClosed)
    }
    XCTAssertThrowsError(try database.executeScript("SELECT 1;")) { error in
      XCTAssertEqual(hostErrorCode(error), .sqliteClosed)
    }
  }

  func testPrepareFailureCarriesNoSQLText() throws {
    XCTAssertThrowsError(try database.execute("SELLECT nothing FROM nowhere")) { error in
      XCTAssertEqual(hostErrorCode(error), .sqlitePrepareFailed)
      // sqlite3_errmsg would quote the SQL; the error must not.
      let text = "\((error as? KeeCoHostError)?.detail ?? "") \((error as? KeeCoHostError)?.code.rawValue ?? "")"
      XCTAssertFalse(text.contains("SELLECT"))
      XCTAssertFalse(text.contains("nowhere"))
    }
  }

  func testEmptyStatementIsRefused() {
    XCTAssertThrowsError(try database.execute("   ")) { error in
      XCTAssertEqual(hostErrorCode(error), .sqliteEmptyStatement)
    }
  }

  func testTransactionBatchRollsBackOnFailureThroughTheBinding() throws {
    try database.executeScript("CREATE TABLE t (x INTEGER UNIQUE);")
    try database.execute("INSERT INTO t (x) VALUES (?)", params: [.integer(1)])
    XCTAssertThrowsError(
      try database.executeScript("BEGIN IMMEDIATE; INSERT INTO t (x) VALUES (2); INSERT INTO t (x) VALUES (1); COMMIT;")
    )
    try database.executeScript("ROLLBACK;")
    let read = try database.execute("SELECT COUNT(*) AS n FROM t")
    XCTAssertEqual(read.rows[0]["n"], .integer(1))
  }

  // MARK: Phase-2 review findings

  func testEmbeddedNULIsRefused() {
    // A NUL byte could hide trailing statements from the tail check.
    XCTAssertThrowsError(
      try database.execute("CREATE TABLE a (x);\0CREATE TABLE b (x);")
    ) { error in
      XCTAssertEqual(hostErrorCode(error), .sqliteMultipleStatements)
    }
    XCTAssertThrowsError(
      try database.executeScript("CREATE TABLE a (x);\0DROP TABLE a;")
    ) { error in
      XCTAssertEqual(hostErrorCode(error), .sqliteMultipleStatements)
    }
  }

  func testScriptPlaceholdersAreRefusedNotBoundNull() throws {
    try database.executeScript("CREATE TABLE t (x INTEGER);")
    XCTAssertThrowsError(
      try database.executeScript("INSERT INTO t (x) VALUES (?);")
    ) { error in
      XCTAssertEqual(hostErrorCode(error), .sqliteScriptParametersRefused)
    }
    // Nothing was inserted (least of all a NULL).
    let read = try database.execute("SELECT COUNT(*) AS n FROM t")
    XCTAssertEqual(read.rows[0]["n"], .integer(0))
  }

  func testZeroLengthBlobIsAValueNotNULL() throws {
    try database.executeScript("CREATE TABLE t (data BLOB);")
    try database.execute("INSERT INTO t (data) VALUES (?)", params: [.blob(Data())])
    let read = try database.execute("SELECT data, typeof(data) AS kind, length(data) AS bytes FROM t")
    XCTAssertEqual(read.rows[0]["data"], .blob(Data()))
    XCTAssertEqual(read.rows[0]["kind"], .text("blob"))
    XCTAssertEqual(read.rows[0]["bytes"], .integer(0))

    try database.execute("INSERT INTO t (data) VALUES (?)", params: [.null])
    let kinds = try database.execute("SELECT typeof(data) AS kind FROM t ORDER BY rowid")
    XCTAssertEqual(kinds.rows[0]["kind"], .text("blob"))
    XCTAssertEqual(kinds.rows[1]["kind"], .text("null"))
  }

  func testNonFiniteRealParameterIsRefused() throws {
    try database.executeScript("CREATE TABLE t (v REAL);")
    XCTAssertThrowsError(
      try database.execute("INSERT INTO t (v) VALUES (?)", params: [.real(.infinity)])
    ) { error in
      XCTAssertEqual(hostErrorCode(error), .sqliteBindValueInvalid)
    }
    XCTAssertThrowsError(
      try database.execute("INSERT INTO t (v) VALUES (?)", params: [.real(.nan)])
    ) { error in
      XCTAssertEqual(hostErrorCode(error), .sqliteBindValueInvalid)
    }
  }

  func testSecondNativeOwnerOfTheSameFileIsRefused() throws {
    let path = directory.appendingPathComponent("owner.sqlite").path
    let first = try KeeSqliteDatabase(path: path)
    defer { first.close() }
    XCTAssertThrowsError(try KeeSqliteDatabase(path: path)) { error in
      XCTAssertEqual(hostErrorCode(error), .sqliteAlreadyOpen)
    }
    // The registry is per open instance: after a close, a reopen works.
    first.close()
    XCTAssertNoThrow(try {
      let second = try KeeSqliteDatabase(path: path)
      second.close()
    }())
  }

  func testCloseThenReopenKeepsData() throws {
    try database.executeScript("CREATE TABLE t (x INTEGER);")
    try database.execute("INSERT INTO t (x) VALUES (?)", params: [.integer(41)])
    let path = database.path
    database.close()
    let reopened = try KeeSqliteDatabase(path: path)
    defer { reopened.close() }
    let read = try reopened.execute("SELECT x FROM t")
    XCTAssertEqual(read.rows[0]["x"], .integer(41))
  }
}
