import Darwin
import Foundation
import SQLite3

/// `((sqlite3_destructor_type)-1)` — tell SQLite to copy bound strings/blobs.
/// Not imported by the Swift overlay; the bitcast is the standard dance.
private let sqliteTransientDestructor = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

/** ±(2^53 − 1): the exact integer range of a JS number (port R22). */
private let exactIntegerLimit: Int64 = 9_007_199_254_740_991

/** Host-side defensive bounds, mirroring the portable driver bridge's caps. */
private let maxResultRows = 10_000
private let maxResultBytes = 16 * 1024 * 1024
private let maxSqlBytes = 2 * 1024 * 1024
private let maxBoundValueBytes = 8 * 1024 * 1024
private let parameterBound = 999

/**
 * Native SQLite edge of the KeeCo mobile host.
 *
 * This is the iOS implementation of the platform side of
 * `apps/mobile/host/sqlite-binding.ts` (the contract the shared TS driver
 * bridge consumes). Semantics are frozen by that contract, not chosen here:
 *
 * - `execute` runs exactly ONE statement. A non-empty tail after the first
 *   statement is refused (`sqlite_multiple_statements`) — callers batch via
 *   `executeScript` or the driver's `BEGIN IMMEDIATE` transaction batches.
 *   An embedded NUL byte is refused for the same reason: it can hide
 *   trailing statements from the tail check.
 * - A statement that exposes result columns returns rows; otherwise it
 *   returns the change count.
 * - Integer reads outside ±(2^53 − 1) are refused
 *   (`sqlite_integer_out_of_range`), never rounded into a lossy double (R22).
 *   REAL values that are not finite are refused on both bind and read —
 *   they cannot cross JSON honestly.
 * - Bind count must match the statement's placeholders exactly
 *   (`sqlite_bind_count_mismatch`).
 * - `executeScript` takes NO parameters; a script containing placeholders is
 *   refused (`sqlite_script_parameters_refused`), never silently bound NULL.
 * - `close` is idempotent and may be retried; after it, a new instance may
 *   open the same file.
 * - Errors never include SQL text, bound values or file paths;
 *   sqlite3_errmsg can quote SQL, so only numeric result codes surface.
 * - Transactions stay owned by the shared TS driver: this edge has no
 *   BEGIN/COMMIT logic of its own.
 *
 * Ownership, honestly scoped: one NATIVE owner per file per PROCESS,
 * enforced by a registry of the file's actual device+inode identity taken
 * AFTER a successful open and checked+inserted atomically under the
 * registry lock — so a second `init` on the same file (by any path,
 * including hardlink or symlink aliases) fails with `sqlite_already_open`.
 * This does NOT prove exclusivity against OTHER processes; `exclusive`
 * below claims no more than what is enforced.
 *
 * Path discipline at open: the path must be absolute and NUL-free, and an
 * existing entry at the path must not be a symlink (refused before open;
 * lexical `standardizingPath` is not filesystem canonicalization and is
 * not used for identity).
 *
 * Thread discipline: the internal lock is held across each ENTIRE operation
 * (and across `close`), so a concurrent close cannot invalidate the handle
 * mid-operation; the production path additionally serializes everything
 * through the trusted serial queue in `KeeTrustedRuntime`, which owns the
 * transaction scope.
 */
public final class KeeSqliteDatabase {
  /** Absolute path of the owner file inside the app's private container. */
  public let path: String

  /**
   * Honest, narrow claim: the path is inside this process's iOS app
   * container AND this process holds the single native registry entry for
   * the file's inode. Cross-process exclusivity is NOT proven and NOT
   * claimed; on macOS host verification there is no app container and this
   * is always false.
   */
  public let exclusive: Bool

  /** Device+inode identity used by the same-process owner registry. */
  public let ownerIdentity: String

  private var db: OpaquePointer?
  private var closed = false
  private let lock = NSLock()

  /// Process-wide registry: device+inode identities currently held open.
  private static let registryLock = NSLock()
  private static var openIdentities: Set<String> = []

  public init(path: String) throws {
    guard path.hasPrefix("/"), !path.utf8.contains(0) else {
      throw KeeCoHostError(code: .sqliteOpenFailed, detail: "path must be absolute and NUL-free")
    }
    // Refuse an existing symlink at the file path before opening.
    var existing = stat()
    if lstat(path, &existing) == 0, (existing.st_mode & S_IFMT) == S_IFLNK {
      throw KeeCoHostError(code: .sqliteOpenFailed, detail: "path is a symlink")
    }
    var handle: OpaquePointer?
    let rc = sqlite3_open_v2(
      path,
      &handle,
      SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX,
      nil
    )
    guard rc == SQLITE_OK, let handle else {
      sqlite3_close_v2(handle)
      throw KeeCoHostError(code: .sqliteOpenFailed, detail: "open returned status \(rc)")
    }
    // Identity comes from the FILESYSTEM after open (the file now exists),
    // not from lexical path canonicalization.
    var info = stat()
    guard stat(path, &info) == 0 else {
      sqlite3_close_v2(handle)
      throw KeeCoHostError(code: .sqliteOpenFailed, detail: "opened file cannot be identified")
    }
    let identity = "\(info.st_dev):\(info.st_ino)"
    guard Self.registerOpen(identity: identity) else {
      sqlite3_close_v2(handle)
      throw KeeCoHostError(
        code: .sqliteAlreadyOpen,
        detail: "this process already holds that file open"
      )
    }
    self.path = path
    ownerIdentity = identity
    db = handle
    #if os(iOS)
    let home = NSHomeDirectory()
    exclusive = path.hasPrefix(home + "/")
    #else
    exclusive = false // macOS host verification: no private app container
    #endif
    sqlite3_busy_timeout(handle, 5_000)
  }

  deinit {
    close()
  }

  /** One parameter value; the TS binding's `MobileSqliteValue`, verbatim. */
  public enum Value: Equatable {
    case text(String)
    case integer(Int64)
    case real(Double)
    case blob(Data)
    case null
  }

  public struct Outcome {
    /** True when the statement exposes result columns (a read). */
    public let read: Bool
    public let rows: [[String: Value]]
    public let changes: Int
  }

  public func execute(_ sql: String, params: [Value] = []) throws -> Outcome {
    try validate(sql: sql)
    if params.count > parameterBound {
      throw KeeCoHostError(
        code: .sqliteBindCountMismatch,
        detail: "parameter count exceeds the host bound \(parameterBound)"
      )
    }

    // The lock is held for the WHOLE operation (prepare→bind→step→finalize):
    // close() cannot pull the handle out from under a running statement.
    lock.lock()
    defer { lock.unlock() }
    try ensureUsableLocked()

    var stmt: OpaquePointer?
    var tailIsStatement = false
    let prepareRc = sql.utf8CString.withUnsafeBufferPointer { raw -> Int32 in
      var localTail: UnsafePointer<CChar>?
      let rc = sqlite3_prepare_v2(db, raw.baseAddress, Int32(raw.count), &stmt, &localTail)
      if let localTail {
        tailIsStatement = !Self.isEffectivelyEmpty(String(cString: localTail))
      }
      return rc
    }
    guard prepareRc == SQLITE_OK else {
      throw KeeCoHostError(code: .sqlitePrepareFailed, detail: "prepare returned status \(prepareRc)")
    }
    guard let stmt else {
      // OK with no statement means only whitespace/comments were supplied.
      throw KeeCoHostError(code: .sqliteEmptyStatement)
    }
    defer { sqlite3_finalize(stmt) }
    if tailIsStatement {
      throw KeeCoHostError(
        code: .sqliteMultipleStatements,
        detail: "execute takes exactly one statement; use executeScript"
      )
    }

    let placeholders = sqlite3_bind_parameter_count(stmt)
    if Int(placeholders) != params.count {
      throw KeeCoHostError(
        code: .sqliteBindCountMismatch,
        detail: "statement expects \(placeholders) parameters, received \(params.count)"
      )
    }
    for (offset, value) in params.enumerated() {
      try bind(value, to: stmt, at: Int32(offset + 1))
    }

    let columnCount = sqlite3_column_count(stmt)
    let isRead = columnCount > 0
    var rows: [[String: Value]] = []
    var resultBytes = 0
    while true {
      let rc = sqlite3_step(stmt)
      if rc == SQLITE_DONE { break }
      guard rc == SQLITE_ROW else {
        throw KeeCoHostError(code: .sqliteStepFailed, detail: "step returned status \(rc)")
      }
      guard rows.count < maxResultRows else {
        throw KeeCoHostError(code: .sqliteResultTooLarge, detail: "row bound \(maxResultRows) exceeded")
      }
      var row: [String: Value] = [:]
      row.reserveCapacity(Int(columnCount))
      for index in 0..<columnCount {
        let name = String(cString: sqlite3_column_name(stmt, index))
        // The budget is checked BEFORE any per-column allocation.
        let value = try readColumn(stmt, index, remainingBudget: maxResultBytes - resultBytes)
        resultBytes += Self.encodedByteLength(of: value)
        row[name] = value
      }
      rows.append(row)
    }
    return Outcome(read: isRead, rows: rows, changes: isRead ? 0 : Int(sqlite3_changes(db)))
  }

  public func executeScript(_ sql: String) throws {
    try validate(sql: sql)

    lock.lock()
    defer { lock.unlock() }
    try ensureUsableLocked()

    var offset = 0
    var statements = 0
    // The whole loop lives inside one buffer scope: the tail pointer SQLite
    // hands back is only meaningful against this exact base address.
    try sql.utf8CString.withUnsafeBufferPointer { raw in
      let base = raw.baseAddress!
      while offset < raw.count - 1 {
        var stmt: OpaquePointer?
        var tail: UnsafePointer<CChar>?
        let rc = sqlite3_prepare_v2(db, base + offset, Int32(raw.count - offset), &stmt, &tail)
        guard rc == SQLITE_OK else {
          throw KeeCoHostError(
            code: .sqlitePrepareFailed,
            detail: "prepare returned status \(rc) at statement \(statements + 1)"
          )
        }
        guard let stmt else { return } // only whitespace/comments remain
        defer { sqlite3_finalize(stmt) }
        // Scripts take no parameters: refuse placeholders outright instead
        // of letting them silently bind NULL.
        if sqlite3_bind_parameter_count(stmt) != 0 {
          throw KeeCoHostError(
            code: .sqliteScriptParametersRefused,
            detail: "statement \(statements + 1) contains placeholders; executeScript takes no parameters"
          )
        }
        var stepRc = sqlite3_step(stmt)
        while stepRc == SQLITE_ROW { stepRc = sqlite3_step(stmt) } // scripts discard rows
        guard stepRc == SQLITE_DONE else {
          throw KeeCoHostError(
            code: .sqliteStepFailed,
            detail: "step returned status \(stepRc) at statement \(statements + 1)"
          )
        }
        statements += 1
        guard let tail else { return }
        let next = tail - base
        guard next > offset, next < raw.count else {
          throw KeeCoHostError(code: .sqlitePrepareFailed, detail: "script tail did not advance")
        }
        offset = next
      }
    }
  }

  /** Idempotent by contract; safe to retry after a failed drain. */
  public func close() {
    lock.lock()
    defer { lock.unlock() }
    guard !closed else { return }
    closed = true
    // close_v2 does NOT finalize statements; it returns immediately and, if
    // statements were somehow still live, the handle would close lazily.
    // Here every statement is finalized in its own scope (defer above), so
    // the handle is released now. The return code is deliberately not
    // surfaced: the handle is never reused after this point.
    sqlite3_close_v2(db)
    db = nil
    Self.unregisterOpen(identity: ownerIdentity)
  }

  /**
   * Throwing close for the trusted-ABI SQLite binding (phase 4A): a FAILED
   * release surfaces instead of being swallowed, and the handle is NOT
   * marked closed — `isClosed` stays honest (still open, still retryable),
   * and an explicit later close may retry the release. `close()` above
   * remains the idempotent silent form the phase-3 runtime teardown uses.
   */
  public func closeReportingFailure() throws {
    lock.lock()
    defer { lock.unlock() }
    guard !closed else { return }
    guard let handle = db else { return }
    let rc = sqlite3_close_v2(handle)
    guard rc == SQLITE_OK else {
      throw KeeCoHostError(code: .sqliteCloseFailed, detail: "close returned status \(rc)")
    }
    closed = true
    db = nil
    Self.unregisterOpen(identity: ownerIdentity)
  }

  public var isClosed: Bool {
    lock.lock()
    defer { lock.unlock() }
    return closed
  }

  // MARK: - Internals

  private func ensureUsableLocked() throws {
    if closed || db == nil {
      throw KeeCoHostError(code: .sqliteClosed)
    }
  }

  private func validate(sql: String) throws {
    guard !sql.isEmpty else {
      throw KeeCoHostError(code: .sqliteEmptyStatement)
    }
    guard !sql.utf8.contains(0) else {
      // An embedded NUL can hide statements from the tail check.
      throw KeeCoHostError(
        code: .sqliteMultipleStatements,
        detail: "SQL contains an embedded NUL byte"
      )
    }
    guard sql.utf8.count <= maxSqlBytes else {
      throw KeeCoHostError(code: .hostPayloadTooLarge, detail: "sql exceeds \(maxSqlBytes) bytes")
    }
  }

  private func bind(_ value: Value, to stmt: OpaquePointer, at index: Int32) throws {
    let rc: Int32
    switch value {
    case .null:
      rc = sqlite3_bind_null(stmt, index)
    case .text(let text):
      guard text.utf8.count <= maxBoundValueBytes else {
        throw KeeCoHostError(code: .hostPayloadTooLarge, detail: "text parameter exceeds \(maxBoundValueBytes) bytes")
      }
      rc = sqlite3_bind_text(stmt, index, text, Int32(text.utf8.count), sqliteTransientDestructor)
    case .integer(let integer):
      rc = sqlite3_bind_int64(stmt, index, integer)
    case .real(let real):
      guard real.isFinite else {
        // NaN/Inf cannot cross JSON or the double boundary honestly.
        throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "real parameter is not finite")
      }
      rc = sqlite3_bind_double(stmt, index, real)
    case .blob(let data):
      guard data.count <= maxBoundValueBytes else {
        throw KeeCoHostError(code: .hostPayloadTooLarge, detail: "blob parameter exceeds \(maxBoundValueBytes) bytes")
      }
      if data.isEmpty {
        // A zero-length BLOB is a value (x''), not NULL.
        rc = sqlite3_bind_zeroblob(stmt, index, 0)
      } else {
        rc = data.withUnsafeBytes { raw in
          sqlite3_bind_blob(stmt, index, raw.baseAddress, Int32(data.count), sqliteTransientDestructor)
        }
      }
    }
    guard rc == SQLITE_OK else {
      throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "bind returned status \(rc)")
    }
  }

  private func readColumn(_ stmt: OpaquePointer, _ index: Int32, remainingBudget: Int) throws -> Value {
    switch sqlite3_column_type(stmt, index) {
    case SQLITE_NULL:
      return .null
    case SQLITE_INTEGER:
      let raw = sqlite3_column_int64(stmt, index)
      guard raw <= exactIntegerLimit, raw >= -exactIntegerLimit else {
        throw KeeCoHostError(code: .sqliteIntegerOutOfRange, detail: "column \(index) exceeds ±(2^53 − 1)")
      }
      return .integer(raw)
    case SQLITE_FLOAT:
      let real = sqlite3_column_double(stmt, index)
      guard real.isFinite else {
        throw KeeCoHostError(code: .sqliteStepFailed, detail: "column \(index) is not a finite number")
      }
      return .real(real)
    case SQLITE_TEXT:
      // Size first, budget check second, allocation last.
      let byteCount = Int(sqlite3_column_bytes(stmt, index))
      guard byteCount <= remainingBudget else {
        throw KeeCoHostError(code: .sqliteResultTooLarge, detail: "result byte bound exceeded at column \(index)")
      }
      let bytes = UnsafeBufferPointer(
        start: sqlite3_column_text(stmt, index),
        count: byteCount
      )
      guard let text = String(bytes: bytes, encoding: .utf8) else {
        throw KeeCoHostError(code: .sqliteStepFailed, detail: "column \(index) is not valid UTF-8")
      }
      return .text(text)
    case SQLITE_BLOB:
      // Size first, budget check second, allocation last.
      let byteCount = Int(sqlite3_column_bytes(stmt, index))
      guard byteCount <= remainingBudget else {
        throw KeeCoHostError(code: .sqliteResultTooLarge, detail: "result byte bound exceeded at column \(index)")
      }
      guard byteCount > 0 else { return .blob(Data()) }
      guard let pointer = sqlite3_column_blob(stmt, index) else {
        throw KeeCoHostError(code: .sqliteStepFailed, detail: "column \(index) blob is missing")
      }
      return .blob(Data(bytes: pointer, count: byteCount))
    default:
      throw KeeCoHostError(code: .sqliteStepFailed, detail: "column \(index) has an unsupported storage class")
    }
  }

  private static func encodedByteLength(of value: Value) -> Int {
    switch value {
    case .text(let text): return text.utf8.count
    case .blob(let data): return data.count
    case .integer: return 8
    case .real: return 8
    case .null: return 0
    }
  }

  /**
   * Whitespace and statement separators after the first statement are not a
   * second statement; anything else (including a trailing comment) is
   * refused rather than silently dropped — fail closed.
   */
  private static func isEffectivelyEmpty(_ tail: String) -> Bool {
    tail.allSatisfy { $0.isWhitespace || $0 == ";" }
  }

  /// Atomic check+insert under the registry lock, so two concurrent inits
  /// of the same inode cannot both succeed.
  private static func registerOpen(identity: String) -> Bool {
    registryLock.lock()
    defer { registryLock.unlock() }
    guard !openIdentities.contains(identity) else { return false }
    openIdentities.insert(identity)
    return true
  }

  private static func unregisterOpen(identity: String) {
    registryLock.lock()
    defer { registryLock.unlock() }
    openIdentities.remove(identity)
  }
}

/// sqlite3_bind_text with Swift's String: the UTF-8 count is the byte length.
private func sqlite3_bind_text(
  _ stmt: OpaquePointer?, _ index: Int32, _ text: String, _ byteCount: Int32,
  _ destructor: sqlite3_destructor_type?
) -> Int32 {
  text.utf8CString.withUnsafeBufferPointer { raw in
    sqlite3_bind_text(stmt, index, raw.baseAddress, byteCount, destructor)
  }
}
