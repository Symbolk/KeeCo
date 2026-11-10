import Security
import XCTest
@testable import App

/**
 * Native credential vault tests (phase 4C3A/4C3A-R1, AUTHORED NOT RUN). All
 * fixtures use the in-memory FakeKeychainBackend with an isolated service —
 * EXCEPT the one explicitly-marked real-SecItem round trip in a unique
 * owned namespace. Assertions never print plaintext/ciphertext/key values:
 * boolean comparisons with fixed messages only (key identifiers are
 * cryptographic metadata and may appear). The vault is NOT wired anywhere
 * yet; these tests cover the standalone crypto/authority contract.
 */
final class KeeCredentialVaultTests: XCTestCase {
  private func makeBackend() -> FakeKeychainBackend { FakeKeychainBackend() }

  private func makeStore(_ backend: KeeKeychainBackend) -> KeeKeychainStore {
    KeeKeychainStore(backend: backend, service: "test.vault")
  }

  private func makeVault(_ backend: KeeKeychainBackend) -> KeeCredentialVault {
    KeeCredentialVault(keychainStore: makeStore(backend))
  }

  private enum FixtureCodecError: Error {
    case encodeFailed
  }

  /// Never XCTUnwrap on envelope-bearing values (the unwrap failure message
  /// would print them); nil flows through a boolean assert at the call site.
  private func envelopeObject(_ envelope: String) -> [String: Any]? {
    guard
      let data = envelope.data(using: .utf8),
      let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else { return nil }
    return object
  }

  private func reencoded(_ object: [String: Any]) throws -> String {
    guard
      let data = try? JSONSerialization.data(
        withJSONObject: object, options: [.withoutEscapingSlashes]),
      let text = String(data: data, encoding: .utf8)
    else { throw FixtureCodecError.encodeFailed }
    return text
  }

  /// Flips the first raw byte of a base64 field, keeping it decodable,
  /// canonical and length-valid — a tamper that must fail AUTHENTICATION.
  private func flipFirstByte(_ base64: String) -> String? {
    guard var data = Data(base64Encoded: base64), !data.isEmpty else { return nil }
    data[0] ^= 0xFF
    return data.base64EncodedString()
  }

  private func assertVaultFailure<T>(
    _ body: () throws -> T,
    _ code: KeeCoHostErrorCode,
    _ message: String,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    do {
      _ = try body()
      XCTFail(message, file: file, line: line)
    } catch {
      XCTAssertEqual(hostErrorCode(error), code, message, file: file, line: line)
    }
  }

  // MARK: - Real CryptoKit round trips

  func testBoundEnvelopePreservesOwnerAndRotation() throws {
    let vault = makeVault(makeBackend())
    let envelope = try vault.sealAad("bound-fixture", aad: "identity-peer:device-one")
    XCTAssertTrue(try vault.openAad(envelope, aad: "identity-peer:device-one") == "bound-fixture")
    XCTAssertTrue(try vault.sealedByActiveKey(envelope, aad: "identity-peer:device-one"))
    assertVaultFailure({ try vault.openAad(envelope, aad: "identity-peer:device-two") },
      .vaultAuthenticationFailed, "another owner cannot open the credential")
    assertVaultFailure({ try vault.open(envelope) }, .vaultEnvelopeUnsupported,
      "an owner-bound envelope cannot fall back to an unbound read")
    let legacy = try vault.seal("legacy-fixture")
    assertVaultFailure({ try vault.openAad(legacy, aad: "identity-peer:device-one") },
      .vaultEnvelopeUnsupported, "legacy ciphertext cannot silently gain an owner binding")
    let previous = try vault.activeKeyId()
    try vault.rotateMasterKey()
    XCTAssertNotEqual(try vault.activeKeyId(), previous)
    XCTAssertFalse(try vault.sealedByActiveKey(envelope, aad: "identity-peer:device-one"))
    XCTAssertTrue(try vault.openAad(envelope, aad: "identity-peer:device-one") == "bound-fixture")
    XCTAssertTrue(try vault.open(legacy) == "legacy-fixture")
    assertVaultFailure({ try vault.sealAad("fixture", aad: "") }, .vaultEnvelopeInvalid,
      "empty owner binding is refused")
  }

  func testSealOpenRoundTripIncludingUnicode() throws {
    let vault = makeVault(makeBackend())
    let plaintext = "sk-fixture-credential-金鑰-🔑-値"
    let envelope = try vault.seal(plaintext)
    XCTAssertFalse(
      envelope.contains("fixture-credential"),
      "no plaintext substring may appear anywhere in the envelope")
    XCTAssertTrue(try vault.open(envelope) == plaintext, "round trip must reproduce the exact plaintext")
  }

  func testSamePlaintextYieldsDistinctNonceAndCiphertext() throws {
    let vault = makeVault(makeBackend())
    guard
      let first = envelopeObject(try vault.seal("same-fixture-plaintext")),
      let second = envelopeObject(try vault.seal("same-fixture-plaintext"))
    else {
      return XCTFail("both envelopes must parse")
    }
    XCTAssertEqual(first["v"] as? Int, 1, "envelope carries the schema version")
    XCTAssertTrue(
      (first["k"] as? String) == (second["k"] as? String),
      "both seals use the same persisted primary key identifier")
    XCTAssertTrue(
      (first["n"] as? String) != (second["n"] as? String),
      "each seal draws a fresh 96-bit nonce")
    XCTAssertTrue(
      (first["c"] as? String) != (second["c"] as? String),
      "the ciphertexts must differ under distinct nonces")
  }

  // MARK: - Tampering is authentication, not corruption-to-absent

  func testTamperedNonceTagCiphertextAndMetadataRefuseWithTypeFailures() throws {
    let backend = makeBackend()
    let vault = makeVault(backend)
    let envelope = try vault.seal("tamper-fixture")
    let object = try XCTUnwrap(envelopeObject(envelope))

    for field in ["n", "t", "c"] {
      var mutated = object
      mutated[field] = flipFirstByte(object[field] as? String ?? "")
      let tampered = try reencoded(mutated)
      assertVaultFailure(
        { try vault.open(tampered) }, .vaultAuthenticationFailed,
        "tampering the \(field) field must fail tag verification")
    }

    // Metadata tampering with a key that EXISTS in the ring: retagging the
    // old envelope with the rotated key's id breaks the AAD, and the tag
    // check fires (not a missing-key refusal).
    try vault.rotateMasterKey()
    let rotated = try XCTUnwrap(envelopeObject(try vault.seal("post-rotation-fixture")))
    var retagged = object
    retagged["k"] = rotated["k"]
    assertVaultFailure(
      { try vault.open(try reencoded(retagged)) }, .vaultAuthenticationFailed,
      "rebinding the envelope onto an existing key must fail the AAD")

    // A well-formed but unknown key id is the missing-key refusal.
    var unknownKey = object
    unknownKey["k"] = String(repeating: "0", count: 32)
    assertVaultFailure(
      { try vault.open(try reencoded(unknownKey)) }, .vaultKeyMissing,
      "an identifier absent from the ring is the key-missing refusal")

    // An unknown integer VERSION is its own typed refusal, never a parse
    // failure masquerading as absence.
    var future = object
    future["v"] = 2
    assertVaultFailure(
      { try vault.open(try reencoded(future)) }, .vaultEnvelopeUnsupported,
      "an unknown envelope version must refuse as unsupported")
  }

  // MARK: - Malformed and oversize inputs

  func testMalformedAndOversizeInputsRefuse() throws {
    let vault = makeVault(makeBackend())
    let object = try XCTUnwrap(envelopeObject(try vault.seal("shape-fixture")))

    assertVaultFailure({ try vault.open("") }, .vaultEnvelopeInvalid, "empty envelope refused")
    assertVaultFailure(
      { try vault.open("not-json") }, .vaultEnvelopeInvalid, "non-JSON envelope refused")
    assertVaultFailure(
      { try vault.open("[1,2]") }, .vaultEnvelopeInvalid, "non-object envelope refused")
    assertVaultFailure(
      { try vault.open(String(repeating: "a", count: 24 * 1024 + 1)) },
      .vaultEnvelopeInvalid, "over-bound envelope refused before parsing")

    var missingTag = object
    missingTag.removeValue(forKey: "t")
    assertVaultFailure(
      { try vault.open(try reencoded(missingTag)) }, .vaultEnvelopeInvalid,
      "a missing field is malformed, never opened")
    var extraField = object
    extraField["x"] = 1
    assertVaultFailure(
      { try vault.open(try reencoded(extraField)) }, .vaultEnvelopeInvalid,
      "an unknown field is malformed, never opened")
    var wrongNonceLength = object
    wrongNonceLength["n"] = Data(repeating: 1, count: 11).base64EncodedString()
    assertVaultFailure(
      { try vault.open(try reencoded(wrongNonceLength)) }, .vaultEnvelopeInvalid,
      "a non-96-bit nonce is malformed")
    // Non-canonical base64 (a decodable whitespace wrapper) is refused,
    // never silently normalized.
    var whitespaceNonce = object
    whitespaceNonce["n"] = "\n\(object["n"] as? String ?? "")\n"
    assertVaultFailure(
      { try vault.open(try reencoded(whitespaceNonce)) }, .vaultEnvelopeInvalid,
      "a non-canonical base64 field is malformed")
    // Valid JSON, canonical base64, but ciphertext over the plaintext bound.
    var hugeCiphertext = object
    hugeCiphertext["c"] = Data(repeating: 0x41, count: 16 * 1024 + 1).base64EncodedString()
    assertVaultFailure(
      { try vault.open(try reencoded(hugeCiphertext)) }, .vaultEnvelopeInvalid,
      "over-bound ciphertext refused before any crypto")

    assertVaultFailure(
      { try vault.seal("") }, .vaultPlaintextInvalid, "empty plaintext refused")
    assertVaultFailure(
      { try vault.seal(String(repeating: "a", count: 16 * 1024 + 1)) },
      .vaultPlaintextInvalid, "over-bound ASCII plaintext refused")
    // Multibyte boundary: UTF-8 BYTES are the bound, not characters.
    assertVaultFailure(
      { try vault.seal(String(repeating: "a", count: 16 * 1024 - 3) + "🔑") },
      .vaultPlaintextInvalid, "a multibyte plaintext one byte over is refused")
    let exactBound = String(repeating: "a", count: 16 * 1024 - 4) + "🔑"
    XCTAssertTrue(
      try vault.open(try vault.seal(exactBound)) == exactBound,
      "a plaintext exactly at the byte bound seals and opens")
  }

  /** A Boolean or string version is NOT version 1: Foundation bridges JSON
   *  Booleans into NSNumber where `as? Int` succeeds — those must be
   *  malformed, never authenticated under the version-1 AAD. Only a
   *  DIFFERENT INTEGER is the typed unsupported refusal. */
  func testBooleanStringAndNonIntegerVersionsAreInvalidNotUnsupported() throws {
    let vault = makeVault(makeBackend())
    let object = try XCTUnwrap(envelopeObject(try vault.seal("version-fixture")))
    for badVersion in [true, false, "1", 1.5] as [Any] {
      var mutated = object
      mutated["v"] = badVersion
      assertVaultFailure(
        { try vault.open(try reencoded(mutated)) }, .vaultEnvelopeInvalid,
        "a Boolean/string/non-integer version is malformed, never version 1")
    }
    var future = object
    future["v"] = 2
    assertVaultFailure(
      { try vault.open(try reencoded(future)) }, .vaultEnvelopeUnsupported,
      "a different integer version is the typed unsupported refusal")
  }

  // MARK: - Wrong key after ring replacement

  func testWrongKeyAfterRingReplacementRefuses() throws {
    let backend = makeBackend()
    let vault = makeVault(backend)
    let orphaned = try vault.seal("old-ring-fixture")
    // Simulate the ring being lost: everything is wiped, and the next vault
    // enrolls a DIFFERENT master key.
    backend.storage.removeAll()
    let reopened = makeVault(backend)
    _ = try reopened.seal("new-ring-fixture")
    assertVaultFailure(
      { try reopened.open(orphaned) }, .vaultKeyMissing,
      "an envelope from a replaced ring is the key-missing refusal")
  }

  // MARK: - Missing/corrupt ring: typed refusals, never regeneration

  func testMissingKeyringDuringOpenIsTypedRefusalAndNeverRegenerates() throws {
    let backend = makeBackend()
    let vault = makeVault(backend)
    let envelope = try vault.seal("ring-fixture")
    XCTAssertEqual(backend.storage.count, 1, "sealing enrolls exactly one keyring item")
    backend.storage.removeAll()
    assertVaultFailure(
      { try vault.open(envelope) }, .vaultKeyringMissing,
      "opening with no keyring is the keyring-missing refusal")
    XCTAssertTrue(backend.storage.isEmpty, "open must never enroll a new ring")
  }

  func testInvalidStoredRingIsTypedRefusalAndNeverOverwritten() throws {
    let backend = makeBackend()
    let vault = makeVault(backend)
    let envelope = try vault.seal("corrupt-ring-fixture")
    XCTAssertEqual(backend.storage.count, 1)
    let ringKey = try XCTUnwrap(backend.storage.keys.first)
    let garbage = Data("{\"v\":1,\"keys\":[{\"id\":\"truncated\"}]}".utf8)
    backend.storage[ringKey] = garbage

    assertVaultFailure(
      { try vault.open(envelope) }, .vaultKeyringInvalid, "opening over a corrupt ring refuses")
    assertVaultFailure(
      { try vault.seal("another-fixture") }, .vaultKeyringInvalid,
      "sealing over a corrupt ring refuses instead of replacing it")
    XCTAssertTrue(
      backend.storage[ringKey] == garbage,
      "a corrupt keyring item is never overwritten or repaired")

    // A BOOLEAN ring version is not version 1 either (same NSNumber
    // bridging) — still the corrupt-ring refusal, never accepted.
    var booleanRing = [String: Any]()
    booleanRing["v"] = true
    booleanRing["keys"] = [
      ["id": String(repeating: "0", count: 32), "k": Data(repeating: 0, count: 32).base64EncodedString()]
    ]
    let booleanData = try JSONSerialization.data(withJSONObject: booleanRing)
    backend.storage[ringKey] = booleanData
    assertVaultFailure(
      { try vault.seal("boolean-ring-fixture") }, .vaultKeyringInvalid,
      "a Boolean ring version is corrupt, never version 1")
  }

  func testLockedKeychainClassifiedWithoutRegeneration() throws {
    let backend = makeBackend()
    let vault = makeVault(backend)
    let envelope = try vault.seal("locked-fixture")
    let snapshot = backend.storage
    backend.forcedCopyStatus = errSecInteractionNotAllowed
    assertVaultFailure(
      { try vault.seal("next-fixture") }, .keychainLocked,
      "a locked Keychain propagates the locked status from seal")
    assertVaultFailure(
      { try vault.open(envelope) }, .keychainLocked,
      "a locked Keychain propagates the locked status from open")
    backend.forcedCopyStatus = errSecNotAvailable
    assertVaultFailure(
      { try vault.seal("unavailable-fixture") }, .keychainLocked,
      "an unavailable Keychain reads as locked, never as absence")
    XCTAssertTrue(
      backend.storage == snapshot,
      "no locked or unavailable path may replace or enroll the keyring")
  }

  // MARK: - Enrollment convergence and reopen

  /** A REAL concurrent race: N workers are released together through a
   *  start semaphore, so none of them needs the vault's process lock
   *  before release. The gate ALLOWS concurrent execution but is not an
   *  arrival barrier — a worker that already passed it is equally part of
   *  the race. Results are collected under a lock; the join is bounded and
   *  a timeout FAILS and RETURNS before any unprotected read. Sequential
   *  calls prove nothing about the race. */
  func testSafeFirstEnrollmentRaceAcrossConcurrentVaultsConverges() throws {
    let backend = FakeKeychainBackend()
    let workers = 4
    let startGate = DispatchSemaphore(value: 0)
    let collected = CollectingBox()
    let queue = DispatchQueue(label: "keeco-vault-race", attributes: .concurrent)
    let done = DispatchGroup()
    for index in 0..<workers {
      done.enter()
      queue.async {
        defer { done.leave() }
        startGate.wait()
        let vault = KeeCredentialVault(
          keychainStore: KeeKeychainStore(backend: backend, service: "test.vault"))
        do {
          let envelope = try vault.seal("race-worker-\(index)-fixture")
          collected.record(.success(index, envelope))
        } catch {
          collected.record(.failure(index))
        }
      }
    }
    // Release every worker together.
    for _ in 0..<workers { startGate.signal() }
    guard done.wait(timeout: .now() + 30) == .success else {
      XCTFail("the concurrent enrollment race did not join within the bounded wait")
      return
    }

    let results = collected.results
    XCTAssertEqual(results.count, workers, "every worker must report a result")
    XCTAssertTrue(
      results.allSatisfy { $0.envelope != nil },
      "every concurrent first enrollment must succeed")
    XCTAssertEqual(
      backend.storage.count, 1, "exactly one keyring item exists after the race")
    let identifiers = results.compactMap { envelopeObject($0.envelope ?? "")?["k"] as? String }
    XCTAssertEqual(identifiers.count, workers)
    XCTAssertTrue(
      identifiers.allSatisfy { $0 == identifiers.first },
      "all workers converged on the same persisted master key identifier")
    let third = makeVault(backend)
    for result in results {
      XCTAssertTrue(
        try third.open(result.envelope ?? "") == "race-worker-\(result.index)-fixture",
        "every raced envelope must open under the converged ring")
    }
  }

  /** Thread-safe result collection for the race fixture (no unguarded
   *  shared mutable state). */
  private final class CollectingBox {
    private let lock = NSLock()
    private var stored: [RaceResult] = []
    var results: [RaceResult] {
      lock.lock()
      defer { lock.unlock() }
      return stored
    }
    func record(_ result: RaceResult) {
      lock.lock()
      stored.append(result)
      lock.unlock()
    }
  }

  private struct RaceResult {
    let index: Int
    let envelope: String?
    static func success(_ index: Int, _ envelope: String) -> RaceResult {
      RaceResult(index: index, envelope: envelope)
    }
    static func failure(_ index: Int) -> RaceResult {
      RaceResult(index: index, envelope: nil)
    }
  }

  /** Simulates an EXTERNAL winner landing between the vault's initial
   *  absent read and its add: the FIRST add returns duplicate (the injected
   *  winner's ring is already stored), so the vault must read back and use
   *  the winner's ring — never update or overwrite it. */
  private final class ExternalWinnerBackend: KeeKeychainBackend {
    private let inner = FakeKeychainBackend()
    private let winnerRing: Data
    private var injected = false
    private let lock = NSLock()

    init(winnerRing: Data) {
      self.winnerRing = winnerRing
    }

    func itemAdd(_ attributes: [String: Any]) -> OSStatus {
      lock.lock()
      defer { lock.unlock() }
      if !injected,
        let account = attributes[kSecAttrAccount as String] as? String
      {
        // The external writer wins the race right before our add lands.
        inner.storage[account] = winnerRing
        injected = true
        return errSecDuplicateItem
      }
      return inner.itemAdd(attributes)
    }

    func itemCopy(_ query: [String: Any]) -> (status: OSStatus, data: Data?) {
      lock.lock()
      defer { lock.unlock() }
      return inner.itemCopy(query)
    }

    func itemUpdate(_ query: [String: Any], attributes: [String: Any]) -> OSStatus {
      lock.lock()
      defer { lock.unlock() }
      return inner.itemUpdate(query, attributes: attributes)
    }

    func itemDelete(_ query: [String: Any]) -> OSStatus {
      lock.lock()
      defer { lock.unlock() }
      return inner.itemDelete(query)
    }

    /// TRUE when the winner's ring bytes are still stored UNCHANGED.
    func winnerIntact() -> Bool {
      lock.lock()
      defer { lock.unlock() }
      return inner.storage.count == 1 && inner.storage.values.first == winnerRing
    }
  }

  func testAddIfAbsentDuplicateWinnerPathConvergesWithoutUpdate() throws {
    // A REAL valid ring from a separate enrollment — the external winner.
    let winnerBackend = FakeKeychainBackend()
    _ = try makeVault(winnerBackend).seal("winner-fixture")
    let winnerRing = try XCTUnwrap(winnerBackend.storage.values.first)
    let winnerId = try XCTUnwrap(
      envelopeObject(try makeVault(winnerBackend).seal("winner-probe-fixture"))?["k"]
        as? String)
    XCTAssertEqual(winnerBackend.storage.count, 1)

    let backend = ExternalWinnerBackend(winnerRing: winnerRing)
    let vault = makeVault(backend)
    let envelope = try vault.seal("loser-fixture")
    XCTAssertEqual(
      envelopeObject(envelope)?["k"] as? String, winnerId,
      "the duplicate-add loser must seal under the external winner's key")
    XCTAssertTrue(
      backend.winnerIntact(),
      "the winner's persisted ring is unchanged — no update, no overwrite")
    let reopened = makeVault(backend)
    XCTAssertTrue(
      try reopened.open(envelope) == "loser-fixture",
      "the converged ring decrypts the loser's envelope")
  }

  func testReopenWithSameKeychainDecryptsExistingEnvelope() throws {
    let backend = makeBackend()
    let store = makeStore(backend)
    let envelope = try KeeCredentialVault(keychainStore: store).seal("reopen-fixture")
    // A fresh store + vault over the SAME persisted keychain state.
    let reopened = KeeCredentialVault(
      keychainStore: KeeKeychainStore(backend: backend, service: store.service))
    XCTAssertTrue(try reopened.open(envelope) == "reopen-fixture")
  }

  // MARK: - Rotation

  func testExplicitRotationRetainsOldDecryptAndSealsWithNewKey() throws {
    let backend = makeBackend()
    let vault = makeVault(backend)
    let before = try XCTUnwrap(envelopeObject(try vault.seal("before-rotation-fixture")))
    try vault.rotateMasterKey()
    XCTAssertTrue(
      try vault.open(try reencoded(before)) == "before-rotation-fixture",
      "old envelopes stay decryptable after rotation")
    let after = try XCTUnwrap(envelopeObject(try vault.seal("after-rotation-fixture")))
    XCTAssertTrue(
      (before["k"] as? String) != (after["k"] as? String),
      "new seals use the rotated key identifier")
    XCTAssertTrue(try vault.open(try reencoded(after)) == "after-rotation-fixture")
    // Another vault instance sees the same rotated primary.
    let other = try XCTUnwrap(envelopeObject(try makeVault(backend).seal("other-instance-fixture")))
    XCTAssertTrue(
      (after["k"] as? String) == (other["k"] as? String),
      "the persisted rotated ring is the process-wide authority")
  }

  func testFailedRotationPersistencePreservesOldRingAndDecryptability() throws {
    let backend = makeBackend()
    let vault = makeVault(backend)
    let before = try XCTUnwrap(envelopeObject(try vault.seal("failed-rotation-fixture")))
    backend.forcedUpdateStatus = OSStatus(-1000)
    assertVaultFailure(
      { try vault.rotateMasterKey() }, .keychainUnwritable,
      "a failed ring persistence surfaces the keychain write failure")
    backend.forcedUpdateStatus = nil
    XCTAssertTrue(
      try vault.open(try reencoded(before)) == "failed-rotation-fixture",
      "the old ring still decrypts after a failed rotation")
    XCTAssertEqual(
      envelopeObject(try vault.seal("post-failure-fixture"))?["k"] as? String,
      before["k"] as? String,
      "sealing still uses the persisted old primary after a failed rotation")
  }

  /** Rotation preserves existing AUTHORITY: a missing ring is the typed
   *  `vault_keyring_missing` refusal with NO writes — rotation must never
   *  silently enroll a fresh ring (that would orphan every existing
   *  envelope), and an old ciphertext can never trigger re-enrollment
   *  through rotate. Only `seal` may first-enroll. */
  func testRotationWithMissingRingRefusesWithoutEnrollment() throws {
    let backend = makeBackend()
    let vault = makeVault(backend)
    assertVaultFailure(
      { try vault.rotateMasterKey() }, .vaultKeyringMissing,
      "rotation without an existing ring must refuse without enrolling")
    XCTAssertTrue(backend.storage.isEmpty, "the refused rotation wrote nothing")

    _ = try vault.seal("authority-fixture")
    backend.storage.removeAll()
    assertVaultFailure(
      { try vault.rotateMasterKey() }, .vaultKeyringMissing,
      "rotation after ring loss must refuse without regenerating")
    XCTAssertTrue(
      backend.storage.isEmpty, "no new ring may appear through rotation")
  }

  func testBoundedRingCapacityRefusesRotationWithoutDamage() throws {
    let backend = makeBackend()
    let vault = makeVault(backend)
    // One envelope under EVERY key version: seal BEFORE the first rotation
    // (the initial key) and AFTER each rotation, so the first and last keys
    // are both covered — the ring ends at the capacity of 16 keys.
    var envelopes: [(envelope: String, plaintext: String)] = []
    envelopes.append((try vault.seal("capacity-0-fixture"), "capacity-0-fixture"))
    for index in 1...15 {
      try vault.rotateMasterKey()
      envelopes.append((try vault.seal("capacity-\(index)-fixture"), "capacity-\(index)-fixture"))
    }
    assertVaultFailure(
      { try vault.rotateMasterKey() }, .vaultRotationRefused,
      "rotation past the bounded ring capacity is refused")
    for (index, sealed) in envelopes.enumerated() {
      XCTAssertTrue(
        try vault.open(sealed.envelope) == sealed.plaintext,
        "every key version's envelope stays decryptable after the refusal "
          + "(version \(index))")
    }
    XCTAssertTrue(
      try vault.open(try vault.seal("post-capacity-fixture")) == "post-capacity-fixture",
      "sealing keeps working after the capacity refusal")
  }

  // MARK: - One real SecItem round trip (unique owned namespace)

  func testRealSecItemKeyringRoundTripWhenEntitled() throws {
    // HONEST SCOPE: every test above uses a fake backend; ONLY this test
    // touches the real OS Keychain, in a service derived from a fresh owned
    // directory, cleaning up ONLY the item it created.
    let owned = try keeTestDirectory("vault-real")
    let store = KeeKeychainStore(
      backend: KeeSecItemKeychainBackend(),
      service: "co.keeco.tests.\(owned.lastPathComponent)")
    // Cleanup registered IMMEDIATELY after root creation — BEFORE any
    // preflight or write. The keyring item is deleted ONLY when this test
    // PROVED initial absence and then wrote it (mayDeleteKeyring); an
    // unproven or pre-existing item is NEVER deleted. The owned directory
    // is always removed (failure asserted, never `try?`-ignored), and KEPT
    // as evidence only when the post-write delete fails.
    var mayDeleteKeyring = false
    var deleteFailed = false
    defer {
      if mayDeleteKeyring {
        do {
          // Idempotent: deleting an already-deleted item is not an error.
          try store.delete(KeeCredentialVault.keyringKey)
        } catch {
          deleteFailed = true
          XCTFail("owned keyring cleanup failed; the owned directory is kept as evidence")
        }
      }
      if !deleteFailed {
        do {
          try FileManager.default.removeItem(at: owned)
        } catch {
          XCTFail("owned directory removal failed")
        }
      }
    }
    do {
      guard case .absent = try store.get(KeeCredentialVault.keyringKey) else {
        // Pre-existing item: skip WITHOUT deleting it; the deferred
        // cleanup removes only the owned directory.
        throw XCTSkip("preflight found an existing keyring item; nothing touched")
      }
    } catch let error as KeeCoHostError {
      if error.code == .keychainLocked
        || (error.code == .keychainFailed && error.detail.contains("entitled"))
      {
        throw XCTSkip("keychain unavailable in this test host: \(error.code.rawValue)")
      }
      throw error
    }
    // Absence PROVEN: from here this test owns any item under this key.
    mayDeleteKeyring = true
    let vault = KeeCredentialVault(keychainStore: store)
    let envelope = try vault.seal("real-roundtrip-fixture")
    let reopened = KeeCredentialVault(keychainStore: store)
    XCTAssertTrue(
      try reopened.open(envelope) == "real-roundtrip-fixture",
      "a real-Keychain keyring must decrypt across a fresh vault instance")
    try store.delete(KeeCredentialVault.keyringKey)
  }
}
