import XCTest
@testable import App

/**
 * Engine tests run the REAL native edges (a temp SQLite file, a temp private
 * directory, the fake keychain backend) behind a fixture trusted bundle, on
 * the engine's own serial queue — the same discipline production uses. The
 * fixture is fixture *bundle code* standing in for the future shared
 * portable core; the native side is not stubbed anywhere.
 */
final class KeeTrustedEngineTests: XCTestCase {
  private var queue: DispatchQueue!
  private var directory: URL!
  private var engines: [KeeTrustedEngine] = []
  private var databases: [KeeSqliteDatabase] = []

  private static let fixture = """
    globalThis.__KEECO_TRUSTED_ABI__ = 1;
    globalThis.keeco = {
      entries: {
        echo: function (input) { return input; },
        sql: function (input) {
          // The shared core's adapter owns the TS→JS value mapping: plain
          // arrays from JSON become Uint8Array before crossing the binding.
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
    // JSON transport: the native binding returns Uint8Array (JSON.stringify
    // would emit a numeric-key object, not an array), so the fixture maps
    // each blob cell through an explicit Array.from.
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

  override func setUp() {
    queue = DispatchQueue(label: "co.keeco.tests.engine")
    directory = try? keeTestDirectory("engine")
  }

  override func tearDown() {
    // Explicit close on the owning queue FIRST (breaks the JSC context
    // cycles), then the databases (releases the owner-registry entries), so
    // the next test can open fresh fixtures.
    queue.sync {
      for engine in engines { engine.close() }
    }
    for database in databases { database.close() }
    engines = []
    databases = []
    queue = nil
    if let directory {
      try? FileManager.default.removeItem(at: directory)
    }
    super.tearDown()
  }

  private func makeEngine(
    source: String? = KeeTrustedEngineTests.fixture
  ) throws -> (KeeTrustedEngine, KeeSqliteDatabase, KeePrivateFileStore) {
    let database = try KeeSqliteDatabase(path: directory.appendingPathComponent("engine.sqlite").path)
    let files = try KeePrivateFileStore(rootDirectory: directory.appendingPathComponent("Files"))
    // Engine construction happens ON its serial queue, like production.
    let engine = try queue.sync {
      try KeeTrustedEngine(
        queue: queue,
        bundleSource: source,
        sqlite: database,
        secure: KeeKeychainStore(backend: FakeKeychainBackend(), service: "test.service"),
        files: files
      )
    }
    engines.append(engine)
    databases.append(database)
    return (engine, database, files)
  }

  private func invokeJSON(_ engine: KeeTrustedEngine, _ entry: String, _ json: String) throws -> Any {
    let text = try queue.sync { try engine.invoke(entry, argumentsJSON: json) }
    guard let text else {
      struct UndefinedResult: Error {}
      throw UndefinedResult()
    }
    return try JSONSerialization.jsonObject(with: Data(text.utf8))
  }

  func testMissingBundleLeavesEngineHonestlyUnavailable() throws {
    let (engine, _, _) = try makeEngine(source: nil)
    try queue.sync {
      XCTAssertEqual(engine.status, .unavailableNoBundle)
      XCTAssertThrowsError(try engine.invoke("echo", argumentsJSON: "1")) { error in
        XCTAssertEqual(hostErrorCode(error), .runtimeUnavailable)
      }
    }
  }

  func testAbiMismatchRefusesBindingsEntirely() throws {
    let mismatched = "globalThis.__KEECO_TRUSTED_ABI__ = 2; globalThis.keeco = { entries: {} };"
    let (engine, _, _) = try makeEngine(source: mismatched)
    try queue.sync {
      XCTAssertEqual(engine.status, .unavailableAbiMismatch)
      XCTAssertEqual(engine.bundleAbiVersion, 2)
      XCTAssertThrowsError(try engine.invoke("echo", argumentsJSON: "1")) { error in
        XCTAssertEqual(hostErrorCode(error), .runtimeUnavailable)
      }
    }
  }

  func testBundleWithoutAbiMarkerIsAnEngineFailure() throws {
    let unmarked = "globalThis.keeco = { entries: { echo: function (a) { return a; } } };"
    let (engine, _, _) = try makeEngine(source: unmarked)
    try queue.sync {
      XCTAssertEqual(engine.status, .unavailableEngineFailure)
    }
  }

  func testReadyEngineExposesNativeBindingsOnlyAfterMarker() throws {
    let (engine, _, _) = try makeEngine()
    try queue.sync {
      XCTAssertEqual(engine.status, .ready)
      let nativeReady = try engine.invoke("native-ready", argumentsJSON: "")
      XCTAssertEqual(nativeReady, "true")
    }
  }

  func testSqliteRoundTripThroughTheTrustedBinding() throws {
    let (engine, database, _) = try makeEngine()
    _ = try invokeJSON(engine, "script", #"{"sql":"CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, data BLOB)"}"#)
    let insert = try invokeJSON(
      engine, "sql",
      #"{"sql":"INSERT INTO t (id, name, data) VALUES (?, ?, ?)","params":[3,"three",[1,2,3]]}"#
    ) as! [String: Any]
    XCTAssertEqual(insert["ok"] as? Bool, true)
    XCTAssertEqual(insert["read"] as? Bool, false)
    XCTAssertEqual(insert["changes"] as? Int, 1)

    let select = try invokeJSON(
      engine, "sql", #"{"sql":"SELECT id, name, data FROM t WHERE id = ?","params":[3]}"#
    ) as! [String: Any]
    XCTAssertEqual(select["ok"] as? Bool, true)
    XCTAssertEqual(select["read"] as? Bool, true)
    let rows = select["rows"] as! [[String: Any]]
    XCTAssertEqual(rows[0]["name"] as? String, "three")
    XCTAssertEqual(rows[0]["data"] as? [Int], [1, 2, 3]) // BLOB via explicit Array.from transport
    _ = database // the same owner handle the engine bound
  }

  func testUint8ArraySubviewBindsItsOwnBytes() throws {
    // [1,2,3].subarray(1) is a VIEW with byteOffset 1: the engine must copy
    // the view's own bytes [2,3], not the whole backing buffer.
    let (engine, _, _) = try makeEngine()
    let outcome = try invokeJSON(engine, "subview", "{}") as! [String: Any]
    XCTAssertEqual(outcome["ok"] as? Bool, true)
    let rows = outcome["rows"] as! [[String: Any]]
    XCTAssertEqual(rows[0]["data"] as? [Int], [2, 3])
  }

  func testZeroLengthUint8ArrayStaysAnEmptyBlob() throws {
    let (engine, _, _) = try makeEngine()
    let outcome = try invokeJSON(engine, "empty-blob", "{}") as! [String: Any]
    XCTAssertEqual(outcome["ok"] as? Bool, true)
    let rows = outcome["rows"] as! [[String: Any]]
    XCTAssertEqual(rows[0]["data"] as? [Int], [])
    XCTAssertEqual(rows[0]["kind"] as? String, "blob")
    XCTAssertEqual(rows[0]["n"] as? Int, 0)
  }

  func testBlobCellsCrossOutAsRealUint8ArrayObjects() throws {
    // Copy-out pinned directly (see fixture): real Uint8Array cells, exact
    // bytes, empty included — never null.
    let (engine, _, _) = try makeEngine()
    let outcome = try invokeJSON(engine, "blob-out", "{}") as! [String: Any]
    XCTAssertEqual(outcome["ok"] as? Bool, true)
    XCTAssertEqual(outcome["emptyIsView"] as? Bool, true)
    XCTAssertEqual(outcome["emptyLength"] as? Int, 0)
    XCTAssertEqual(outcome["fullIsView"] as? Bool, true)
    XCTAssertEqual(outcome["fullBytes"] as? [Int], [7, 8])
  }

  func testOutOfRangeIntegerReachesJSAsTheR22Token() throws {
    let (engine, _, _) = try makeEngine()
    _ = try invokeJSON(engine, "script", #"{"sql":"CREATE TABLE t (v INTEGER)"}"#)
    // 2^53 is integral but beyond ±(2^53 − 1): the INSERT parameter itself
    // is refused with the R22 token — never downgraded to a REAL round-trip.
    let outcome = try invokeJSON(
      engine, "sql",
      #"{"sql":"INSERT INTO t (v) VALUES (?)","params":[9007199254740992]}"#
    ) as! [String: Any]
    XCTAssertEqual(outcome["ok"] as? Bool, false)
    XCTAssertEqual(outcome["code"] as? String, "sqlite_integer_out_of_range")
    // And nothing was written.
    let read = try invokeJSON(engine, "sql", #"{"sql":"SELECT COUNT(*) AS n FROM t","params":[]}"#) as! [String: Any]
    XCTAssertEqual(read["ok"] as? Bool, true)
    XCTAssertEqual((read["rows"] as? [[String: Any]])?.first?["n"] as? Int, 0)
  }

  func testBindCountMismatchReachesJSAsAnExplicitToken() throws {
    let (engine, _, _) = try makeEngine()
    _ = try invokeJSON(engine, "script", #"{"sql":"CREATE TABLE t (a, b)"}"#)
    let outcome = try invokeJSON(
      engine, "sql", #"{"sql":"INSERT INTO t VALUES (?, ?)","params":[1]}"#
    ) as! [String: Any]
    XCTAssertEqual(outcome["ok"] as? Bool, false)
    XCTAssertEqual(outcome["code"] as? String, "sqlite_bind_count_mismatch")
  }

  func testSecureStorageAbsenceCrossesAsNullNotError() throws {
    let (engine, _, _) = try makeEngine()
    let miss = try invokeJSON(
      engine, "secure", #"{"op":"get","key":"keeco.device-credential"}"#
    ) as! [String: Any]
    XCTAssertEqual(miss["ok"] as? Bool, true)
    XCTAssertTrue(miss["value"] is NSNull)

    _ = try invokeJSON(
      engine, "secure", #"{"op":"set","key":"keeco.device-credential","value":"credential-one"}"#
    )
    let hit = try invokeJSON(
      engine, "secure", #"{"op":"get","key":"keeco.device-credential"}"#
    ) as! [String: Any]
    XCTAssertEqual(hit["value"] as? String, "credential-one")
  }

  func testPrivateFilesRoundTripThroughTheTrustedBinding() throws {
    let (engine, _, files) = try makeEngine()
    _ = try invokeJSON(engine, "file", #"{"op":"write","name":"draft.cache","contents":"cached"}"#)
    let read = try invokeJSON(engine, "file", #"{"op":"read","name":"draft.cache"}"#) as! [String: Any]
    XCTAssertEqual(read["contents"] as? String, "cached")
    XCTAssertEqual(try files.listNames(), ["draft.cache"])
    // Escape attempts through the binding are the name grammar's to refuse.
    let escape = try invokeJSON(engine, "file", #"{"op":"read","name":"../escape"}"#) as! [String: Any]
    XCTAssertEqual(escape["ok"] as? Bool, false)
    XCTAssertEqual(escape["code"] as? String, "private_file_invalid_name")
  }

  func testInvokeRefusesUnknownEntriesAndInvalidJSON() throws {
    let (engine, _, _) = try makeEngine()
    try queue.sync {
      XCTAssertThrowsError(try engine.invoke("nope", argumentsJSON: "{}")) { error in
        XCTAssertEqual(hostErrorCode(error), .engineInvocationFailed)
      }
      XCTAssertThrowsError(try engine.invoke("echo", argumentsJSON: "{not json")) { error in
        XCTAssertEqual(hostErrorCode(error), .engineArgumentsInvalid)
      }
      XCTAssertThrowsError(try engine.invoke("Bad Name", argumentsJSON: "{}")) { error in
        XCTAssertEqual(hostErrorCode(error), .engineArgumentsInvalid)
      }
    }
  }

  func testEchoEntryRoundTripsOneJSONArgument() throws {
    let (engine, _, _) = try makeEngine()
    let result = try invokeJSON(engine, "echo", #"{"kind":"check","n":42}"#) as! [String: Any]
    XCTAssertEqual(result["kind"] as? String, "check")
    XCTAssertEqual(result["n"] as? Int, 42)
  }

  // MARK: Phase-2 review findings

  func testFractionalAbiMarkerIsAMismatchNotARoundingToOne() throws {
    let fractional = "globalThis.__KEECO_TRUSTED_ABI__ = 1.5; globalThis.keeco = { entries: {} };"
    let (engine, _, _) = try makeEngine(source: fractional)
    try queue.sync {
      XCTAssertEqual(engine.status, .unavailableAbiMismatch)
      XCTAssertNil(engine.bundleAbiVersion)
      XCTAssertThrowsError(try engine.invoke("echo", argumentsJSON: "{}")) { error in
        XCTAssertEqual(hostErrorCode(error), .runtimeUnavailable)
      }
    }
  }

  func testBundleWithoutEntriesTableIsNeverReady() throws {
    let entriesless = "globalThis.__KEECO_TRUSTED_ABI__ = 1;"
    let (engine, _, _) = try makeEngine(source: entriesless)
    try queue.sync {
      XCTAssertEqual(engine.status, .unavailableEngineFailure)
    }
  }

  func testInheritedEntriesAreRefused() throws {
    let (engine, _, _) = try makeEngine()
    // "constructor" matches the entry-name grammar but is only inherited
    // from Object.prototype in the fixture's entries object.
    try queue.sync {
      XCTAssertThrowsError(try engine.invoke("constructor", argumentsJSON: "{}")) { error in
        XCTAssertEqual(hostErrorCode(error), .engineInvocationFailed)
      }
    }
  }

  func testNonCallableEntryIsRefused() throws {
    // The phase-2d SEGFAULT site: a primitive entry value must be a typed
    // refusal — its raw JSValueRef must never reach JSObjectIsFunction.
    let (engine, _, _) = try makeEngine()
    try queue.sync {
      XCTAssertThrowsError(try engine.invoke("not-a-function", argumentsJSON: "{}")) { error in
        XCTAssertEqual(hostErrorCode(error), .engineInvocationFailed)
      }
    }
  }

  func testThenableResultIsRefusedNotStringifiedAsSuccess() throws {
    let (engine, _, _) = try makeEngine()
    try queue.sync {
      XCTAssertThrowsError(try engine.invoke("thenable", argumentsJSON: "{}")) { error in
        XCTAssertEqual(hostErrorCode(error), .engineAsyncUnsupported)
      }
    }
  }

  func testPrimitiveThenValueIsAnOrdinaryResultNotAThenable() throws {
    // A PRIMITIVE `then` (42) is not a thenable: the object is an ordinary
    // serializable result, and its raw JSValueRef must never reach the
    // object-typed C API either.
    let (engine, _, _) = try makeEngine()
    let outcome = try invokeJSON(engine, "primitive-then", "{}") as! [String: Any]
    XCTAssertEqual(outcome["name"] as? String, "value")
    XCTAssertEqual(outcome["then"] as? Int, 42)
  }

  func testPlainObjectResultRoundTripsFully() throws {
    let (engine, _, _) = try makeEngine()
    let outcome = try invokeJSON(engine, "plain-object", "{}") as! [String: Any]
    XCTAssertEqual(outcome["ok"] as? Bool, true)
    XCTAssertEqual(outcome["list"] as? [Int], [1, 2])
    let nested = outcome["nested"] as? [String: Any]
    XCTAssertEqual(nested?["x"] as? String, "y")
  }

  func testThrowingThenGetterIsAFailureNotFalseSuccess() throws {
    let (engine, _, _) = try makeEngine()
    try queue.sync {
      XCTAssertThrowsError(try engine.invoke("throwing-then", argumentsJSON: "{}")) { error in
        XCTAssertEqual(hostErrorCode(error), .engineInvocationFailed)
      }
    }
  }

  func testThrowingEntryGetterIsAFailureNotNotCallable() throws {
    // An own property whose GETTER throws is an invocation failure —
    // classified distinctly from "not a function".
    let (engine, _, _) = try makeEngine()
    try queue.sync {
      XCTAssertThrowsError(try engine.invoke("broken", argumentsJSON: "{}")) { error in
        XCTAssertEqual(hostErrorCode(error), .engineInvocationFailed)
      }
    }
  }

  func testNonFiniteAndNonIntegralUnsafeNumbersAreRefused() throws {
    let (engine, _, _) = try makeEngine()
    _ = try invokeJSON(engine, "script", #"{"sql":"CREATE TABLE t (v, w)"}"#)
    for bad in ["1e999", "-1e999"] {
      let outcome = try invokeJSON(
        engine, "sql", #"{"sql":"INSERT INTO t (v) VALUES (?)","params":[\#(bad)]}"#
      ) as! [String: Any]
      XCTAssertEqual(outcome["ok"] as? Bool, false, bad)
      XCTAssertEqual(outcome["code"] as? String, "sqlite_bind_value_invalid", bad)
    }
    // An integral value beyond ±(2^53 − 1) gets the R22 token, never a
    // silent REAL downgrade.
    let beyond = try invokeJSON(
      engine, "sql", #"{"sql":"INSERT INTO t (v) VALUES (?)","params":[9007199254740993]}"#
    ) as! [String: Any]
    XCTAssertEqual(beyond["ok"] as? Bool, false)
    XCTAssertEqual(beyond["code"] as? String, "sqlite_integer_out_of_range")
  }

  func testNonArrayParamsAreAnErrorNotAnEmptyList() throws {
    // A bundle entry that forwards a non-array `params` verbatim; a
    // non-array must be an error, never silently an empty parameter list.
    let source = """
      globalThis.__KEECO_TRUSTED_ABI__ = 1;
      globalThis.keeco = { entries: {
        raw: function (input) {
          return keecoNative.sqlite.execute("SELECT 1 AS one", input.params);
        }
      } };
      """
    let (raw, _, _) = try makeEngine(source: source)
    let outcome = try invokeJSON(raw, "raw", #"{"params":{"0":1,"length":1}}"#) as! [String: Any]
    XCTAssertEqual(outcome["ok"] as? Bool, false)
    XCTAssertEqual(outcome["code"] as? String, "sqlite_bind_value_invalid")
  }

  func testExplicitCloseRefusesFurtherInvocations() throws {
    let (engine, _, _) = try makeEngine()
    try queue.sync {
      XCTAssertEqual(engine.status, .ready)
      engine.close()
      engine.close() // idempotent
      XCTAssertEqual(engine.status, .closed)
      XCTAssertEqual(engine.unavailableReason, "engine_closed")
      XCTAssertThrowsError(try engine.invoke("echo", argumentsJSON: "{}")) { error in
        XCTAssertEqual(hostErrorCode(error), .runtimeUnavailable)
      }
    }
  }
}
