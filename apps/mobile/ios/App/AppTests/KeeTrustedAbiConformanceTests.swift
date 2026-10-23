import XCTest
@testable import App

/**
 * Actual-shared-ABI conformance tests for `KeeTrustedAbiEngine` (phase 4A,
 * 2026-10-22; phase 4A1 static-review repairs). These run the REAL
 * generated carrier artifact — the closed bundle of the shared trusted
 * entries plus the shared reference host — in JavaScriptCore on the
 * simulator, against a real exclusive SQLite file in an OWNED per-test
 * temp directory. No mock engine scripts on the happy paths; the only
 * injected strings are fixed deterministic failure fixtures for
 * conditions the real bundle cannot express (a bundle whose engine never
 * settles one fixture entry, malformed ABI advertisements, a
 * half-conforming engine surface, malicious failure payloads) —
 * sanctioned fixture injection.
 *
 * These tests REQUIRE the prepare step first (the artifact is generated,
 * not committed). A missing artifact FAILS the tests — it is never an
 * acceptable skip:
 *
 *   node apps/mobile/ios/App/TrustedCarrier/build-carrier.mjs
 *
 * Cleanup is registered immediately after each resource is created
 * (addTeardownBlock): every engine is closed (and its raw binding verified
 * released), torn down, and only then is the owned directory removed — an
 * open database file is never unlinked.
 *
 * Assertions never echo SQL, paths, session tokens or account ids in
 * failure messages — shape/type checks only.
 */
final class KeeTrustedAbiConformanceTests: XCTestCase {
  // MARK: - Fixtures

  /** A missing required preparation artifact FAILS, never skips. */
  private enum PreparationError: Error {
    case artifactMissing
  }

  /** Injected epoch clock (identity expiry is native-controlled). */
  private final class FakeClock {
    private let lock = NSLock()
    private var millis: Double
    init(startMillis: Double = 0) { millis = startMillis }
    var now: Double {
      lock.lock()
      defer { lock.unlock() }
      return millis
    }
    func advance(by ms: Double) {
      lock.lock()
      millis += ms
      lock.unlock()
    }
  }

  /**
   * Injected MONOTONIC clock for native deadline arithmetic (deliberately
   * distinct from the identity epoch `FakeClock` above): queued-deadline
   * tests advance it deterministically instead of sleeping.
   */
  private final class FakeMono {
    private let lock = NSLock()
    private var millis: Double = 0
    var now: Double {
      lock.lock()
      defer { lock.unlock() }
      return millis
    }
    func advance(by ms: Double) {
      lock.lock()
      millis += ms
      lock.unlock()
    }
  }

  /**
   * Decorator over the real database edge with deterministic failure hooks:
   * fail the next statement (failed initialize), fail the next N closes (the
   * close_failed/retry ladder and the retained-binding release ladder). The
   * old STALL-the-next-statement hook was REMOVED (stall repair): blocking
   * a SQL statement held a native callback INSIDE a live JSC evaluation
   * while the test's main-thread XCTest wait entered the system/JSC runloop
   * — after WKWebView tests in the same full-suite run that combination
   * deadlocked (main blocked in the XCTest condvar, engine queue blocked in
   * the fixture semaphore). Queue-admission tests now gate the engine's
   * INJECTED owner queue OUTSIDE JSC (see OwnerQueueGate) — queued work
   * never starts at all, so nothing inside JSC can depend on main-runloop
   * progress.
   */
  private final class FixtureSqliteEdge: KeeTrustedSqliteEdge {
    let underlying: KeeSqliteDatabase
    var failNextStatementOnce = false
    var failCloseCount = 0
    private(set) var closeAttemptCount = 0

    init(database: KeeSqliteDatabase) { underlying = database }
    var path: String { underlying.path }
    var exclusive: Bool { underlying.exclusive }
    var isClosed: Bool { underlying.isClosed }

    private func failureGate() throws {
      if failNextStatementOnce {
        failNextStatementOnce = false
        throw KeeCoHostError(code: .sqliteStepFailed, detail: "fixture statement failure")
      }
    }

    func execute(
      _ sql: String, params: [KeeSqliteDatabase.Value]
    ) throws -> KeeSqliteDatabase.Outcome {
      try failureGate()
      return try underlying.execute(sql, params: params)
    }

    func executeScript(_ sql: String) throws {
      try failureGate()
      try underlying.executeScript(sql)
    }

    func close() throws {
      closeAttemptCount += 1
      if failCloseCount > 0 {
        failCloseCount -= 1
        throw KeeCoHostError(code: .sqliteCloseFailed, detail: "fixture close failure")
      }
      try underlying.closeReportingFailure()
    }
  }

  /**
   * TEST-ONLY pre-JSC owner-queue gate (stall repair): suspends the engine's
   * INJECTED owner queue AFTER adoption (init's queue.sync adoption has
   * already returned) and BEFORE initialize/invoke submission, so queued
   * blocks — including ALL JSC evaluation — have not STARTED. Unlike the
   * removed SQL-stall fixture, this can never leave a native callback
   * blocked inside a live JSC evaluation that needs the MAIN runloop to
   * progress. Release is idempotent and unconditional: each test defers it
   * AND registers a teardown fallback (teardown blocks run LIFO, so it fires
   * before the disposal close/teardown that needs the queue running) — a
   * failing assertion can never strand teardown.
   */
  private final class OwnerQueueGate {
    private let queue: DispatchQueue
    private let lock = NSLock()
    private var released = false
    init(queue: DispatchQueue) {
      self.queue = queue
      queue.suspend()
    }
    var isReleased: Bool {
      lock.lock()
      defer { lock.unlock() }
      return released
    }
    func release() {
      lock.lock()
      guard !released else {
        lock.unlock()
        return
      }
      released = true
      lock.unlock()
      queue.resume()
    }
  }

  /** Pinned UUIDv7 shape: version nibble 7, RFC variant nibble [89ab]. */
  private static let uuidV7Pattern =
    try! NSRegularExpression(
      pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

  private static func isUuidV7(_ text: String) -> Bool {
    let range = NSRange(text.startIndex..., in: text)
    return uuidV7Pattern.firstMatch(in: text, range: range) != nil
  }

  /**
   * Fixture patch: wraps the REAL bundle's install so the engine it returns
   * swallows exactly one fixture entry ('test.never' never settles — the
   * host deadline/close abandonment and native cancellation paths need a
   * call that stays pending). HONEST scope: this proves host-side deadline
   * and close abandonment of a never-settling engine call; it is not a
   * claim about a tracked-but-hung real entry (the drain test below gates
   * the pre-JSC owner queue for a genuinely pending REAL entry). The shared
   * engine itself is untouched; every other member forwards.
   */
  private static let neverSettlingEntryPatch = """
  (function () {
    var real = globalThis.keecoTrusted;
    var realInstall = real.install;
    globalThis.keecoTrusted = {
      abiVersion: real.abiVersion,
      utf8: real.utf8,
      install: function (host) {
        var engine = realInstall(host);
        return {
          abi: engine.abi,
          state: function () { return engine.state(); },
          initialize: function (payload) { return engine.initialize(payload); },
          invoke: function (entry, payload, callId) {
            if (entry === 'test.never') return;
            return engine.invoke(entry, payload, callId);
          },
          cancel: function (callId) { return engine.cancel(callId); },
          drain: function () { return engine.drain(); },
          suspend: function () { return engine.suspend(); },
          resume: function () { return engine.resume(); },
          close: function () { return engine.close(); }
        };
      }
    };
  })();
  """

  private static func adoptionRefusalPatch(body: String) -> String {
    "(function () { var b = globalThis.keecoTrusted; \(body) })();"
  }

  /**
   * Fixture patch: wraps the REAL bundle's install so the returned engine's
   * `drain()` resolves ONLY through `globalThis.keecoCarrierTestControl`,
   * which the native `probeInvokeTestControl` releases ON the engine queue.
   * HONEST scope: with this patch a lifecycle promise is GENUINELY
   * unresolved in JS while the engine queue is FREE — the Promise-adapter
   * proofs below need exactly that (a gated owner queue only proves
   * engine-queue FIFO, not promise awaiting). The shared engine core is
   * untouched and every other member forwards; the patch carries no
   * business logic. Side effect to know: while hung, the shared HOST's
   * serialized lifecycle chain is blocked behind this drain, so those tests
   * must release the control before any further lifecycle work (cleanup
   * does).
   */
  private static let drainHangPatch = """
  (function () {
    var real = globalThis.keecoTrusted;
    var realInstall = real.install;
    globalThis.keecoTrusted = {
      abiVersion: real.abiVersion,
      utf8: real.utf8,
      install: function (host) {
        var engine = realInstall(host);
        return {
          abi: engine.abi,
          state: function () { return engine.state(); },
          initialize: function (payload) { return engine.initialize(payload); },
          invoke: function (entry, payload, callId) {
            return engine.invoke(entry, payload, callId);
          },
          cancel: function (callId) { return engine.cancel(callId); },
          drain: function () {
            return new Promise(function (resolve) {
              globalThis.keecoCarrierTestControl = resolve;
            });
          },
          suspend: function () { return engine.suspend(); },
          resume: function () { return engine.resume(); },
          close: function () { return engine.close(); }
        };
      }
    };
  })();
  """

  // MARK: - Helpers

  private static func requireCarrierSource(
    file: StaticString = #filePath,
    line: UInt = #line
  ) throws -> String {
    guard let source = KeeTrustedAbiEngine.carrierSource(bundle: .main) else {
      XCTFail(
        "generated carrier artifact absent — the required prepare step was not run: "
          + "node apps/mobile/ios/App/TrustedCarrier/build-carrier.mjs",
        file: file, line: line)
      throw PreparationError.artifactMissing
    }
    return source
  }

  /**
   * Registered IMMEDIATELY after resource creation: close (verifying the
   * raw binding actually released), teardown, then remove the owned
   * directory — only when the database is closed. An open database file is
   * never unlinked.
   */
  private func registerDisposal(
    engine: KeeTrustedAbiEngine, edge: KeeTrustedSqliteEdge, directory: URL
  ) {
    addTeardownBlock {
      if !edge.isClosed {
        let closed = XCTestExpectation(description: "disposal close")
        engine.close { _ in closed.fulfill() }
        let closeResult = XCTWaiter.wait(for: [closed], timeout: 30)
        XCTAssertEqual(
          closeResult, .completed,
          "disposal close did not complete; the raw binding state is unverified")
      }
      let torn = XCTestExpectation(description: "disposal teardown")
      engine.teardown { torn.fulfill() }
      let teardownResult = XCTWaiter.wait(for: [torn], timeout: 30)
      XCTAssertEqual(
        teardownResult, .completed, "disposal teardown did not complete")
      // REQUIRED resource verification: teardown must actually release the
      // raw binding. A failed cleanup keeps the owned directory (and its
      // open database file) on disk — it is never unlinked, and the
      // failure is asserted, not ignored.
      XCTAssertTrue(
        edge.isClosed, "teardown must release the raw SQLite binding")
      if edge.isClosed {
        try? FileManager.default.removeItem(at: directory)
      }
    }
  }

  private func makeEngine(
    label: String,
    patch: String? = nil,
    carrierSource: String? = nil,
    clock: FakeClock = FakeClock(),
    monotonic: FakeMono? = nil,
    lifecycleDeadlineMs: Double = 120_000,
    requireAdoption: Bool = true,
    file: StaticString = #filePath,
    line: UInt = #line
  ) throws -> (engine: KeeTrustedAbiEngine, edge: FixtureSqliteEdge, directory: URL) {
    let source = try carrierSource ?? Self.requireCarrierSource(file: file, line: line)
    let directory = try keeTestDirectory(label)
    let database = try KeeSqliteDatabase(
      path: directory.appendingPathComponent("trusted.sqlite").path)
    let edge = FixtureSqliteEdge(database: database)
    let engine = KeeTrustedAbiEngine(
      carrierSource: source, patchSource: patch, sqlite: edge, clock: { clock.now },
      monotonicClock: monotonic.map { fake in { fake.now } },
      lifecycleDeadlineMs: lifecycleDeadlineMs)
    registerDisposal(engine: engine, edge: edge, directory: directory)
    // Adoption is REQUIRED by default (positive-adoption proof for every
    // real-bundle test). Only intentionally-negative callers opt out and
    // then assert their exact refusal code/reason themselves.
    if requireAdoption {
      guard case .adopted = engine.adoption else {
        XCTFail("the real carrier artifact was refused", file: file, line: line)
        return (engine, edge, directory)
      }
    }
    return (engine, edge, directory)
  }

  /**
   * Queue-admission variant of makeEngine (stall repair, TEST-ONLY): the
   * engine runs on an INJECTED owner queue that the caller captures, so
   * tests gate the queue OUTSIDE JSC — suspended after adoption, before any
   * initialize/invoke submission — instead of stalling a SQL statement
   * inside a live JSC callback (the full-suite WK/JSC/main-runloop stall).
   * Adoption still happens synchronously in init (its queue.sync returns
   * before suspension is possible) and is asserted exactly like makeEngine;
   * disposal is the same guarded close/teardown/unlink. Tests create an
   * OwnerQueueGate from the returned queue when they need the hold.
   */
  private func makeOwnerQueueEngine(
    label: String,
    clock: FakeClock = FakeClock(),
    monotonic: FakeMono? = nil,
    lifecycleDeadlineMs: Double = 120_000,
    file: StaticString = #filePath,
    line: UInt = #line
  ) throws
    -> (
      engine: KeeTrustedAbiEngine, edge: FixtureSqliteEdge, directory: URL,
      ownerQueue: DispatchQueue
    ) {
    let source = try Self.requireCarrierSource(file: file, line: line)
    let directory = try keeTestDirectory(label)
    let database = try KeeSqliteDatabase(
      path: directory.appendingPathComponent("trusted.sqlite").path)
    let edge = FixtureSqliteEdge(database: database)
    let ownerQueue = DispatchQueue(label: "keeco.tests.abi-owner.\(label)", qos: .userInitiated)
    let engine = KeeTrustedAbiEngine(
      carrierSource: source, patchSource: nil, sqlite: edge, queue: ownerQueue,
      clock: { clock.now },
      monotonicClock: monotonic.map { fake in { fake.now } },
      lifecycleDeadlineMs: lifecycleDeadlineMs)
    registerDisposal(engine: engine, edge: edge, directory: directory)
    guard case .adopted = engine.adoption else {
      XCTFail("the real carrier artifact was refused", file: file, line: line)
      return (engine, edge, directory, ownerQueue)
    }
    return (engine, edge, directory, ownerQueue)
  }

  private func initializeAndWait(
    _ engine: KeeTrustedAbiEngine,
    sessionTtlMs: Int64 = 43_200_000,
    rememberMeTtlMs: Int64 = 2_592_000_000,
    file: StaticString = #filePath,
    line: UInt = #line
  ) throws {
    let initialized = expectation(description: "initialize")
    var failure: KeeTrustedAbiEngine.LifecycleFailure?
    engine.initialize(
      sessionTtlMs: sessionTtlMs, rememberMeTtlMs: rememberMeTtlMs
    ) { result in
      if case .failure(let refused) = result { failure = refused }
      initialized.fulfill()
    }
    wait(for: [initialized], timeout: 20)
    if let failure {
      XCTFail("initialize failed: \(failure.code)", file: file, line: line)
    }
  }

  private func invokeAndWait(
    _ engine: KeeTrustedAbiEngine,
    entry: String,
    payloadJSON: String? = nil,
    deadlineMs: Int = 15_000,
    file: StaticString = #filePath,
    line: UInt = #line
  ) -> KeeTrustedAbiEngine.Settlement {
    let settled = expectation(description: "invoke \(entry)")
    var settlement: KeeTrustedAbiEngine.Settlement?
    engine.invoke(entry, payloadJSON: payloadJSON, deadlineMs: deadlineMs) { outcome in
      settlement = outcome
      settled.fulfill()
    }
    wait(for: [settled], timeout: 20)
    guard let settlement else {
      XCTFail("no settlement delivered", file: file, line: line)
      return KeeTrustedAbiEngine.Settlement(
        callId: "missing", resultJSON: nil, failureCode: "test_missing_settlement",
        failureDetail: nil)
    }
    return settlement
  }

  private func stateAndWait(_ engine: KeeTrustedAbiEngine) -> String {
    let reported = expectation(description: "state")
    var value = ""
    engine.state { value = $0; reported.fulfill() }
    wait(for: [reported], timeout: 10)
    return value
  }

  private func accountId(
    of settlement: KeeTrustedAbiEngine.Settlement,
    file: StaticString = #filePath,
    line: UInt = #line
  ) throws -> String {
    guard let json = settlement.resultJSON, let data = json.data(using: .utf8),
      let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else {
      XCTFail("settlement carried no readable result object", file: file, line: line)
      return ""
    }
    // The sanitized account view is EXACTLY the documented additive schema
    // {accountId, displayName, email, ownerUser} (TRUSTED-ABI.md §4) — a
    // session token, key, hashing material or SQL above all must never
    // cross the ABI.
    XCTAssertEqual(
      Set(object.keys), ["accountId", "displayName", "email", "ownerUser"],
      file: file, line: line)
    let accountId = object["accountId"] as? String ?? ""
    XCTAssertFalse(accountId.isEmpty, file: file, line: line)
    // ownerUser is the REAL persisted owner projection read through the
    // identity authority: null is the HONEST absence of a dangling owner
    // binding (never a fabricated user), and an object is exactly
    // {userId, tenantId, email, displayName, status, roles} — a corrupt
    // roles projection reads as an empty array, never an invented role.
    switch object["ownerUser"] {
    case nil, is NSNull:
      break
    case let owner as [String: Any]:
      XCTAssertEqual(
        Set(owner.keys),
        ["userId", "tenantId", "email", "displayName", "status", "roles"],
        file: file, line: line)
      XCTAssertFalse((owner["userId"] as? String ?? "").isEmpty, file: file, line: line)
      XCTAssertNotNil(owner["roles"] as? [Any], file: file, line: line)
    default:
      XCTFail(
        "ownerUser must be null or the documented owner projection",
        file: file, line: line)
    }
    return accountId
  }

  // MARK: - Identity entries over the real bundle

  func testBootstrapMintsUuidV7DefaultAccountWithSharedCallId() throws {
    let made = try makeEngine(label: "abi-bootstrap")
    XCTAssertEqual(stateAndWait(made.engine), "constructed")
    try initializeAndWait(made.engine)
    XCTAssertEqual(stateAndWait(made.engine), "ready")
    let settlement = invokeAndWait(made.engine, entry: "account.bootstrap")
    XCTAssertFalse(settlement.isFailure)
    // The shared reference host mints the callId; native never predicts it
    // (shape only — the counter's value belongs to the shared host).
    XCTAssertTrue(
      settlement.callId.hasPrefix("host-"),
      "the settlement callId must be the shared host's mint, not the native token")
    let id = try accountId(of: settlement)
    XCTAssertTrue(Self.isUuidV7(id), "account id must be a shared-ids UUIDv7")
  }

  func testCurrentReturnsSanitizedSameAccountView() throws {
    let made = try makeEngine(label: "abi-current")
    try initializeAndWait(made.engine)
    let bootstrapped = try accountId(of: invokeAndWait(made.engine, entry: "account.bootstrap"))
    let current = invokeAndWait(made.engine, entry: "account.current")
    XCTAssertFalse(current.isFailure)
    XCTAssertEqual(try accountId(of: current), bootstrapped)
  }

  func testFreshEngineOverReopenedDatabaseBootstrapsSameAccount() throws {
    let made = try makeEngine(label: "abi-reopen")
    try initializeAndWait(made.engine)
    let first = try accountId(of: invokeAndWait(made.engine, entry: "account.bootstrap"))
    let closed = expectation(description: "close")
    var closeFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.close { result in
      if case .failure(let refused) = result { closeFailure = refused }
      closed.fulfill()
    }
    wait(for: [closed], timeout: 20)
    XCTAssertNil(closeFailure)
    XCTAssertTrue(made.edge.isClosed, "engine close must release the exclusive database")

    // A FRESH engine over the SAME file bootstraps the SAME account (the
    // account identity is the database, not the engine instance).
    let source = try Self.requireCarrierSource()
    let reopened = try KeeSqliteDatabase(
      path: made.directory.appendingPathComponent("trusted.sqlite").path)
    let edge2 = FixtureSqliteEdge(database: reopened)
    let clock2 = FakeClock()
    let engine2 = KeeTrustedAbiEngine(
      carrierSource: source, sqlite: edge2, clock: { clock2.now })
    registerDisposal(engine: engine2, edge: edge2, directory: made.directory)
    guard case .adopted = engine2.adoption else { return XCTFail("second adoption refused") }
    try initializeAndWait(engine2)
    let second = try accountId(of: invokeAndWait(engine2, entry: "account.bootstrap"))
    XCTAssertEqual(second, first, "same database must yield the same default account")
  }

  func testConcurrentBootstrapRequestsYieldOneAccountView() throws {
    let made = try makeEngine(label: "abi-join")
    try initializeAndWait(made.engine)
    let first = expectation(description: "bootstrap one")
    let second = expectation(description: "bootstrap two")
    var idOne = ""
    var idTwo = ""
    var failure: String?
    made.engine.invoke("account.bootstrap", payloadJSON: nil) { settlement in
      if let json = settlement.resultJSON, let data = json.data(using: .utf8),
        let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
      {
        idOne = object["accountId"] as? String ?? ""
      }
      if settlement.isFailure { failure = settlement.failureCode }
      first.fulfill()
    }
    made.engine.invoke("account.bootstrap", payloadJSON: nil) { settlement in
      if let json = settlement.resultJSON, let data = json.data(using: .utf8),
        let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
      {
        idTwo = object["accountId"] as? String ?? ""
      }
      if settlement.isFailure { failure = settlement.failureCode }
      second.fulfill()
    }
    wait(for: [first, second], timeout: 20)
    XCTAssertNil(failure)
    XCTAssertEqual(idOne, idTwo, "both bootstrap callers must see the ONE default account")
  }

  func testSessionExpiryYieldsNullCurrentAndTypedBootstrapRefusal() throws {
    let clock = FakeClock()
    let made = try makeEngine(label: "abi-expiry", clock: clock)
    try initializeAndWait(made.engine, sessionTtlMs: 60_000, rememberMeTtlMs: 120_000)
    _ = try accountId(of: invokeAndWait(made.engine, entry: "account.bootstrap"))
    clock.advance(by: 61_000)
    let current = invokeAndWait(made.engine, entry: "account.current")
    XCTAssertFalse(current.isFailure)
    XCTAssertEqual(current.resultJSON, "null", "an expired session reads as NO current account")
    // Never a silent re-login: the once-per-engine bootstrap now refuses
    // typed instead of minting a replacement session.
    let retry = invokeAndWait(made.engine, entry: "account.bootstrap")
    XCTAssertTrue(retry.isFailure)
    XCTAssertEqual(retry.failureCode, "trusted_entry_failed")
  }

  // MARK: - Native request correlation

  func testInvalidPayloadIsRefusedTypedAndDoesNotDisturbLaterCalls() throws {
    let made = try makeEngine(label: "abi-badjson")
    try initializeAndWait(made.engine)
    let refused = invokeAndWait(
      made.engine, entry: "account.bootstrap", payloadJSON: "{not json")
    XCTAssertTrue(refused.isFailure)
    XCTAssertEqual(refused.failureCode, "trusted_payload_invalid")
    // The refusal happens BEFORE the shared host sees anything, so the
    // shared callId authority is undisturbed: the next valid call settles
    // normally through it.
    let settlement = invokeAndWait(made.engine, entry: "account.bootstrap")
    XCTAssertFalse(settlement.isFailure)
    XCTAssertTrue(settlement.callId.hasPrefix("host-"))
    XCTAssertTrue(Self.isUuidV7(try accountId(of: settlement)))
  }

  func testInvalidDeadlineIsRefusedTypedAndSubsequentRequestIsValid() throws {
    let made = try makeEngine(label: "abi-baddeadline")
    try initializeAndWait(made.engine)
    _ = try accountId(of: invokeAndWait(made.engine, entry: "account.bootstrap"))
    let refused = invokeAndWait(made.engine, entry: "account.current", deadlineMs: 0)
    XCTAssertTrue(refused.isFailure)
    XCTAssertEqual(refused.failureCode, "trusted_host_invalid")
    let current = invokeAndWait(made.engine, entry: "account.current")
    XCTAssertFalse(current.isFailure)
  }

  func testConcurrentInvokesMintDistinctTokensAndEachDeliversOnce() throws {
    let made = try makeEngine(label: "abi-tokens")
    try initializeAndWait(made.engine)
    let bootDone = expectation(description: "bootstrap done")
    let currentDone = expectation(description: "current done")
    var failures: [String] = []
    var bootDeliveries = 0
    let bootToken = made.engine.invoke("account.bootstrap", payloadJSON: nil) { settlement in
      if settlement.isFailure { failures.append(settlement.failureCode ?? "?") }
      bootDeliveries += 1
      bootDone.fulfill()
    }
    let currentToken = made.engine.invoke("account.current", payloadJSON: nil) { _ in
      currentDone.fulfill()
    }
    // The native token is the request correlation: distinct per concurrent
    // call, prefixed, and never the shared callId.
    XCTAssertNotEqual(bootToken, currentToken)
    XCTAssertTrue(bootToken.hasPrefix("native-"))
    XCTAssertTrue(currentToken.hasPrefix("native-"))
    wait(for: [bootDone, currentDone], timeout: 20)
    XCTAssertTrue(failures.isEmpty)
    XCTAssertEqual(bootDeliveries, 1, "each accepted call delivers exactly once")
  }

  // MARK: - Lifecycle discipline

  func testSuspendGatesInvocationsUntilResumeRevalidates() throws {
    let made = try makeEngine(label: "abi-suspend")
    try initializeAndWait(made.engine)
    _ = try accountId(of: invokeAndWait(made.engine, entry: "account.bootstrap"))

    let suspended = expectation(description: "suspend")
    var suspendFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.suspend { result in
      if case .failure(let refused) = result { suspendFailure = refused }
      suspended.fulfill()
    }
    wait(for: [suspended], timeout: 20)
    XCTAssertNil(suspendFailure)
    XCTAssertEqual(stateAndWait(made.engine), "suspended")

    // Admission is gated SYNCHRONOUSLY: an invoke right after suspend
    // refuses with the shared vocabulary.
    let gated = invokeAndWait(made.engine, entry: "account.current")
    XCTAssertTrue(gated.isFailure)
    XCTAssertEqual(gated.failureCode, "trusted_admission_suspended")

    let resumed = expectation(description: "resume")
    var resumeFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.resume { result in
      if case .failure(let refused) = result { resumeFailure = refused }
      resumed.fulfill()
    }
    wait(for: [resumed], timeout: 20)
    XCTAssertNil(resumeFailure)
    XCTAssertEqual(stateAndWait(made.engine), "ready")
    let current = invokeAndWait(made.engine, entry: "account.current")
    XCTAssertFalse(current.isFailure)
  }

  func testDrainWaitsForAReallyPendingEntryPromise() throws {
    let made = try makeOwnerQueueEngine(label: "abi-drain")
    try initializeAndWait(made.engine)
    _ = try accountId(of: invokeAndWait(made.engine, entry: "account.bootstrap"))

    // Pre-JSC owner-queue gate (stall repair): the queue is suspended AFTER
    // bootstrap, so the account.current submission below is genuinely
    // PENDING — admitted, not yet started — when drain is submitted, and no
    // callback is ever blocked inside a live JSC evaluation. HONEST claim:
    // because both submissions only start once the gate opens, this proves
    // the settlement-before-drain delivery ORDER over a genuinely pending
    // REAL entry, not specifically non-FIFO barrier mechanics; the drain's
    // promise-AWAITING behavior is separately proven by the
    // unresolved-lifecycle tests below.
    let gate = OwnerQueueGate(queue: made.ownerQueue)
    defer { gate.release() }
    addTeardownBlock { gate.release() } // LIFO: before the disposal teardown
    let currentDone = expectation(description: "current settled")
    let drainDone = expectation(description: "drain completed")
    var currentFailure: String?
    var drainFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.invoke("account.current", payloadJSON: nil) { settlement in
      if settlement.isFailure { currentFailure = settlement.failureCode }
      currentDone.fulfill()
    }
    made.engine.drain { result in
      if case .failure(let refused) = result { drainFailure = refused }
      drainDone.fulfill()
    }
    // Open the gate: the real entry runs, its settlement is delivered
    // BEFORE the drain completes.
    gate.release()
    wait(for: [currentDone, drainDone], timeout: 20, enforceOrder: true)
    XCTAssertNil(currentFailure)
    XCTAssertNil(drainFailure)
  }

  func testCloseAbandonsPendingCallAndRefusesNewWork() throws {
    let made = try makeEngine(label: "abi-close", patch: Self.neverSettlingEntryPatch)
    try initializeAndWait(made.engine)

    let abandoned = expectation(description: "pending call abandoned")
    let closed = expectation(description: "close completed")
    var abandonedFailure: KeeTrustedAbiEngine.Settlement?
    var closeFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.invoke("test.never", payloadJSON: nil, deadlineMs: 60_000) { settlement in
      abandonedFailure = settlement
      abandoned.fulfill()
    }
    made.engine.close { result in
      if case .failure(let refused) = result { closeFailure = refused }
      closed.fulfill()
    }
    wait(for: [abandoned, closed], timeout: 20, enforceOrder: true)
    XCTAssertNil(closeFailure)
    // Truthful abandonment: outcome unknown, never fabricated.
    XCTAssertEqual(abandonedFailure?.failureCode, "trusted_entry_failed")
    XCTAssertTrue(
      abandonedFailure?.failureDetail?.contains("outcome is unknown") ?? false,
      "close must report the pending call's outcome as unknown")
    XCTAssertTrue(made.edge.isClosed)

    // No new work after close, with the shared closed vocabulary.
    let refused = invokeAndWait(made.engine, entry: "account.current")
    XCTAssertTrue(refused.isFailure)
    XCTAssertEqual(refused.failureCode, "trusted_already_closed")
    XCTAssertEqual(stateAndWait(made.engine), "closed")
  }

  func testDeadlineElapsesToHonestHostAbandon() throws {
    let made = try makeEngine(label: "abi-deadline", patch: Self.neverSettlingEntryPatch)
    try initializeAndWait(made.engine)
    let settlement = invokeAndWait(
      made.engine, entry: "test.never", payloadJSON: nil, deadlineMs: 50)
    XCTAssertTrue(settlement.isFailure)
    XCTAssertEqual(settlement.failureCode, "trusted_entry_failed")
    XCTAssertTrue(
      settlement.failureDetail?.contains("deadline elapsed") ?? false,
      "the native deadline timer must abandon the waiter honestly")
  }

  func testPublicCancelByTokenDeliversHonestSuppressedOutcome() throws {
    let made = try makeEngine(label: "abi-publiccancel", patch: Self.neverSettlingEntryPatch)
    try initializeAndWait(made.engine)

    let cancelled = expectation(description: "cancelled completion")
    var settlement: KeeTrustedAbiEngine.Settlement?
    let token = made.engine.invoke("test.never", payloadJSON: nil, deadlineMs: 60_000) {
      outcome in
      settlement = outcome
      cancelled.fulfill()
    }
    let fact = expectation(description: "cancel fact")
    var reported = ""
    made.engine.cancel(token: token) { value in
      reported = value
      fact.fulfill()
    }
    wait(for: [fact, cancelled], timeout: 20)
    // Honest native-local suppression: 'cancelled' fact, trusted_cancelled
    // completion carrying the NATIVE token, outcome explicitly unknown —
    // committed work, if any, is never claimed undone.
    XCTAssertEqual(reported, "cancelled")
    XCTAssertEqual(settlement?.failureCode, "trusted_cancelled")
    XCTAssertEqual(settlement?.callId, token)
    XCTAssertTrue(
      settlement?.failureDetail?.contains("outcome is unknown") ?? false,
      "cancellation must report outcome-unknown honestly")

    // The delivered token is settled: a second cancel says so.
    let factTwo = expectation(description: "cancel fact two")
    var reportedTwo = ""
    made.engine.cancel(token: token) { value in
      reportedTwo = value
      factTwo.fulfill()
    }
    wait(for: [factTwo], timeout: 10)
    XCTAssertEqual(reportedTwo, "already_settled")

    // A token this engine never minted is unknown.
    let factThree = expectation(description: "cancel fact three")
    var reportedThree = ""
    made.engine.cancel(token: "native-424242") { value in
      reportedThree = value
      factThree.fulfill()
    }
    wait(for: [factThree], timeout: 10)
    XCTAssertEqual(reportedThree, "unknown")
  }

  // MARK: - Queued admission, cancel races and native deadlines

  func testLifecycleAdmissionBoundReservesBeforeDispatchAndReleasesOnce() throws {
    let made = try makeOwnerQueueEngine(label: "abi-lifecyclebound")
    // Gate the engine queue OUTSIDE JSC (stall repair): suspended after
    // adoption, before initialize — queued blocks have not STARTED, so the
    // hold cannot leave a native callback inside JSC waiting on the main
    // runloop (the removed SQL-stall hazard).
    let gate = OwnerQueueGate(queue: made.ownerQueue)
    defer { gate.release() }
    addTeardownBlock { gate.release() } // LIFO: before the disposal teardown
    let initialized = expectation(description: "initialize")
    var initFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.initialize { result in
      if case .failure(let refused) = result { initFailure = refused }
      initialized.fulfill()
    }
    // 65 lifecycle submissions while the queue is BLOCKED: initialize
    // already reserved one slot on the caller thread, so drains 0..62 are
    // admitted and drains 63..64 must overflow — also on the caller
    // thread, BEFORE anything is dispatched (the old defect queued all 65
    // native blocks unboundedly).
    var drainDone: [XCTestExpectation] = []
    var overflowCount = 0
    var successCount = 0
    var deliveryCount = 0
    for index in 0..<65 {
      let done = expectation(description: "drain \(index)")
      drainDone.append(done)
      made.engine.drain { result in
        deliveryCount += 1
        switch result {
        case .success:
          successCount += 1
        case .failure(let refused):
          if refused.code == "trusted_call_overflow" { overflowCount += 1 }
        }
        done.fulfill()
      }
    }
    // The two overflow refusals cross while the queue is still blocked —
    // the bound is pre-dispatch, not queue-internal.
    wait(for: [drainDone[63], drainDone[64]], timeout: 10)
    XCTAssertEqual(overflowCount, 2)
    XCTAssertEqual(successCount, 0)
    gate.release()
    wait(for: [initialized], timeout: 20)
    XCTAssertNil(initFailure)
    wait(for: Array(drainDone[0..<63]), timeout: 30)
    XCTAssertEqual(successCount, 63)
    XCTAssertEqual(deliveryCount, 65, "every lifecycle callback fired exactly once")
    // Slot reuse: with every slot released, new lifecycle work is admitted.
    let suspendedDone = expectation(description: "suspend done")
    var suspendFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.suspend { result in
      if case .failure(let refused) = result { suspendFailure = refused }
      suspendedDone.fulfill()
    }
    wait(for: [suspendedDone], timeout: 20)
    XCTAssertNil(suspendFailure)
    let resumedDone = expectation(description: "resume done")
    var resumeFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.resume { result in
      if case .failure(let refused) = result { resumeFailure = refused }
      resumedDone.fulfill()
    }
    wait(for: [resumedDone], timeout: 20)
    XCTAssertNil(resumeFailure)
  }

  func testCancelBeforeQueueStartSkipsSubmissionEntirely() throws {
    let made = try makeOwnerQueueEngine(label: "abi-queuedskip")
    // Gate the engine queue OUTSIDE JSC (stall repair), before initialize.
    let gate = OwnerQueueGate(queue: made.ownerQueue)
    defer { gate.release() }
    addTeardownBlock { gate.release() } // LIFO: before the disposal teardown
    let initialized = expectation(description: "initialize")
    var initFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.initialize { result in
      if case .failure(let refused) = result { initFailure = refused }
      initialized.fulfill()
    }
    let settled = expectation(description: "bootstrap settled")
    var settlement: KeeTrustedAbiEngine.Settlement?
    let token = made.engine.invoke("account.bootstrap", payloadJSON: nil) { outcome in
      settlement = outcome
      settled.fulfill()
    }
    // Cancel while BOTH operations are still queued on the GATED (suspended)
    // owner queue: the atomic mark wins on the caller thread, and the ack
    // arrives while the queue has not started.
    let fact = expectation(description: "cancel fact")
    var reported = ""
    made.engine.cancel(token: token) { value in
      reported = value
      fact.fulfill()
    }
    wait(for: [fact], timeout: 10)
    XCTAssertEqual(reported, "cancelled")
    gate.release()
    wait(for: [initialized, settled], timeout: 20, enforceOrder: true)
    XCTAssertNil(initFailure)
    XCTAssertEqual(settlement?.failureCode, "trusted_cancelled")
    XCTAssertEqual(settlement?.callId, token)
    // ZERO identity SQL executed for the cancelled call: no account exists.
    let current = invokeAndWait(made.engine, entry: "account.current")
    XCTAssertFalse(current.isFailure)
    XCTAssertEqual(current.resultJSON, "null", "the skipped bootstrap executed no identity SQL")
  }

  func testCancelAfterEngineSettlementReturnsAlreadySettledWithOriginalSuccess() throws {
    let made = try makeEngine(label: "abi-settledcancel")
    try initializeAndWait(made.engine)
    let settled = expectation(description: "bootstrap settled")
    var settlement: KeeTrustedAbiEngine.Settlement?
    var deliveries = 0
    let token = made.engine.invoke("account.bootstrap", payloadJSON: nil) { outcome in
      settlement = outcome
      deliveries += 1
      settled.fulfill()
    }
    // Deterministic race window: the engine-queue barriers prove the invoke
    // queue block — including the settlement computed in its microtask
    // drain, which delivers on the QUEUE — has finished, while THIS main
    // thread has not yet processed the completion. (JSC drains microtasks
    // at the native API boundary inside the carrier call; the second
    // barrier is insurance for one extra queue hop.) This is the race the
    // old suppression-set design answered wrongly ('cancelled' after a
    // success, plus a leaked stale mark).
    made.engine.probeBarrierSync()
    made.engine.probeBarrierSync()
    let fact = expectation(description: "cancel fact")
    var reported = ""
    made.engine.cancel(token: token) { value in
      reported = value
      fact.fulfill()
    }
    wait(for: [fact, settled], timeout: 20)
    XCTAssertEqual(
      reported, "already_settled",
      "a settlement computed before cancel must keep its original outcome")
    XCTAssertFalse(settlement?.isFailure ?? true)
    XCTAssertEqual(deliveries, 1, "exactly one outcome callback despite the race")
  }

  func testInvokeDeadlineConsumesQueueWaitAndRefusesWithoutSubmission() throws {
    let mono = FakeMono()
    let made = try makeOwnerQueueEngine(label: "abi-queueddeadline", monotonic: mono)
    // Gate the engine queue OUTSIDE JSC (stall repair), before initialize.
    let gate = OwnerQueueGate(queue: made.ownerQueue)
    defer { gate.release() }
    addTeardownBlock { gate.release() } // LIFO: before the disposal teardown
    let initialized = expectation(description: "initialize")
    var initFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.initialize { result in
      if case .failure(let refused) = result { initFailure = refused }
      initialized.fulfill()
    }
    let settled = expectation(description: "bootstrap settled")
    var settlement: KeeTrustedAbiEngine.Settlement?
    _ = made.engine.invoke("account.bootstrap", payloadJSON: nil, deadlineMs: 100) { outcome in
      settlement = outcome
      settled.fulfill()
    }
    // Advance the monotonic clock PAST the invoke's due date while it is
    // still queued on the gated owner queue: the queue wait must consume
    // the budget (the old behavior reset a fresh full budget).
    mono.advance(by: 5_000)
    gate.release()
    wait(for: [initialized, settled], timeout: 20, enforceOrder: true)
    XCTAssertNil(initFailure, "the 120s lifecycle deadline must not expire at mono=5000")
    XCTAssertTrue(settlement?.isFailure ?? false)
    XCTAssertEqual(settlement?.failureCode, "trusted_entry_failed")
    XCTAssertTrue(
      settlement?.failureDetail?.contains("deadline elapsed") ?? false,
      "the native queue wait must consume the deadline budget")
    // The expired call executed no JS and no identity SQL.
    let current = invokeAndWait(made.engine, entry: "account.current")
    XCTAssertEqual(current.resultJSON, "null", "the expired bootstrap never executed identity SQL")
  }

  /**
   * TEST-ONLY decorator (4C2R2) over the real edge that COUNTS statements —
   * implements the ACTUAL `KeeTrustedSqliteEdge` protocol (the fixture edge
   * class is final, and final-class inheritance would not compile anyway);
   * every member forwards to the wrapped real edge.
   */
  private final class CountingSqliteEdge: KeeTrustedSqliteEdge {
    let underlying: KeeTrustedSqliteEdge
    private let lock = NSLock()
    private(set) var statementCount = 0
    init(underlying: KeeTrustedSqliteEdge) { self.underlying = underlying }
    var path: String { underlying.path }
    var exclusive: Bool { underlying.exclusive }
    var isClosed: Bool { underlying.isClosed }
    private func recordStatement(_ sql: String) {
      // The shared execution pump can issue unrelated SQL between callbacks.
      // Count the real session-list query, and prove the control dispatch reads it.
      guard sql.contains("SELECT s.* FROM sessions s") else { return }
      lock.lock()
      statementCount += 1
      lock.unlock()
    }
    func execute(
      _ sql: String, params: [KeeSqliteDatabase.Value]
    ) throws -> KeeSqliteDatabase.Outcome {
      recordStatement(sql)
      return try underlying.execute(sql, params: params)
    }
    func executeScript(_ sql: String) throws {
      recordStatement(sql)
      try underlying.executeScript(sql)
    }
    func close() throws { try underlying.close() }
  }

  func testNativeBridgeDeadlineConsumedBeforeContextRefusesWithNoDomainWork() throws {
    // The REAL bundle, a real exclusive SQLite edge that COUNTS statements,
    // and the EXISTING manually-advanced `FakeMono`. The engine is
    // initialized and bootstrapped while the clock is stable; then the
    // bridge-context provider advances the monotonic clock ONCE, PAST the
    // invoke's deadline (5 s budget, 6 s advance). The context fetch runs
    // after the due date is captured (the due capture is the FIRST
    // dispatch step) and before the domain handler, so the consumed budget
    // deterministically refuses BEFORE any shared domain invoke — no
    // sleeps and no read-counting clock. A second, non-advancing dispatch
    // is the CONTROL: the same operation succeeds and the SQL counter
    // advances.
    let source = try Self.requireCarrierSource()
    let directory = try keeTestDirectory("abi-bridgedeadline")
    let database = try KeeSqliteDatabase(
      path: directory.appendingPathComponent("trusted.sqlite").path)
    let edge = CountingSqliteEdge(underlying: FixtureSqliteEdge(database: database))
    let mono = FakeMono()
    let clock = FakeClock()
    let engine = KeeTrustedAbiEngine(
      carrierSource: source, patchSource: nil, sqlite: edge,
      clock: { clock.now }, monotonicClock: { mono.now })
    registerDisposal(engine: engine, edge: edge, directory: directory)
    try initializeAndWait(engine)
    _ = invokeAndWait(engine, entry: "account.bootstrap")

    let baselineStatements = edge.statementCount
    let envelope =
      "{\"kind\":\"request\",\"protocol\":{\"major\":1,\"minor\":2},"
      + "\"key\":\"nb-0123456789abcdef\",\"operation\":\"session.list\",\"payload\":null}"

    // Armed context: admissible, and it consumes the WHOLE budget by
    // advancing the monotonic authority once, past the 5 s deadline —
    // exactly the work between due capture and the handler.
    var armClockAdvance = true
    engine.bridgeContextProvider = {
      if armClockAdvance {
        armClockAdvance = false
        mono.advance(by: 6_000)
      }
      return "{\"admissible\":true,\"capabilities\":{\"verified_mobile_runtime\":true}}"
    }

    let refused = invokeAndWait(
      engine, entry: "native.bridge", payloadJSON: envelope, deadlineMs: 5_000)
    // The settlement itself SUCCEEDS (one bounded delivery); its result is
    // the dispatcher's response envelope — a FAILURE envelope, the fixed
    // degradation of the deadline refusal (no synthetic wrapper unwrap:
    // resultJSON IS the dispatcher response).
    XCTAssertFalse(refused.isFailure, "the bridge settlement itself must complete")
    let refusedJSON = try XCTUnwrap(
      refused.resultJSON, "the dispatcher response envelope must be present")
    let refusedData = try XCTUnwrap(refusedJSON.data(using: .utf8))
    let refusedEnvelope = try XCTUnwrap(
      (try? JSONSerialization.jsonObject(with: refusedData)) as? [String: Any],
      "the dispatcher response envelope must parse")
    XCTAssertEqual(
      refusedEnvelope["kind"] as? String, "failure",
      "the dispatcher response must be a failure envelope")
    XCTAssertEqual(
      (refusedEnvelope["failure"] as? [String: Any])?["code"] as? String,
      "mobile_bridge_operation_failed",
      "a consumed deadline must refuse through the dispatcher's fixed failure")
    XCTAssertEqual(
      edge.statementCount, baselineStatements,
      "a consumed deadline must execute no session-list SQL — the refusal happens before "
        + "any shared domain invoke")

    // CONTROL (same fixture, clock advance disabled): the SAME operation
    // through the bridge succeeds and the SQL counter advances — proving
    // the refusal above was the deadline, not a broken route.
    let worked = invokeAndWait(
      engine, entry: "native.bridge", payloadJSON: envelope, deadlineMs: 15_000)
    XCTAssertFalse(worked.isFailure, "the control bridge settlement must complete")
    let workedJSON = try XCTUnwrap(worked.resultJSON)
    let workedData = try XCTUnwrap(workedJSON.data(using: .utf8))
    let workedEnvelope = try XCTUnwrap(
      (try? JSONSerialization.jsonObject(with: workedData)) as? [String: Any],
      "the control dispatcher response must parse")
    XCTAssertEqual(
      workedEnvelope["kind"] as? String, "result",
      "the control dispatch must answer a result envelope")
    XCTAssertGreaterThan(
      edge.statementCount, baselineStatements,
      "the control dispatch must actually read the durable sessions")
  }

  func testUnresolvedLifecyclePromiseCompletesOnlyOnControlledRelease() throws {
    let made = try makeEngine(label: "abi-hangdrain", patch: Self.drainHangPatch)
    try initializeAndWait(made.engine)

    // The ACTUAL drain callback fulfills this expectation when it fires; it
    // is inverted, so an early (pre-release) completion FAILS the test —
    // the detection is the real callback, never an unused expectation.
    let early = expectation(description: "drain must not complete before release")
    early.isInverted = true
    let drainDone = expectation(description: "drain completed")
    var drainFailure: KeeTrustedAbiEngine.LifecycleFailure?
    var deliveries = 0
    made.engine.drain { result in
      if case .failure(let refused) = result { drainFailure = refused }
      deliveries += 1
      early.fulfill()
      drainDone.fulfill()
    }
    // Engine-queue barrier: the drain's queue block has run, so the JS
    // promise is genuinely pending AND the queue is free behind it — the
    // completion can only come from the promise, not a queue backlog.
    made.engine.probeBarrierSync()
    wait(for: [early], timeout: 1.0)
    XCTAssertEqual(deliveries, 0, "no completion may fire before the control release")
    // The release probe both proves the control exists (a function) and
    // releases it on the engine queue; the completion must follow.
    let released = expectation(description: "control released")
    var releasedOk = false
    made.engine.probeInvokeTestControl { ok in
      releasedOk = ok
      released.fulfill()
    }
    wait(for: [drainDone, released], timeout: 10)
    XCTAssertTrue(releasedOk, "the fixture control must exist and be callable")
    XCTAssertNil(drainFailure, "the released drain must complete successfully")
    XCTAssertEqual(deliveries, 1, "exactly one lifecycle callback")
  }

  func testUnresolvedLifecyclePromiseTimesOutHonestlyWithoutClaimingClose() throws {
    let made = try makeEngine(
      label: "abi-hangdrain-timeout", patch: Self.drainHangPatch, lifecycleDeadlineMs: 400)
    try initializeAndWait(made.engine)

    let timedOut = expectation(description: "drain deadline refusal")
    var failure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.drain { result in
      if case .failure(let refused) = result { failure = refused }
      timedOut.fulfill()
    }
    wait(for: [timedOut], timeout: 10)
    XCTAssertEqual(failure?.code, "trusted_entry_failed")
    XCTAssertTrue(
      failure?.detail.contains("outcome is unknown") ?? false,
      "the deadline must report the lifecycle outcome as unknown")
    // The timeout never claims the engine closed or stopped.
    XCTAssertFalse(made.edge.isClosed)
    XCTAssertEqual(stateAndWait(made.engine), "ready")
    // Cleanup honesty: release the hung control so the shared host's
    // serialized chain can advance (the late lifecycle delivery finds no
    // waiter and is discarded); the disposal close then proceeds normally.
    let released = expectation(description: "control released for cleanup")
    var releasedOk = false
    made.engine.probeInvokeTestControl { ok in
      releasedOk = ok
      released.fulfill()
    }
    wait(for: [released], timeout: 10)
    XCTAssertTrue(releasedOk)
  }

  // MARK: - Deterministic failure fixtures

  func testFailedInitializeReleasesDatabaseFailClosed() throws {
    let made = try makeEngine(label: "abi-initfail")
    made.edge.failNextStatementOnce = true
    let initialized = expectation(description: "initialize fails")
    var refusal: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.initialize { result in
      if case .failure(let refused) = result { refusal = refused }
      initialized.fulfill()
    }
    wait(for: [initialized], timeout: 20)
    XCTAssertEqual(refusal?.code, "trusted_facility_invalid")
    // Fail-closed takeover: every acquired resource was released.
    XCTAssertTrue(made.edge.isClosed, "a failed initialize must release the database")
  }

  func testFailedInitializeRetainedBindingIsReleasedByExplicitCloseRetry() throws {
    let made = try makeEngine(label: "abi-retained")
    // The initialize statement fails AND the first THREE raw release
    // attempts fail. The exact real open-failure path (TRUSTED-ABI.md and
    // the trusted-entries source): a failing initialize statement makes the
    // entries' fail-closed cleanup attempt the release TWICE — first the
    // opened driver's own close (the driver.open cleanup), then the
    // entries' raw-binding retry — so attempts 1 and 2 are consumed inside
    // initialize. Attempt 3 fails inside the FIRST explicit close (the
    // retained binding's release, surfaced as a typed retryable failure
    // with the binding honestly still open); attempt 4 succeeds on the
    // explicit retry.
    made.edge.failNextStatementOnce = true
    made.edge.failCloseCount = 3

    let initialized = expectation(description: "initialize fails, release fails")
    var refusal: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.initialize { result in
      if case .failure(let refused) = result { refusal = refused }
      initialized.fulfill()
    }
    wait(for: [initialized], timeout: 20)
    XCTAssertEqual(refusal?.code, "trusted_facility_invalid")
    // The retained raw binding stays honestly OPEN (never a fake success),
    // after exactly the two shared cleanup attempts (driver close, then the
    // entries' raw-binding retry).
    XCTAssertFalse(made.edge.isClosed)
    XCTAssertEqual(
      made.edge.closeAttemptCount, 2,
      "initialize's fail-closed cleanup attempts the release exactly twice: driver close, then the raw-binding retry")

    let firstClose = expectation(description: "close fails, retryable")
    var firstFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.close { result in
      if case .failure(let refused) = result { firstFailure = refused }
      firstClose.fulfill()
    }
    wait(for: [firstClose], timeout: 20)
    XCTAssertEqual(firstFailure?.code, "trusted_facility_invalid")
    XCTAssertFalse(made.edge.isClosed, "a failed raw release keeps the binding open")
    XCTAssertEqual(made.edge.closeAttemptCount, 3)

    // The explicit retry releases the retained binding for real.
    let retryClose = expectation(description: "close retry releases the binding")
    var retryFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.close { result in
      if case .failure(let refused) = result { retryFailure = refused }
      retryClose.fulfill()
    }
    wait(for: [retryClose], timeout: 20)
    XCTAssertNil(retryFailure)
    XCTAssertTrue(made.edge.isClosed, "close success requires the raw binding released")
    XCTAssertEqual(made.edge.closeAttemptCount, 4)
    XCTAssertEqual(stateAndWait(made.engine), "closed")
  }

  func testFailedCloseStaysRetryableWithHonestFacts() throws {
    let made = try makeEngine(label: "abi-closefail")
    try initializeAndWait(made.engine)
    _ = try accountId(of: invokeAndWait(made.engine, entry: "account.bootstrap"))

    made.edge.failCloseCount = 1
    let firstClose = expectation(description: "close fails")
    var firstFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.close { result in
      if case .failure(let refused) = result { firstFailure = refused }
      firstClose.fulfill()
    }
    wait(for: [firstClose], timeout: 20)
    XCTAssertEqual(firstFailure?.code, "trusted_facility_invalid")
    // Honest facts: the release failed, so the database is STILL OPEN and
    // the engine asserts close_failed (retryable, never fake-closed).
    XCTAssertFalse(made.edge.isClosed)
    XCTAssertEqual(stateAndWait(made.engine), "close_failed")

    let retryClose = expectation(description: "close retry succeeds")
    var retryFailure: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.close { result in
      if case .failure(let refused) = result { retryFailure = refused }
      retryClose.fulfill()
    }
    wait(for: [retryClose], timeout: 20)
    XCTAssertNil(retryFailure)
    XCTAssertTrue(made.edge.isClosed)
    XCTAssertEqual(stateAndWait(made.engine), "closed")
  }

  func testMalformedOrIncompatibleBundlesAreRefusedBeforeInstall() throws {
    let cases: [(label: String, patch: String, code: String)] = [
      (
        "no global",
        Self.adoptionRefusalPatch(body: "delete globalThis.keecoTrusted;"),
        "trusted_bundle_invalid"
      ),
      (
        "future major",
        Self.adoptionRefusalPatch(
          body: "globalThis.keecoTrusted = Object.assign({}, b, { abiVersion: '2.0' });"),
        "trusted_abi_incompatible"
      ),
      (
        "malformed version",
        Self.adoptionRefusalPatch(
          body: "globalThis.keecoTrusted = Object.assign({}, b, { abiVersion: '1.x' });"),
        "trusted_abi_incompatible"
      ),
      (
        "half engine surface",
        Self.adoptionRefusalPatch(
          body:
            """
            var realInstall = b.install;
            globalThis.keecoTrusted = Object.assign({}, b, {
              install: function (host) {
                var engine = realInstall(host);
                var half = {};
                for (var key in engine) {
                  if (Object.prototype.hasOwnProperty.call(engine, key) && key !== 'drain') {
                    half[key] = engine[key];
                  }
                }
                return half;
              }
            });
            """),
        "trusted_bundle_invalid"
      ),
    ]
    for testCase in cases {
      // Intentionally negative: adoption MUST be refused, asserted below
      // with the exact expected code.
      let made = try makeEngine(
        label: "abi-refuse-\(testCase.label)", patch: testCase.patch,
        requireAdoption: false)
      guard case .refused(let code, _) = made.engine.adoption else {
        XCTFail("fixture '\(testCase.label)' was not refused")
        continue
      }
      XCTAssertEqual(code, testCase.code, "fixture '\(testCase.label)'")
    }
  }

  func testEmptyCarrierArtifactIsRefused() throws {
    let directory = try keeTestDirectory("abi-empty")
    let database = try KeeSqliteDatabase(
      path: directory.appendingPathComponent("trusted.sqlite").path)
    let edge = FixtureSqliteEdge(database: database)
    let engine = KeeTrustedAbiEngine(
      carrierSource: "", sqlite: edge, clock: { Date().timeIntervalSince1970 * 1000 })
    registerDisposal(engine: engine, edge: edge, directory: directory)
    guard case .refused(let code, _) = engine.adoption else {
      return XCTFail("an empty artifact must be refused")
    }
    XCTAssertEqual(code, "carrier_absent")
  }

  // MARK: - Redaction (no raw exception transport)

  func testHostRefusalsNeverTransportBundleProvidedText() throws {
    // A malicious abiVersion VALUE (read through a getter) must not reach
    // the native refusal reason: the shared host's own message
    // interpolates bundle.abiVersion, so the carrier substitutes fixed
    // reasons.
    let malicious = Self.adoptionRefusalPatch(
      body: """
      globalThis.keecoTrusted = {
        get abiVersion() { return '2.0-CARRIER-SECRET-MARKER'; },
        install: b.install
      };
      """)
    // Intentionally negative: adoption MUST be refused here.
    let made = try makeEngine(
      label: "abi-malicious-abi", patch: malicious, requireAdoption: false)
    guard case .refused(let code, let reason) = made.engine.adoption else {
      return XCTFail("a future-major bundle must be refused")
    }
    XCTAssertEqual(code, "trusted_abi_incompatible")
    XCTAssertFalse(reason.contains("CARRIER-SECRET-MARKER"), "bundle text must not cross")
    XCTAssertFalse(reason.contains("2.0"), "the advertised version value must not cross")
  }

  func testLifecycleRejectionsNeverTransportArbitraryErrorText() throws {
    // A lifecycle rejection carrying arbitrary error text (name/code/detail
    // markers) crosses as a closed code + generic fixed detail only.
    let leaky = """
    (function () {
      var real = globalThis.keecoTrusted;
      var realInstall = real.install;
      globalThis.keecoTrusted = {
        abiVersion: real.abiVersion,
        utf8: real.utf8,
        install: function (host) {
          var engine = realInstall(host);
          return {
            abi: engine.abi,
            state: function () { return engine.state(); },
            initialize: function (payload) {
              return Promise.reject(Object.assign(new Error('SECRET-INIT-MESSAGE'), {
                name: 'TrustedEntryFailure',
                code: 'trusted_facility_invalid',
                detail: 'SECRET-INIT-DETAIL'
              }));
            },
            invoke: function (entry, payload, callId) { return engine.invoke(entry, payload, callId); },
            cancel: function (callId) { return engine.cancel(callId); },
            drain: function () { return engine.drain(); },
            suspend: function () { return engine.suspend(); },
            resume: function () { return engine.resume(); },
            close: function () { return engine.close(); }
          };
        }
      };
    })();
    """
    let made = try makeEngine(label: "abi-malicious-lifecycle", patch: leaky)
    let initialized = expectation(description: "initialize rejected")
    var refusal: KeeTrustedAbiEngine.LifecycleFailure?
    made.engine.initialize { result in
      if case .failure(let refused) = result { refusal = refused }
      initialized.fulfill()
    }
    wait(for: [initialized], timeout: 20)
    XCTAssertEqual(refusal?.code, "trusted_entry_failed")
    XCTAssertEqual(refusal?.detail, "the operation failed")
    XCTAssertFalse(refusal?.detail.contains("SECRET") ?? true)
  }

  // MARK: - Crypto facility boundary

  func testSha256KnownVectorsAndUtf8BoundaryThroughSharedEncoder() throws {
    let made = try makeEngine(label: "abi-sha")
    try initializeAndWait(made.engine)

    let known = expectation(description: "sha abc")
    let empty = expectation(description: "sha empty")
    let multibyte = expectation(description: "sha multibyte")
    let surrogate = expectation(description: "sha lone surrogate")
    let utf8 = expectation(description: "utf8 lone surrogate")
    var shaAbc = ""
    var shaEmpty = ""
    var shaMultibyte = ""
    var shaSurrogate = ""
    var utf8Bytes: [UInt8]? = nil
    made.engine.probeSha256Hex("abc") { shaAbc = $0 ?? ""; known.fulfill() }
    made.engine.probeSha256Hex("") { shaEmpty = $0 ?? ""; empty.fulfill() }
    made.engine.probeSha256Hex("héllo") { shaMultibyte = $0 ?? ""; multibyte.fulfill() }
    // "x", lone high surrogate, "y" — built from code units because a lone
    // surrogate is not a valid Swift scalar.
    made.engine.probeSha256HexCodeUnits([0x78, 0xD800, 0x79]) {
      shaSurrogate = $0 ?? ""
      surrogate.fulfill()
    }
    made.engine.probeUtf8CodeUnits([0x78, 0xD800, 0x79]) {
      utf8Bytes = $0
      utf8.fulfill()
    }
    wait(for: [known, empty, multibyte, surrogate, utf8], timeout: 20)

    XCTAssertEqual(
      shaAbc, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
    XCTAssertEqual(
      shaEmpty, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
    // Multibyte through the realm's SHARED encoder must equal the native
    // CryptoKit digest of the same UTF-8 bytes.
    XCTAssertEqual(
      shaMultibyte, KeeTrustedCrypto.sha256Hex(bytes: Array("héllo".utf8)))
    // WHATWG: a lone surrogate encodes as U+FFFD (EF BF BD), byte-exact at
    // the digest boundary.
    XCTAssertEqual(utf8Bytes, [0x78, 0xEF, 0xBF, 0xBD, 0x79])
    XCTAssertEqual(shaSurrogate, KeeTrustedCrypto.sha256Hex(bytes: [0x78, 0xEF, 0xBF, 0xBD, 0x79]))
  }

  func testGetRandomValuesMutatesInPlaceAndReturnsSameObject() throws {
    let made = try makeEngine(label: "abi-random")
    try initializeAndWait(made.engine)

    let first = expectation(description: "random one")
    let second = expectation(description: "random two")
    let oversized = expectation(description: "random oversized")
    var runOne: (Bool, [UInt8]?, String?) = (false, nil, nil)
    var runTwo: (Bool, [UInt8]?, String?) = (false, nil, nil)
    var runOversized: (Bool, [UInt8]?, String?) = (false, nil, nil)
    made.engine.probeGetRandomValues(count: 32) {
      runOne = ($0, $1, $2)
      first.fulfill()
    }
    made.engine.probeGetRandomValues(count: 32) {
      runTwo = ($0, $1, $2)
      second.fulfill()
    }
    // WebCrypto's bound: 65537 must throw (fixed redacted detail), never
    // fall back to anything weaker.
    made.engine.probeGetRandomValues(count: 65_537) {
      runOversized = ($0, $1, $2)
      oversized.fulfill()
    }
    wait(for: [first, second, oversized], timeout: 20)

    XCTAssertTrue(runOne.0, "getRandomValues must return the SAME object")
    XCTAssertNil(runOne.2)
    XCTAssertEqual(runOne.1?.count, 32)
    XCTAssertNotEqual(runOne.1, [UInt8](repeating: 0, count: 32), "bytes were filled in place")
    XCTAssertTrue(runTwo.0)
    XCTAssertNil(runTwo.2)
    XCTAssertNotEqual(runOne.1, runTwo.1, "the CSPRNG must not repeat")

    XCTAssertFalse(runOversized.0)
    XCTAssertNil(runOversized.1)
    XCTAssertEqual(runOversized.2, "crypto_unavailable")
  }

  // MARK: - SQLite facility boundary (exact shared execute shape)

  func testSqliteExecuteBindsTypedArraySubviewsExactly() throws {
    let made = try makeEngine(label: "abi-blob")
    try initializeAndWait(made.engine)
    try made.edge.underlying.executeScript(
      "CREATE TABLE probe (id INTEGER PRIMARY KEY, data BLOB);")

    let insert = expectation(description: "insert subview")
    let select = expectation(description: "select blob")
    var insertResult: Result<KeeTrustedAbiEngine.ProbeOutcome, KeeTrustedAbiEngine.ProbeFailure>?
    var selectResult: Result<KeeTrustedAbiEngine.ProbeOutcome, KeeTrustedAbiEngine.ProbeFailure>?
    // Bind a VIEW (subarray) of a longer array: only the view's own bytes
    // (from offset 3) may cross — the byteOffset rigor case.
    made.engine.probeExecute(
      sql: "INSERT INTO probe (id, data) VALUES (?, ?)",
      params: [.integer(1), .blobSubview(bytes: [0, 1, 2, 3, 4, 5, 6, 7], cut: 3)]
    ) {
      insertResult = $0
      insert.fulfill()
    }
    made.engine.probeExecute(
      sql: "SELECT data FROM probe WHERE id = ?",
      params: [.integer(1)]
    ) {
      selectResult = $0
      select.fulfill()
    }
    wait(for: [insert, select], timeout: 20)

    guard case .success(let inserted) = insertResult else {
      return XCTFail("probe insert failed: \(String(describing: insertResult))")
    }
    XCTAssertEqual(inserted.read, false)
    XCTAssertEqual(inserted.changes, 1)
    XCTAssertFalse(inserted.hasLegacyOkMember, "the old {ok:…} shape never crosses")

    guard case .success(let selected) = selectResult else {
      return XCTFail("probe select failed: \(String(describing: selectResult))")
    }
    XCTAssertTrue(selected.read)
    XCTAssertEqual(selected.rows.count, 1)
    XCTAssertEqual(selected.rows.first?["data"], .blob(Data([3, 4, 5, 6, 7])))
    XCTAssertFalse(selected.hasLegacyOkMember)
  }

  func testSqliteTextRoundtripNormalizesLoneSurrogate() throws {
    let made = try makeEngine(label: "abi-text")
    try initializeAndWait(made.engine)
    try made.edge.underlying.executeScript(
      "CREATE TABLE probe (id INTEGER PRIMARY KEY, note TEXT);")

    let plain = expectation(description: "roundtrip plain")
    let surrogate = expectation(description: "roundtrip surrogate")
    var plainResult: Result<KeeTrustedAbiEngine.ProbeOutcome, KeeTrustedAbiEngine.ProbeFailure>?
    var surrogateResult: Result<KeeTrustedAbiEngine.ProbeOutcome, KeeTrustedAbiEngine.ProbeFailure>?
    made.engine.probeExecute(
      sql: "SELECT ? AS note",
      params: [.text("héllo")]
    ) {
      plainResult = $0
      plain.fulfill()
    }
    // "a", lone high surrogate, "b": WHATWG UTF-8 stores U+FFFD, so the
    // value that comes back is the REPLACEMENT text, honestly.
    made.engine.probeExecute(
      sql: "SELECT ? AS note",
      params: [.textCodeUnits([0x61, 0xD800, 0x62])]
    ) {
      surrogateResult = $0
      surrogate.fulfill()
    }
    wait(for: [plain, surrogate], timeout: 20)

    guard case .success(let plainOutcome) = plainResult else {
      return XCTFail("plain text probe failed")
    }
    XCTAssertEqual(plainOutcome.rows.first?["note"], .text("héllo"))

    guard case .success(let surrogateOutcome) = surrogateResult else {
      return XCTFail("surrogate text probe failed")
    }
    XCTAssertEqual(surrogateOutcome.rows.first?["note"], .text("a\u{FFFD}b"))
  }
}
