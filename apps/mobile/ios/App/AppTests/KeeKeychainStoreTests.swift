import Security
import XCTest
@testable import App

/** In-memory Keychain backend for the classification table (no entitlements). */
final class FakeKeychainBackend: KeeKeychainBackend {
  var storage: [String: Data] = [:]
  var forcedCopyStatus: OSStatus?
  var forcedAddStatus: OSStatus?
  var forcedUpdateStatus: OSStatus?
  var forcedDeleteStatus: OSStatus?
  /** Last SecItemUpdate call, to assert exact query/attributes separation. */
  var lastUpdateCall: (query: [String: Any], attributes: [String: Any])?

  func itemCopy(_ query: [String: Any]) -> (status: OSStatus, data: Data?) {
    if let forcedCopyStatus { return (forcedCopyStatus, nil) }
    guard let key = query[kSecAttrAccount as String] as? String else {
      return (errSecItemNotFound, nil)
    }
    guard let data = storage[key] else { return (errSecItemNotFound, nil) }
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

final class KeeKeychainStoreTests: XCTestCase {
  private func makeStore(backend: KeeKeychainBackend = FakeKeychainBackend()) -> KeeKeychainStore {
    KeeKeychainStore(backend: backend, service: "test.service")
  }

  func testAbsenceIsAValueNotAnError() throws {
    let store = makeStore()
    guard case .absent = try store.get("keeco.device-credential") else {
      return XCTFail("a missing entry must read as absence, not an error")
    }
  }

  func testSetThenGetRoundTripsThroughAdd() throws {
    // Guards the phase-1 defect where a successful copy still hit the
    // status classifier and every read failed.
    let store = makeStore()
    try store.set("keeco.device-credential", for: "keeco.device-credential")
    guard case .value(let value) = try store.get("keeco.device-credential") else {
      return XCTFail("stored entry must read back")
    }
    XCTAssertEqual(value, "keeco.device-credential")
  }

  func testSetReplacesExistingEntryThroughUpdate() throws {
    let backend = FakeKeychainBackend()
    let store = makeStore(backend: backend)
    try store.set("first", for: "keeco.device-credential")
    try store.set("second", for: "keeco.device-credential")
    guard case .value(let value) = try store.get("keeco.device-credential") else {
      return XCTFail("replaced entry must read back")
    }
    XCTAssertEqual(value, "second")

    // Exact SecItemUpdate separation: the query identifies the item; the
    // attributes carry ONLY the mutable properties (data + accessibility).
    let call = try XCTUnwrap(backend.lastUpdateCall)
    let query = call.query
    XCTAssertNotNil(query[kSecClass as String])
    XCTAssertNotNil(query[kSecAttrService as String])
    XCTAssertNotNil(query[kSecAttrAccount as String])
    XCTAssertNil(query[kSecValueData as String])
    let attributes = call.attributes
    XCTAssertEqual(attributes.count, 2)
    XCTAssertNotNil(attributes[kSecValueData as String])
    XCTAssertNotNil(attributes[kSecAttrAccessible as String])
    XCTAssertNil(attributes[kSecClass as String])
    XCTAssertNil(attributes[kSecAttrService as String])
    XCTAssertNil(attributes[kSecAttrAccount as String])
  }

  func testRetryAfterConcurrentDeleteReportsTheRetryStatus() {
    let backend = FakeKeychainBackend()
    backend.storage["keeco.device-credential"] = Data("first".utf8) // add → duplicate
    backend.forcedUpdateStatus = errSecItemNotFound // entry deleted mid-flight
    backend.forcedAddStatus = OSStatus(-1000) // the RETRY fails
    let store = makeStore(backend: backend)
    XCTAssertThrowsError(
      try store.set("second", for: "keeco.device-credential")
    ) { error in
      // The retry's status is reported, not the stale not-found.
      XCTAssertEqual(hostErrorCode(error), .keychainUnwritable)
      XCTAssertEqual((error as? KeeCoHostError)?.detail, "status -1000")
    }
  }

  func testDeleteIsIdempotentForAbsentEntries() throws {
    let store = makeStore()
    try store.set("x", for: "keeco.device-credential")
    try store.delete("keeco.device-credential")
    try store.delete("keeco.device-credential") // absent: not an error
    guard case .absent = try store.get("keeco.device-credential") else {
      return XCTFail("deleted entry must be absent")
    }
  }

  func testLockedIsDistinctFromAbsenceAndFailure() {
    let backend = FakeKeychainBackend()
    backend.forcedCopyStatus = errSecInteractionNotAllowed
    let store = makeStore(backend: backend)
    XCTAssertThrowsError(try store.get("keeco.device-credential")) { error in
      XCTAssertEqual(hostErrorCode(error), .keychainLocked)
    }
  }

  func testErrSecNotAvailableClassifiesAsLocked() {
    // The REAL SDK symbol (SecBase.h), not an invented status constant:
    // an unavailable data-protection Keychain must never read as absence
    // (that would erase trust) nor as a generic failure.
    let backend = FakeKeychainBackend()
    backend.forcedCopyStatus = errSecNotAvailable
    let store = makeStore(backend: backend)
    XCTAssertThrowsError(try store.get("keeco.device-credential")) { error in
      XCTAssertEqual(hostErrorCode(error), .keychainLocked)
    }
  }

  func testOperationAwareClassification() {
    let backend = FakeKeychainBackend()
    backend.forcedCopyStatus = OSStatus(-1000)
    backend.forcedAddStatus = OSStatus(-1001)
    backend.forcedUpdateStatus = OSStatus(-1002)
    backend.forcedDeleteStatus = OSStatus(-1003)
    let store = makeStore(backend: backend)
    XCTAssertThrowsError(try store.get("keeco.device-credential")) { error in
      XCTAssertEqual(hostErrorCode(error), .keychainUnreadable)
    }
    XCTAssertThrowsError(try store.set("v", for: "keeco.device-credential")) { error in
      XCTAssertEqual(hostErrorCode(error), .keychainUnwritable)
    }
    backend.storage["keeco.device-credential"] = Data("x".utf8) // add → duplicate → update
    XCTAssertThrowsError(try store.set("v", for: "keeco.device-credential")) { error in
      XCTAssertEqual(hostErrorCode(error), .keychainUnwritable)
    }
    XCTAssertThrowsError(try store.delete("keeco.device-credential")) { error in
      XCTAssertEqual(hostErrorCode(error), .keychainUnremovable)
    }
  }

  func testOtherFailuresAreClassifiedWithoutEchoingValues() {
    let backend = FakeKeychainBackend()
    backend.forcedAddStatus = errSecMissingEntitlement
    let store = makeStore(backend: backend)
    XCTAssertThrowsError(
      try store.set("a-secret-value-that-must-not-appear", for: "keeco.device-credential")
    ) { error in
      let hostError = error as? KeeCoHostError
      XCTAssertEqual(hostError?.code, .keychainFailed)
      XCTAssertFalse((hostError?.detail ?? "").contains("a-secret-value"))
      XCTAssertNotEqual(hostError?.detail ?? "", "a-secret-value-that-must-not-appear")
    }
  }

  func testKeyGrammarMirrorsTheSharedSeamAndFullMatches() {
    let store = makeStore()
    for invalid in ["", ".leading-dot", "UPPER", "with space", "a/b", "café", "valid\n", "valid\nx"] {
      XCTAssertThrowsError(try store.get(invalid), "key \(invalid.debugDescription) must be refused") { error in
        XCTAssertEqual(hostErrorCode(error), .keychainKeyInvalid)
      }
    }
  }

  func testValueBoundsAreRefusedBeforeAnyWrite() {
    let store = makeStore()
    XCTAssertThrowsError(try store.set("", for: "k")) { error in
      XCTAssertEqual(hostErrorCode(error), .keychainValueInvalid)
    }
    let oversize = String(repeating: "a", count: 8 * 1024 + 1)
    XCTAssertThrowsError(try store.set(oversize, for: "k")) { error in
      XCTAssertEqual(hostErrorCode(error), .keychainValueInvalid)
    }
  }

  func testOversizedStoredValueIsRefusedOnRead() {
    let backend = FakeKeychainBackend()
    backend.storage["keeco.device-credential"] = Data(repeating: 0x61, count: 8 * 1024 + 1)
    let store = makeStore(backend: backend)
    XCTAssertThrowsError(try store.get("keeco.device-credential")) { error in
      XCTAssertEqual(hostErrorCode(error), .keychainUnreadable)
    }
  }

  func testRealSecItemBackendRoundTripWhenEntitled() throws {
    // HONEST SCOPE: the fake-backend tests above prove classification only;
    // ONLY this test touches the real OS Keychain. Its service name derives
    // from a newly-owned unique mkdtemp directory, so no other process or
    // test run shares this namespace.
    let owned = try keeTestDirectory("keychain-real")
    defer { try? FileManager.default.removeItem(at: owned) }
    let service = "co.keeco.tests.\(owned.lastPathComponent)"
    let key = "roundtrip"
    let store = KeeKeychainStore(backend: KeeSecItemKeychainBackend(), service: service)
    do {
      // Preflight: an existing entry under this unique service means the
      // environment is wrong — refuse WITHOUT deleting or overwriting it.
      guard case .absent = try store.get(key) else {
        throw XCTSkip("preflight found an existing keychain item; nothing touched")
      }
      var created = false
      defer { if created { try? store.delete(key) } } // clean ONLY what this test created
      try store.set("round-trip-value", for: key)
      created = true
      guard case .value(let value) = try store.get(key) else {
        return XCTFail("real keychain entry must read back")
      }
      XCTAssertEqual(value, "round-trip-value")
      try store.delete(key)
      created = false
      guard case .absent = try store.get(key) else {
        return XCTFail("deleted real keychain entry must be absent")
      }
    } catch let error as KeeCoHostError {
      // A test host without keychain entitlements or with a locked
      // data-protection store is an environment limit, reported as an
      // explicit skip — never a pass.
      if error.code == .keychainLocked
        || (error.code == .keychainFailed && error.detail.contains("entitled"))
      {
        throw XCTSkip("keychain unavailable in this test host: \(error.code.rawValue)")
      }
      throw error
    }
  }
}
