import Darwin
import Foundation

/**
 * iOS-owned host-native verification (phase 2).
 *
 * A standalone runner with behavior assertions, because the authoring
 * machine's Swift 6.2.3 + macOS SDK has no XCTest runtime: it is compiled
 * directly together with the PRODUCTION native sources (no test forks, no
 * shims) and exercises the real SQLite/Keychain/private-files edges and the
 * trusted engine on macOS.
 *
 * Honest scope: this is macOS host verification of native behavior —
 * NEVER iOS device acceptance, never a UI/bridge claim. Every fixture is a
 * freshly-owned mkdtemp child UNDER the supervisor-provided
 * KEECO_HOSTCHECK_ROOT (harness-only env; fail-closed when absent or
 * invalid) / database / uniquely-scoped keychain service; nothing existing
 * is touched, and the real-SecItem section reports SKIP (not PASS) when
 * the environment lacks entitlements. Progress and failures are
 * explicitly flushed so even a crash preserves completed-section evidence.
 */

// MARK: - Assertion mini-framework

private var checkCount = 0
private var failureCount = 0
private var skipCount = 0

/// Explicitly flushed progress: stdout is block-buffered when redirected,
/// so without this a crash would lose the completed-section evidence.
private func progress(_ label: String) {
  print(label)
  fflush(stdout)
}

private func expect(
  _ condition: Bool, _ label: String,
  file: StaticString = #fileID, line: UInt = #line
) {
  checkCount += 1
  if !condition {
    failureCount += 1
    print("FAIL \(file):\(line) — \(label)")
    fflush(stdout)
  }
}

private func expectEqual<T: Equatable>(
  _ actual: T, _ expected: T, _ label: String,
  file: StaticString = #fileID, line: UInt = #line
) {
  checkCount += 1
  if actual != expected {
    failureCount += 1
    print("FAIL \(file):\(line) — \(label): expected \(expected), got \(actual)")
    fflush(stdout)
  }
}

private func expectThrows(
  _ expected: KeeCoHostErrorCode, _ label: String,
  file: StaticString = #fileID, line: UInt = #line,
  _ body: () throws -> Void
) {
  checkCount += 1
  do {
    try body()
    failureCount += 1
    print("FAIL \(file):\(line) — \(label): expected \(expected.rawValue), threw nothing")
    fflush(stdout)
  } catch let error as KeeCoHostError {
    if error.code != expected {
      failureCount += 1
      print("FAIL \(file):\(line) — \(label): expected \(expected.rawValue), got \(error.code.rawValue)")
      fflush(stdout)
    }
  } catch {
    failureCount += 1
    print("FAIL \(file):\(line) — \(label): non-host error \(error)")
    fflush(stdout)
  }
}

private func skipped(_ label: String) {
  skipCount += 1
  print("SKIP \(label)")
  fflush(stdout)
}

private enum HostCheckError: Error {
  case fixtureRootMissing
  case fixtureRootInvalid
  case tempDirectoryFailed
  case tempDirectoryInvalid
}

/**
 * The standalone runner's fixture root comes from the KEECO_HOSTCHECK_ROOT
 * environment variable — TEST HARNESS ONLY, never product configuration
 * (production code never reads this variable). Rationale: on this machine
 * FileManager's temporaryDirectory IGNORES an exported TMPDIR, so fixtures
 * previously landed in the real per-user OS temp; the supervisor now owns
 * an explicit outer root and its cleanup.
 *
 * Fail closed: absent or invalid root → no fixtures at all. Valid means
 * absolute, NUL-free, existing, a real directory (lstat, so a symlinked
 * root is refused), owned by the current UID.
 */
private func hostCheckRoot() throws -> URL {
  guard let raw = ProcessInfo.processInfo.environment["KEECO_HOSTCHECK_ROOT"], !raw.isEmpty else {
    throw HostCheckError.fixtureRootMissing
  }
  guard raw.hasPrefix("/"), !raw.utf8.contains(0) else {
    throw HostCheckError.fixtureRootInvalid
  }
  var info = stat()
  guard lstat(raw, &info) == 0,
    (info.st_mode & S_IFMT) == S_IFDIR, // not a symlink, not anything else
    info.st_uid == getuid()
  else {
    throw HostCheckError.fixtureRootInvalid
  }
  return URL(fileURLWithPath: raw, isDirectory: true).standardizedFileURL
}

/// A fresh, uniquely-owned temporary directory via mkdtemp(3) UNDER the
/// validated KEECO_HOSTCHECK_ROOT: atomic creation, 0700, guaranteed-unique
/// name (the caller never reuses or pre-deletes a path). No UUIDs, no
/// pid-derived guesses.
///
/// The Swift String is constructed INSIDE the buffer-pointer closure: the
/// raw mkdtemp result pointer must never outlive that scope (its lifetime
/// is not guaranteed once the closure returns). The resulting path is then
/// validated — a direct child of the fixture root whose basename carries
/// the fresh template prefix — before it is used for anything. An
/// UNVERIFIED path is never used and never deleted: the supervisor owns
/// the outer root's cleanup.
private func ownedDirectory(_ label: String) throws -> URL {
  let fixtureRoot = try hostCheckRoot()
  let prefix = "keeco-hostchecks-\(label)-"
  let template = "\(fixtureRoot.path)/\(prefix)XXXXXX"
  var buffer = [UInt8](template.utf8) + [0]
  let created: String? = buffer.withUnsafeMutableBufferPointer { raw in
    guard mkdtemp(raw.baseAddress) != nil else { return nil }
    return String(cString: raw.baseAddress!)
  }
  guard let created else { throw HostCheckError.tempDirectoryFailed }
  let url = URL(fileURLWithPath: created, isDirectory: true)
  guard url.deletingLastPathComponent() == fixtureRoot,
    url.lastPathComponent.hasPrefix(prefix),
    url.lastPathComponent.count > prefix.count
  else {
    // Unverified path: never used, never deleted here.
    throw HostCheckError.tempDirectoryInvalid
  }
  return url
}

private func errorCode(_ error: Error) -> KeeCoHostErrorCode? {
  (error as? KeeCoHostError)?.code
}

// MARK: - Fixtures

/// In-memory Keychain backend (the fake; no entitlements needed).
final class HostCheckKeychain: KeeKeychainBackend {
  var storage: [String: Data] = [:]
  var forcedCopyStatus: OSStatus?
  var forcedAddStatus: OSStatus?
  var forcedUpdateStatus: OSStatus?
  var forcedDeleteStatus: OSStatus?
  var lastUpdateCall: (query: [String: Any], attributes: [String: Any])?

  func itemCopy(_ query: [String: Any]) -> (status: OSStatus, data: Data?) {
    if let forcedCopyStatus { return (forcedCopyStatus, nil) }
    guard let key = query[kSecAttrAccount as String] as? String,
      let data = storage[key]
    else { return (errSecItemNotFound, nil) }
    return (errSecSuccess, data)
  }

  func itemAdd(_ attributes: [String: Any]) -> OSStatus {
    if let forcedAddStatus { return forcedAddStatus }
    guard let key = attributes[kSecAttrAccount as String] as? String,
      let data = attributes[kSecValueData as String] as? Data
    else { return -50 }
    if storage[key] != nil { return errSecDuplicateItem }
    storage[key] = data
    return errSecSuccess
  }

  func itemUpdate(_ query: [String: Any], attributes: [String: Any]) -> OSStatus {
    lastUpdateCall = (query, attributes)
    if let forcedUpdateStatus { return forcedUpdateStatus }
    guard let key = query[kSecAttrAccount as String] as? String,
      let data = attributes[kSecValueData as String] as? Data
    else { return -50 }
    guard storage[key] != nil else { return errSecItemNotFound }
    storage[key] = data
    return errSecSuccess
  }

  func itemDelete(_ query: [String: Any]) -> OSStatus {
    if let forcedDeleteStatus { return forcedDeleteStatus }
    guard let key = query[kSecAttrAccount as String] as? String else { return -50 }
    storage.removeValue(forKey: key)
    return errSecSuccess
  }
}

/// The trusted-bundle fixture: bundle code standing in for the future
/// shared portable core. The native side is never stubbed.
let fixtureBundle = """
  globalThis.__KEECO_TRUSTED_ABI__ = 1;
  globalThis.keeco = {
    entries: {
      echo: function (input) { return input; },
      sql: function (input) {
        var params = (input.params || []).map(function (p) {
          return Array.isArray(p) ? new Uint8Array(p) : p;
        });
        return withListableBlobs(keecoNative.sqlite.execute(input.sql, params));
      },
      script: function (input) { return keecoNative.sqlite.executeScript(input.sql); },
      secure: function (input) { return keecoNative.secure[input.op](input.key, input.value); },
      file: function (input) { return keecoNative.files[input.op](input.name, input.contents); },
      "native-ready": function () { return globalThis.__KEECO_NATIVE_READY__ === true; },
      subview: function () {
        var view = new Uint8Array([1, 2, 3]).subarray(1);
        return withListableBlobs(keecoNative.sqlite.execute("SELECT ? AS data", [view]));
      },
      "empty-blob": function () {
        var empty = new Uint8Array(0);
        return withListableBlobs(
          keecoNative.sqlite.execute("SELECT ? AS data, typeof(?) AS kind, length(?) AS n", [empty, empty, empty])
        );
      },
      "blob-out": function () {
        // Inspects the native binding's OWN result cells directly — no
        // transport conversion — so copy-out semantics are pinned: blob
        // cells are REAL Uint8Array objects, empty included, never null.
        var out = keecoNative.sqlite.execute(
          "SELECT ? AS e, ? AS f", [new Uint8Array(0), new Uint8Array([7, 8])]
        );
        if (!out.ok) { return out; }
        var e = out.rows[0].e, f = out.rows[0].f;
        return {
          ok: true,
          emptyIsView: e instanceof Uint8Array,
          emptyLength: e ? e.length : -1,
          fullIsView: f instanceof Uint8Array,
          fullBytes: f ? Array.from(f) : []
        };
      },
      thenable: function () { return { then: function () {} }; },
      "not-a-function": 42,
      get broken() { throw new Error("boom"); },
      "plain-object": function () {
        return { ok: true, list: [1, 2], nested: { x: "y" } };
      },
      "primitive-then": function () { return { name: "value", then: 42 }; },
      "throwing-then": function () {
        return { get then() { throw new Error("boom"); } };
      }
    }
  };
  function withListableBlobs(outcome) {
    if (outcome && outcome.ok) {
      outcome.rows = outcome.rows.map(function (row) {
        var copy = {};
        for (var key in row) {
          var value = row[key];
          copy[key] = value && value.constructor === Uint8Array ? Array.from(value) : value;
        }
        return copy;
      });
    }
    return outcome;
  }
  """

// MARK: - SQLite

private func runSQLiteChecks() throws {
  let directory = try ownedDirectory("sqlite")
  defer { try? FileManager.default.removeItem(at: directory) }
  let database = try KeeSqliteDatabase(path: directory.appendingPathComponent("check.sqlite").path)

  try database.executeScript("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, score REAL, data BLOB, note TEXT);")
  let insert = try database.execute(
    "INSERT INTO t (id, name, score, data, note) VALUES (?, ?, ?, ?, ?)",
    params: [.integer(7), .text("keeco"), .real(1.25), .blob(Data([9, 8, 7])), .null]
  )
  expect(!insert.read && insert.changes == 1, "insert reports one change")
  let read = try database.execute("SELECT id, name, score, data, note FROM t WHERE id = ?", params: [.integer(7)])
  expect(read.read && read.rows.count == 1, "select reads one row")
  expectEqual(read.rows[0]["name"] ?? nil, .text("keeco"), "text round-trips")
  expectEqual(read.rows[0]["data"] ?? nil, .blob(Data([9, 8, 7])), "blob round-trips")
  expectEqual(read.rows[0]["note"] ?? nil, .null, "null round-trips")

  // Single statement + bind counts + NUL + script placeholders.
  expectThrows(.sqliteMultipleStatements, "two statements refused") {
    _ = try database.execute("CREATE TABLE a (x); CREATE TABLE b (x);")
  }
  expectThrows(.sqliteMultipleStatements, "embedded NUL refused") {
    _ = try database.execute("CREATE TABLE a (x);\0CREATE TABLE b (x);")
  }
  expectThrows(.sqliteBindCountMismatch, "bind count mismatch explicit") {
    _ = try database.execute("INSERT INTO t (id, name) VALUES (?, ?)", params: [.integer(1)])
  }
  expectThrows(.sqliteScriptParametersRefused, "script placeholders refused") {
    try database.executeScript("INSERT INTO t (id) VALUES (?);")
  }

  // Zero-length BLOB is a value, not NULL.
  try database.executeScript("CREATE TABLE b (data BLOB);")
  _ = try database.execute("INSERT INTO b (data) VALUES (?)", params: [.blob(Data())])
  let kinds = try database.execute("SELECT typeof(data) AS kind, length(data) AS n FROM b")
  expectEqual(kinds.rows[0]["kind"] ?? nil, .text("blob"), "empty blob stays a blob")
  expectEqual(kinds.rows[0]["n"] ?? nil, .integer(0), "empty blob has zero bytes")

  // Integer exactness (R22) both signs + refusal beyond the exact range,
  // and finite-number discipline.
  try database.executeScript("CREATE TABLE n (v INTEGER);")
  let exact = Int64(9_007_199_254_740_991)
  _ = try database.execute("INSERT INTO n (v) VALUES (?)", params: [.integer(exact)])
  _ = try database.execute("INSERT INTO n (v) VALUES (?)", params: [.integer(-exact)])
  expectEqual(
    try database.execute("SELECT v FROM n ORDER BY v").rows.map { $0["v"] },
    [.integer(-exact), .integer(exact)],
    "±(2^53 − 1) reads back exactly"
  )
  expectThrows(.sqliteBindValueInvalid, "infinity parameter refused") {
    _ = try database.execute("INSERT INTO n (v) VALUES (?)", params: [.real(.infinity)])
  }

  // Transactions stay owned by the shared driver: the DRIVER opens the
  // transaction (BEGIN IMMEDIATE), a failing batch aborts the script, and
  // the driver's ROLLBACK undoes the whole batch — including its CREATE.
  try database.executeScript("BEGIN IMMEDIATE;")
  expectThrows(.sqliteStepFailed, "failing batch aborts the script") {
    try database.executeScript(
      "CREATE TABLE u (x INTEGER UNIQUE); INSERT INTO u (x) VALUES (1); INSERT INTO u (x) VALUES (1);"
    )
  }
  try database.executeScript("ROLLBACK;")
  let rolledBack = try database.execute(
    "SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'u'"
  )
  expectEqual(rolledBack.rows[0]["n"] ?? nil, .integer(0), "rollback undid the failed batch entirely")

  // Ownership: one native owner per file; reopen after close keeps data.
  let ownedPath = directory.appendingPathComponent("owned.sqlite").path
  let first = try KeeSqliteDatabase(path: ownedPath)
  expectThrows(.sqliteAlreadyOpen, "second native owner refused") {
    _ = try KeeSqliteDatabase(path: ownedPath)
  }
  first.close()
  let reopened = try KeeSqliteDatabase(path: ownedPath)
  reopened.close()
  reopened.close() // idempotent
  database.close()
  expect(database.isClosed, "close is visible")
  expectThrows(.sqliteClosed, "use after close fails closed") {
    _ = try database.execute("SELECT 1")
  }
  let third = try KeeSqliteDatabase(path: ownedPath)
  defer { third.close() }
  _ = try third.execute("SELECT 1 AS one")

  // Errors never quote SQL.
  do {
    _ = try database.execute("SELLECT nothing")
    expect(false, "prepare failure must throw")
  } catch let error as KeeCoHostError {
    expect(!error.detail.contains("SELLECT"), "prepare failure carries no SQL text")
  }
}

// MARK: - Keychain (fake)
//
// HONEST SCOPE: these checks prove the CLASSIFICATION TABLE against a fake
// backend — they prove nothing about OS Keychain availability; only the real
// SecItem section can, and it reports SKIP when the environment lacks it.

private func runKeychainFakeChecks() throws {
  let backend = HostCheckKeychain()
  let store = KeeKeychainStore(backend: backend, service: "co.keeco.hostchecks.fake")

  // The phase-1 defect: a successful copy must READ, not classify.
  try store.set("value-one", for: "keeco.check")
  guard case .value(let readBack) = try store.get("keeco.check") else {
    expect(false, "successful get must return the value")
    return
  }
  expectEqual(readBack, "value-one", "successful get returns the stored value")

  guard case .absent = try store.get("keeco.missing") else {
    expect(false, "absence is a value")
    return
  }

  // Replace flows through update with exact query/attributes separation.
  try store.set("value-two", for: "keeco.check")
  guard case .value(let replaced) = try store.get("keeco.check") else {
    expect(false, "replaced entry must read back")
    return
  }
  expectEqual(replaced, "value-two", "update replaces the value")
  let updateCall = backend.lastUpdateCall
  expect(updateCall != nil, "update was routed through SecItemUpdate")
  if let call = updateCall {
    expect(call.query[kSecClass as String] != nil, "update query identifies the class")
    expect(call.query[kSecAttrAccount as String] != nil, "update query identifies the account")
    expect(call.attributes[kSecValueData as String] != nil, "update attributes carry the data")
    expect(call.attributes[kSecClass as String] == nil, "update attributes carry no query keys")
    expect(call.attributes.count == 2, "update attributes are exactly data + accessibility")
  }

  // Retry status is the RETRY's, not the stale not-found.
  backend.storage["keeco.race"] = Data("first".utf8)
  backend.forcedUpdateStatus = errSecItemNotFound
  backend.forcedAddStatus = OSStatus(-1000)
  expectThrows(.keychainUnwritable, "retry failure classified from retry status") {
    try store.set("second", for: "keeco.race")
  }
  backend.forcedUpdateStatus = nil
  backend.forcedAddStatus = nil

  // Locked vs absent vs per-operation classification, with the real SDK
  // symbol (SecBase.h) — no invented status constant.
  backend.forcedCopyStatus = errSecInteractionNotAllowed
  expectThrows(.keychainLocked, "locked is distinct from absence") {
    _ = try store.get("keeco.check")
  }
  backend.forcedCopyStatus = errSecNotAvailable
  expectThrows(.keychainLocked, "errSecNotAvailable classifies locked") {
    _ = try store.get("keeco.check")
  }
  backend.forcedCopyStatus = OSStatus(-1000)
  expectThrows(.keychainUnreadable, "negative read classifies unreadable") {
    _ = try store.get("keeco.check")
  }
  backend.forcedCopyStatus = nil
  backend.forcedDeleteStatus = OSStatus(-1003)
  expectThrows(.keychainUnremovable, "delete failure classifies unremovable") {
    try store.delete("keeco.check")
  }
  backend.forcedDeleteStatus = nil

  // Full-match grammar and bounds.
  for invalid in ["", "UPPER", "a/b", "valid\n"] {
    expectThrows(.keychainKeyInvalid, "key \(invalid.debugDescription) refused") {
      _ = try store.get(invalid)
    }
  }
  expectThrows(.keychainValueInvalid, "empty value refused") {
    try store.set("", for: "keeco.check")
  }
  expectThrows(.keychainValueInvalid, "oversize value refused") {
    try store.set(String(repeating: "a", count: 8 * 1024 + 1), for: "keeco.check")
  }
  backend.storage["keeco.oversize"] = Data(repeating: 0x61, count: 8 * 1024 + 1)
  expectThrows(.keychainUnreadable, "oversize stored value refused on read") {
    _ = try store.get("keeco.oversize")
  }

  try store.delete("keeco.check")
  try store.delete("keeco.check") // idempotent
}

// MARK: - Keychain (real, uniquely scoped)

private func runKeychainRealChecks() throws {
  // The service name is derived from a newly-owned unique test directory, so
  // no other process or test run shares this Keychain namespace.
  let directory = try ownedDirectory("keychain-real")
  defer { try? FileManager.default.removeItem(at: directory) }
  let service = "co.keeco.hostchecks.\(directory.lastPathComponent)"
  let key = "roundtrip"
  let store = KeeKeychainStore(backend: KeeSecItemKeychainBackend(), service: service)
  do {
    // Preflight: if an entry is somehow already present under this unique
    // service, refuse to touch ANYTHING rather than overwrite or delete a
    // foreign item.
    guard case .absent = try store.get(key) else {
      skipped("real SecItem round-trip (preflight found an existing entry; nothing touched)")
      return
    }
    var created = false
    defer { if created { try? store.delete(key) } } // clean ONLY what this run created
    try store.set("real-round-trip", for: key)
    created = true
    guard case .value(let value) = try store.get(key) else {
      expect(false, "real keychain entry must read back")
      return
    }
    expectEqual(value, "real-round-trip", "real keychain round-trips")
    try store.delete(key)
    created = false
    guard case .absent = try store.get(key) else {
      expect(false, "deleted real entry is absent")
      return
    }
  } catch let error as KeeCoHostError {
    // Environment limits are reported honestly as SKIP, never as pass.
    if error.code == .keychainLocked
      || (error.code == .keychainFailed && error.detail.contains("entitled"))
    {
      skipped("real SecItem round-trip (unavailable in this environment: \(error.code.rawValue))")
      return
    }
    throw error
  }
}

// MARK: - Private files

private func runPrivateFileChecks() throws {
  let root = try ownedDirectory("files")
  defer { try? FileManager.default.removeItem(at: root) }
  let store = try KeePrivateFileStore(rootDirectory: root)

  try store.writeFile("draft.v1", contents: "first")
  expectEqual(try store.readFile("draft.v1") ?? "nil", "first", "write/read round-trip")
  try store.writeFile("draft.v1", contents: "second")
  expectEqual(try store.readFile("draft.v1") ?? "nil", "second", "atomic replace")
  expect(try store.readFile("absent") == nil, "missing file reads nil")
  try store.writeFile("empty", contents: "")
  expectEqual(try store.readFile("empty") ?? "<nil>", "", "empty contents are legal")
  expectEqual(try store.listNames(), ["draft.v1", "empty"], "list is sorted and bounded")
  // A second listing must read from the START again (a dup'ed directory
  // descriptor would resume at the previous EOF and return nothing).
  expectEqual(try store.listNames(), ["draft.v1", "empty"], "repeated listing is identical")

  for invalid in ["", "..", "../escape", "a/b", ".hidden", "valid\n"] {
    expectThrows(.privateFileInvalidName, "name \(invalid.debugDescription) refused") {
      _ = try store.readFile(invalid)
    }
    expectThrows(.privateFileInvalidName, "name \(invalid.debugDescription) refused for write") {
      try store.writeFile(invalid, contents: "x")
    }
  }

  // Symlink refusal in both directions, and invisibility to list.
  let outside = try ownedDirectory("outside")
  defer { try? FileManager.default.removeItem(at: outside) }
  try "outside".write(to: outside.appendingPathComponent("secret"), atomically: true, encoding: .utf8)
  try FileManager.default.createSymbolicLink(
    atPath: root.appendingPathComponent("escape").path,
    withDestinationPath: outside.appendingPathComponent("secret").path
  )
  expectThrows(.privateFileSymlinkRefused, "symlink read refused") {
    _ = try store.readFile("escape")
  }
  expectThrows(.privateFileSymlinkRefused, "symlink write refused") {
    try store.writeFile("escape", contents: "through")
  }
  let listed = try store.listNames()
  expect(!listed.contains("escape"), "symlinks are invisible to list")
  expectEqual(try String(contentsOf: outside.appendingPathComponent("secret"), encoding: .utf8), "outside", "symlink target untouched")

  // Symlinked root is refused at construction.
  let realRoot = try ownedDirectory("files-real")
  defer { try? FileManager.default.removeItem(at: realRoot) }
  let linkRoot = try ownedDirectory("files-link")
  defer { try? FileManager.default.removeItem(at: linkRoot) }
  try FileManager.default.createSymbolicLink(
    atPath: linkRoot.appendingPathComponent("root").path,
    withDestinationPath: realRoot.path
  )
  expectThrows(.privateFileEscape, "symlinked root refused at construction") {
    _ = try KeePrivateFileStore(rootDirectory: linkRoot.appendingPathComponent("root"))
  }

  // Descriptor anchoring: replacing the root PATH cannot redirect the store.
  // The original root, the rename destination and the recreated decoy root
  // all live under ONE freshly-owned parent, and ONLY that parent's owned
  // tree is cleaned up in the single defer.
  let anchorParent = try ownedDirectory("files-anchored")
  defer { try? FileManager.default.removeItem(at: anchorParent) }
  let anchoredRoot = anchorParent.appendingPathComponent("root", isDirectory: true)
  try FileManager.default.createDirectory(at: anchoredRoot, withIntermediateDirectories: true)
  let anchored = try KeePrivateFileStore(rootDirectory: anchoredRoot)
  try anchored.writeFile("keep", contents: "original")
  let moved = anchorParent.appendingPathComponent("moved", isDirectory: true)
  try FileManager.default.moveItem(at: anchoredRoot, to: moved)
  try FileManager.default.createDirectory(at: anchoredRoot, withIntermediateDirectories: true)
  try "decoy".write(to: anchoredRoot.appendingPathComponent("decoy"), atomically: true, encoding: .utf8)
  expectEqual(try anchored.readFile("keep") ?? "nil", "original", "reads stay anchored after root-path replacement")
  expect(try anchored.readFile("decoy") == nil, "decoy at the old path is invisible")
  expectEqual(try anchored.listNames(), ["keep"], "listing stays anchored")
  try anchored.writeFile("after", contents: "written-to-original")
  expectEqual(
    try String(contentsOf: moved.appendingPathComponent("after"), encoding: .utf8),
    "written-to-original",
    "writes land in the original directory"
  )

  // Per-file bound and non-UTF-8 refusal.
  let capped = try KeePrivateFileStore(rootDirectory: root.appendingPathComponent("capped"), maxBytesPerFile: 8)
  expectThrows(.privateFileTooLarge, "per-file bound explicit") {
    try capped.writeFile("big", contents: "123456789")
  }
  try Data([0xFF, 0xFE]).write(to: root.appendingPathComponent("binary"))
  expectThrows(.privateFileUnreadable, "non-UTF-8 refused") {
    _ = try store.readFile("binary")
  }
  // A FIFO is refused, not blocked on: the open is non-blocking and a
  // non-regular entry never reaches read(2).
  expect(mkfifo(root.appendingPathComponent("pipe").path, 0o600) == 0, "test FIFO created")
  expectThrows(.privateFileEscape, "FIFO read refused without blocking") {
    _ = try store.readFile("pipe")
  }
  let listedAgain = try store.listNames()
  expect(!listedAgain.contains { $0.hasPrefix(".tmp-") }, "temp artifacts invisible")
  expect(!listedAgain.contains("pipe"), "FIFO is invisible to list")

  try store.removeFile("draft.v1")
  try store.removeFile("draft.v1") // idempotent
}

// MARK: - Trusted engine

private func makeEngine(
  queue: DispatchQueue, directory: URL, source: String?
) throws -> (KeeTrustedEngine, KeeSqliteDatabase, KeePrivateFileStore) {
  let database = try KeeSqliteDatabase(path: directory.appendingPathComponent("engine.sqlite").path)
  let files = try KeePrivateFileStore(rootDirectory: directory.appendingPathComponent("Files"))
  let engine = KeeTrustedEngine(
    queue: queue,
    bundleSource: source,
    sqlite: database,
    secure: KeeKeychainStore(backend: HostCheckKeychain(), service: "co.keeco.hostchecks.engine"),
    files: files
  )
  return (engine, database, files)
}

private func invokeJSON(_ engine: KeeTrustedEngine, on queue: DispatchQueue, _ entry: String, _ json: String) throws -> [String: Any] {
  let text = try invokeRaw(engine, on: queue, entry, json)
  guard let text, let object = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else {
    return [:]
  }
  return object
}

private func invokeRaw(
  _ engine: KeeTrustedEngine, on queue: DispatchQueue, _ entry: String, _ json: String
) throws -> String? {
  try queue.sync { try engine.invoke(entry, argumentsJSON: json) }
}

private func runEngineChecks() throws {
  let queue = DispatchQueue(label: "co.keeco.hostchecks.engine")
  let directory = try ownedDirectory("engine")
  defer { try? FileManager.default.removeItem(at: directory) }

  // Honesty: no bundle → unavailable, and invocation refuses.
  let (absent, absentDB, _) = try makeEngine(queue: queue, directory: directory, source: nil)
  queue.sync {
    expect(absent.status == .unavailableNoBundle, "missing bundle reports unavailable_no_bundle")
    expectEqual(absent.unavailableReason ?? "nil", "shared_bundle_absent", "honest unavailable reason")
  }
  expectThrows(.runtimeUnavailable, "invoke refuses without a bundle") {
    try queue.sync { _ = try absent.invoke("echo", argumentsJSON: "{}") }
  }
  queue.sync { absent.close() } // explicit close on the owning queue
  absentDB.close()

  // Exact ABI: 1.5 and 2 are mismatches, never rounded to 1.
  for source in [
    "globalThis.__KEECO_TRUSTED_ABI__ = 1.5; globalThis.keeco = { entries: {} };",
    "globalThis.__KEECO_TRUSTED_ABI__ = 2; globalThis.keeco = { entries: {} };",
  ] {
    let dir = try ownedDirectory("engine-abi")
    defer { try? FileManager.default.removeItem(at: dir) }
    let (engine, database, _) = try makeEngine(queue: queue, directory: dir, source: source)
    queue.sync {
      expect(engine.status == .unavailableAbiMismatch, "ABI \(source) refused as mismatch")
      expectThrows(.runtimeUnavailable, "mismatched bundle refuses invocation") {
        _ = try engine.invoke("echo", argumentsJSON: "{}")
      }
    }
    queue.sync { engine.close() }
    database.close()
  }

  // A bundle without keeco.entries never becomes ready.
  let entrieslessDir = try ownedDirectory("engine-entriesless")
  defer { try? FileManager.default.removeItem(at: entrieslessDir) }
  let (entriesless, entrieslessDB, _) = try makeEngine(
    queue: queue, directory: entrieslessDir, source: "globalThis.__KEECO_TRUSTED_ABI__ = 1;"
  )
  queue.sync { expect(entriesless.status == .unavailableEngineFailure, "no entries table → engine failure") }
  queue.sync { entriesless.close() }
  entrieslessDB.close()

  // The real fixture: bindings, values, and refusals.
  let (engine, database, files) = try makeEngine(queue: queue, directory: directory, source: fixtureBundle)
  defer { database.close() }

  let nativeReady = try invokeRaw(engine, on: queue, "native-ready", "")
  expectEqual(nativeReady ?? "<undefined>", "true", "native bindings are live after the ABI marker")

  _ = try invokeJSON(engine, on: queue, "script", #"{"sql":"CREATE TABLE t (id INTEGER PRIMARY KEY, data BLOB)"}"#)
  let insert = try invokeJSON(
    engine, on: queue, "sql",
    #"{"sql":"INSERT INTO t (id, data) VALUES (?, ?)","params":[3,[1,2,3]]}"#
  )
  expectEqual(insert["ok"] as? Bool ?? false, true, "blob insert succeeds")
  expectEqual(insert["changes"] as? Int ?? -1, 1, "insert reports one change")
  let select = try invokeJSON(
    engine, on: queue, "sql",
    #"{"sql":"SELECT data FROM t WHERE id = ?","params":[3]}"#
  )
  expectEqual(select["ok"] as? Bool ?? false, true, "select succeeds")
  expectEqual((select["rows"] as? [[String: Any]])?.first?["data"] as? [Int] ?? [], [1, 2, 3], "blob bytes cross back intact")

  // Genuine Uint8Array views: a subarray binds its OWN bytes (byteOffset
  // honored), and a zero-length view stays a zero-length BLOB, not NULL.
  let subview = try invokeJSON(engine, on: queue, "subview", "{}")
  expectEqual((subview["rows"] as? [[String: Any]])?.first?["data"] as? [Int] ?? [], [2, 3], "subarray view binds its own bytes")
  let emptyBlob = try invokeJSON(engine, on: queue, "empty-blob", "{}")
  expectEqual((emptyBlob["rows"] as? [[String: Any]])?.first?["data"] as? [Int] ?? [-1], [], "zero-length view preserves an empty value")
  expectEqual((emptyBlob["rows"] as? [[String: Any]])?.first?["kind"] as? String ?? "", "blob", "zero-length view stays a blob")
  // Copy-out pinned directly (see fixture): real Uint8Array cells, exact
  // bytes, empty included — never null.
  let blobOut = try invokeJSON(engine, on: queue, "blob-out", "{}")
  expectEqual(blobOut["ok"] as? Bool ?? false, true, "blob-out succeeds")
  expectEqual(blobOut["emptyIsView"] as? Bool ?? false, true, "empty blob cell is a real Uint8Array")
  expectEqual(blobOut["emptyLength"] as? Int ?? -1, 0, "empty blob cell has zero length")
  expectEqual(blobOut["fullIsView"] as? Bool ?? false, true, "nonempty blob cell is a real Uint8Array")
  expectEqual(blobOut["fullBytes"] as? [Int] ?? [], [7, 8], "nonempty blob cell carries exact bytes")

  // R22 token and explicit bind mismatch reach JS as codes.
  let beyond = try invokeJSON(
    engine, on: queue, "sql",
    #"{"sql":"INSERT INTO t (id) VALUES (?)","params":[9007199254740992]}"#
  )
  expectEqual(beyond["code"] as? String ?? "", "sqlite_integer_out_of_range", "R22 token reaches JS")
  let nonFinite = try invokeJSON(
    engine, on: queue, "sql",
    #"{"sql":"INSERT INTO t (id) VALUES (?)","params":[1e999]}"#
  )
  expectEqual(nonFinite["code"] as? String ?? "", "sqlite_bind_value_invalid", "non-finite parameter refused")
  let mismatch = try invokeJSON(
    engine, on: queue, "sql",
    #"{"sql":"INSERT INTO t (id, data) VALUES (?, ?)","params":[9]}"#
  )
  expectEqual(mismatch["code"] as? String ?? "", "sqlite_bind_count_mismatch", "bind mismatch token reaches JS")

  // Secure storage: absence is null, values round-trip.
  let miss = try invokeJSON(engine, on: queue, "secure", #"{"op":"get","key":"keeco.device-credential"}"#)
  expect(miss["value"] is NSNull, "secure absence crosses as null")
  _ = try invokeJSON(
    engine, on: queue, "secure",
    #"{"op":"set","key":"keeco.device-credential","value":"credential-one"}"#
  )
  let hit = try invokeJSON(engine, on: queue, "secure", #"{"op":"get","key":"keeco.device-credential"}"#)
  expectEqual(hit["value"] as? String ?? "", "credential-one", "secure value round-trips")

  // Private files through the binding, escape refusal included.
  _ = try invokeJSON(engine, on: queue, "file", #"{"op":"write","name":"draft.cache","contents":"cached"}"#)
  let fileRead = try invokeJSON(engine, on: queue, "file", #"{"op":"read","name":"draft.cache"}"#)
  expectEqual(fileRead["contents"] as? String ?? "", "cached", "file round-trips through the binding")
  let escape = try invokeJSON(engine, on: queue, "file", #"{"op":"read","name":"../escape"}"#)
  expectEqual(escape["code"] as? String ?? "", "private_file_invalid_name", "name escape refused through the binding")
  expectEqual(try files.listNames(), ["draft.cache"], "binding wrote into the anchored store")

  // Async refusal, own/callable entries, JSON discipline.
  expectThrows(.engineAsyncUnsupported, "thenable result refused") {
    try queue.sync { _ = try engine.invoke("thenable", argumentsJSON: "{}") }
  }
  expectThrows(.engineInvocationFailed, "inherited entry refused") {
    try queue.sync { _ = try engine.invoke("constructor", argumentsJSON: "{}") }
  }
  // The phase-2d SEGFAULT site: a primitive entry value must be a typed
  // refusal — its raw JSValueRef must never reach JSObjectIsFunction.
  expectThrows(.engineInvocationFailed, "non-callable entry refused") {
    try queue.sync { _ = try engine.invoke("not-a-function", argumentsJSON: "{}") }
  }
  // Regression: ordinary objects (no then) and objects with a PRIMITIVE
  // then are ordinary serializable results; only a callable then refuses.
  let plain = try invokeJSON(engine, on: queue, "plain-object", "{}")
  expectEqual(plain["ok"] as? Bool ?? false, true, "plain object result works")
  expectEqual((plain["list"] as? [Int]) ?? [], [1, 2], "plain nested values survive")
  let nested = plain["nested"] as? [String: Any]
  expectEqual(nested?["x"] as? String ?? "", "y", "plain nested objects survive")
  let primitiveThen = try invokeJSON(engine, on: queue, "primitive-then", "{}")
  expectEqual(primitiveThen["name"] as? String ?? "", "value", "object with primitive then serializes fully")
  expectEqual(primitiveThen["then"] as? Int ?? -1, 42, "primitive then is an ordinary result")
  expectThrows(.engineInvocationFailed, "throwing then getter is a failure") {
    try queue.sync { _ = try engine.invoke("throwing-then", argumentsJSON: "{}") }
  }
  expectThrows(.engineInvocationFailed, "throwing entry getter is a failure") {
    try queue.sync { _ = try engine.invoke("broken", argumentsJSON: "{}") }
  }
  expectThrows(.engineInvocationFailed, "unknown entry refused") {
    try queue.sync { _ = try engine.invoke("nope", argumentsJSON: "{}") }
  }
  expectThrows(.engineArgumentsInvalid, "invalid JSON refused") {
    try queue.sync { _ = try engine.invoke("echo", argumentsJSON: "{not json") }
  }

  // Explicit close breaks the context cycles and refuses further work.
  queue.sync {
    engine.close()
    engine.close() // idempotent
    expect(engine.status == .closed, "close is visible")
    expectThrows(.runtimeUnavailable, "closed engine refuses invocation") {
      _ = try engine.invoke("echo", argumentsJSON: "{}")
    }
  }
}

// MARK: - Runtime (async lifecycle + admission + honesty + shutdown)

/// The phase-3 runtime is asynchronous and completes on the MAIN queue; the
/// runner is single-threaded, so each wait services the main run loop while
/// it blocks (test-harness bridging only — production code never blocks on
/// the trusted runtime).
private func awaitMainCompletion<T>(_ submit: (@escaping (T) -> Void) -> Void) -> T {
  let semaphore = DispatchSemaphore(value: 0)
  var outcome: T!
  submit { value in
    outcome = value
    semaphore.signal()
  }
  while semaphore.wait(timeout: .now()) == .timedOut {
    RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 0.05))
  }
  return outcome
}

private func runRuntimeChecks() throws {
  let directory = try ownedDirectory("runtime")
  defer { try? FileManager.default.removeItem(at: directory) }
  let container = KeeCoContainer(
    root: directory,
    bundleResourceName: "absent-bundle",
    bundleResourceExtension: "js"
  )
  // Phase 3B isolation: the runtime's keychain edge (availability probe
  // included) is INJECTED with a fake backend under this run's own
  // uniquely-owned service — the production Keychain namespace is never
  // touched by runtime verification. The real SecItem round-trip stays in
  // its own separately scoped section below.
  let keychain = KeeKeychainStore(
    backend: HostCheckKeychain(),
    service: "co.keeco.hostchecks.runtime.\(directory.lastPathComponent)"
  )
  let runtime = KeeTrustedRuntime(container: container, keychainStore: keychain)

  let startFacts = awaitMainCompletion { completion in
    runtime.start { facts in completion(facts) }
  }
  expectEqual(startFacts.phase, "running", "async startup reports the running phase")
  let repeatFacts = awaitMainCompletion { completion in
    runtime.start { facts in completion(facts) } // idempotent
  }
  expect(repeatFacts.sqliteOpen, "a second start does not tear down the runtime")

  var ran = false
  let performed = awaitMainCompletion { completion in
    runtime.performAdmitted({ ran = true }) { result in completion(result) }
  }
  if case .failure(let error) = performed {
    expect(false, "admitted work runs while active: \(error)")
  } else {
    expect(ran, "admitted work runs while active")
  }

  // Deadline-bounded drain (phase 3B): a frozen queue cannot reach the
  // barrier within the deadline → .expired (admission closed, no stop
  // claimed); once the queue runs, the same call reports .drained.
  runtime.queue.suspend()
  let expired = awaitMainCompletion { completion in
    runtime.suspendForBackground(deadline: 0.1) { outcome in completion(outcome) }
  }
  expectEqual(expired, .expired, "an unreached drain barrier reports expired, not drained")
  runtime.queue.resume()
  let refused = awaitMainCompletion { completion in
    runtime.performAdmitted({}) { result in completion(result) }
  }
  if case .success = refused {
    expect(false, "suspended admission refuses new work even after drain expiry")
  } else if case .failure(let error) = refused {
    expectEqual(error.code, .hostSuspended, "suspended admission refuses new work")
  }
  runtime.resumeFromBackground()
  let drained = awaitMainCompletion { completion in
    runtime.suspendForBackground(deadline: 2.0) { outcome in completion(outcome) }
  }
  expectEqual(drained, .drained, "a reachable drain barrier reports drained")
  runtime.resumeFromBackground()
  _ = awaitMainCompletion { completion in
    runtime.performAdmitted({}) { result in completion(result) }
  }

  let facts = runtime.facts()
  expectEqual(facts.engineStatus, "unavailable", "facts report the shared bundle absent")
  expect(!facts.identityReady, "identity is never ready without the shared carrier")
  expectEqual(facts.engineReason, "shared_bundle_absent", "facts carry the honest reason")
  // Secure-storage availability is a PROBE fact — available or locked
  // (distinct), never both; the probe hit the injected fake backend.
  expect(
    !(facts.secureStorageAvailable && facts.secureStorageLocked),
    "secure storage is never both available and locked"
  )
  let invoked = awaitMainCompletion { completion in
    runtime.invokeTrusted("any.entry", payloadJSON: "{}") { result in completion(result) }
  }
  if case .success = invoked {
    expect(false, "invokeTrusted refuses without the shared core")
  } else if case .failure(let error) = invoked {
    expectEqual(error.code, .runtimeUnavailable, "invokeTrusted refuses without the shared core")
  }

  expect(facts.sqliteOpen, "the owner database is open while running")
  _ = awaitMainCompletion { completion in
    runtime.shutdown { completion(()) }
  }
  _ = awaitMainCompletion { completion in
    runtime.shutdown { completion(()) } // idempotent
  }
  expect(!runtime.facts().sqliteOpen, "shutdown closes the owner database")
  let terminal = awaitMainCompletion { completion in
    runtime.performAdmitted({}) { result in completion(result) }
  }
  if case .success = terminal {
    expect(false, "shutdown is terminal")
  } else if case .failure(let error) = terminal {
    expectEqual(error.code, .hostShutdown, "shutdown is terminal")
  }

  // Fail-closed container: a nil container (unresolvable application
  // container) is a host_not_started fact, never a temp-directory fallback.
  let fallbackless = KeeTrustedRuntime(
    container: nil,
    keychainStore: KeeKeychainStore(
      backend: HostCheckKeychain(),
      service: "co.keeco.hostchecks.runtime.nil"
    )
  )
  expectEqual(
    fallbackless.facts().bootstrapErrorCode, "host_not_started",
    "a nil container reports host_not_started before any start"
  )
  let failedFacts = awaitMainCompletion { completion in
    fallbackless.start { facts in completion(facts) }
  }
  expectEqual(
    failedFacts.bootstrapErrorCode, "host_not_started",
    "an unresolvable container fails closed"
  )
  expect(!failedFacts.sqliteOpen, "no storage is opened without a container")
}

// MARK: - Main

do {
  // Section markers are flushed, so even a mid-run crash preserves the
  // evidence of every completed section.
  progress("fixture root: \(try hostCheckRoot().path)")
  progress("section: sqlite")
  try runSQLiteChecks()
  progress("section: keychain-fake")
  try runKeychainFakeChecks()
  progress("section: keychain-real")
  try runKeychainRealChecks()
  progress("section: private-files")
  try runPrivateFileChecks()
  progress("section: trusted-engine")
  try runEngineChecks()
  progress("section: runtime")
  try runRuntimeChecks()
} catch {
  failureCount += 1
  print("FAIL unexpected top-level error: \(error)")
  fflush(stdout)
}

print(
  """
  hostchecks: \(checkCount - failureCount)/\(checkCount) checks passed, \
  \(skipCount) skipped, \(failureCount) failed
  """
)
fflush(stdout)
exit(failureCount == 0 ? 0 : 1)
