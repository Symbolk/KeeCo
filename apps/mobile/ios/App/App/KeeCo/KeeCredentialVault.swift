import CryptoKit
import Foundation

/**
 * Native credential vault (phase 4C3A): AES-256-GCM sealing of credential
 * plaintexts into opaque, versioned envelopes that persist in SQLite (phase
 * 4C3B wiring). Exposed to the private trusted JSC ONLY as the synchronous
 * `secrets.seal`/`secrets.open` facility (see KeeTrustedAbiEngine) — never
 * to generic UI/plugin code, and the master key never crosses into JS.
 *
 * Fail-closed properties:
 *
 * - Only OS crypto: CryptoKit AES.GCM, a 256-bit master key from the system
 *   CSPRNG and a FRESH 96-bit nonce per seal. No deterministic fallback, no
 *   custom cryptography, no logged plaintext/ciphertext/key.
 * - The key authority is ONE Keychain item (a bounded, versioned keyring)
 *   in the host-owned namespace, AfterFirstUnlockThisDeviceOnly. Older keys
 *   are always retained, sealing always uses the newest, and only an
 *   EXPLICIT rotation replaces the item (atomically, through the store's
 *   add-then-update `set`). Sealing has NO further durable side effect
 *   after first enrollment — a later SQL rollback cannot orphan per-secret
 *   Keychain entries because none exist.
 * - Metadata is authenticated: the envelope version and key identifier are
 *   the GCM AAD, so tampering with either fails the tag check. `open`
 *   NEVER returns nil — corrupt/unknown/missing cases are typed refusals,
 *   and a missing keyring while opening an existing envelope is never
 *   treated as a fresh enrollment.
 * - All vault work is serialized by ONE process-wide lock across EVERY
 *   vault instance (this app is the single exclusive owner of its Keychain
 *   namespace; no cross-process CAS is invented). First-key enrollment is
 *   add-if-absent then read-existing, so concurrent creation converges on
 *   the same persisted ring and an existing master key is never
 *   overwritten by a duplicate enrollment — and only SEALING enrolls; the
 *   explicit rotation requires an existing ring. Locked/unreadable/corrupt
 *   state is never auto-replaced.
 */
public final class KeeCredentialVault {
  /// The ONE Keychain item holding the keyring (host-owned, fixed key).
  static let keyringKey = "keeco.vault.keyring.v1"
  /// Envelope/keyring schema version this build writes and accepts.
  private static let version = 1
  /// Retained-key capacity; rotation past this is refused without touching
  /// the stored ring.
  private static let maxRingKeys = 16
  /// Plaintext bound: 16 KiB UTF-8 covers the shared 4096-char apiKey.
  /// Internal so the JSC facility edge can enforce the SAME bound before
  /// any parsing or crypto work.
  static let maxPlaintextBytes = 16 * 1024
  /// Whole-envelope bound: base64 of the plaintext bound plus metadata.
  /// Internal for the same facility-edge pre-check.
  static let maxEnvelopeBytes = 24 * 1024
  /// Serializes read/mutate/seal/open/rotate across ALL vault instances in
  /// this process.
  private static let processLock = NSLock()

  private let store: KeeKeychainStore

  public init(keychainStore: KeeKeychainStore) {
    self.store = keychainStore
  }

  // MARK: - Trusted-native surface ONLY (no JSC/UI exposure)

  /**
   * Seals one credential plaintext into an opaque versioned envelope
   * (strict JSON, exact fields) that may later persist in SQLite. Uses the
   * NEWEST keyring key with a fresh 96-bit nonce; the version and key
   * identifier travel as AAD. Throws `vault_plaintext_invalid` for an empty
   * or over-bound plaintext and the typed keychain/crypto failures
   * otherwise — never a fallback, never partial state.
   */
  public func seal(_ plaintext: String) throws -> String { try seal(plaintext, binding: nil) }
  public func sealAad(_ plaintext: String, aad: String) throws -> String { try seal(plaintext, binding: aad) }

  private func seal(_ plaintext: String, binding: String?) throws -> String {
    try Self.assertPlaintext(plaintext)
    try Self.assertBinding(binding)
    return try Self.locked {
      let ring = try loadOrEnrollRing()
      guard let newest = ring.keys.last else {
        throw KeeCoHostError(code: .vaultKeyringInvalid, detail: "empty keyring")
      }
      let nonce = AES.GCM.Nonce()
      let sealed: AES.GCM.SealedBox
      do {
        sealed = try AES.GCM.seal(
          Data(plaintext.utf8),
          using: newest.key,
          nonce: nonce,
          authenticating: Self.aad(for: newest.id, binding: binding))
      } catch {
        throw KeeCoHostError(code: .cryptoUnavailable, detail: "gcm seal refused")
      }
      return try Self.encodeEnvelope(
        envelopeVersion: binding == nil ? 1 : 2,
        keyId: newest.id,
        nonce: nonce.withUnsafeBytes { Data($0) },
        ciphertext: sealed.ciphertext,
        tag: sealed.tag)
    }
  }

  /**
   * Opens one envelope back to the plaintext. NEVER returns nil: malformed,
   * oversize, unknown-version, missing-keyring, missing-key and
   * authentication-failure cases are each a distinct typed refusal. A
   * missing keyring here is `vault_keyring_missing` — never a new
   * enrollment.
   */
  public func open(_ envelope: String) throws -> String { try open(envelope, binding: nil) }
  public func openAad(_ envelope: String, aad: String) throws -> String { try open(envelope, binding: aad) }

  private func open(_ envelope: String, binding: String?) throws -> String {
    try Self.assertBinding(binding)
    return try Self.locked {
      let parsed = try Self.parseEnvelope(envelope)
      guard parsed.version == (binding == nil ? 1 : 2) else { throw KeeCoHostError(code: .vaultEnvelopeUnsupported) }
      let ring = try loadRequiredRing()
      guard let entry = ring.keys.first(where: { $0.id == parsed.keyId }) else {
        throw KeeCoHostError(code: .vaultKeyMissing)
      }
      let box: AES.GCM.SealedBox
      do {
        box = try AES.GCM.SealedBox(
          nonce: AES.GCM.Nonce(data: parsed.nonce),
          ciphertext: parsed.ciphertext,
          tag: parsed.tag)
      } catch {
        throw KeeCoHostError(code: .vaultEnvelopeInvalid, detail: "sealed box fields")
      }
      let clear: Data
      do {
        clear = try AES.GCM.open(
          box, using: entry.key, authenticating: Self.aad(for: entry.id, binding: binding))
      } catch CryptoKitError.authenticationFailure {
        // Enum-case pattern (no Equatable conformance required — that
        // conformance is only iOS 17.4+, the floor here is iOS 15).
        throw KeeCoHostError(code: .vaultAuthenticationFailed)
      } catch {
        throw KeeCoHostError(code: .cryptoUnavailable, detail: "gcm open refused")
      }
      guard
        clear.count <= Self.maxPlaintextBytes,
        let text = String(data: clear, encoding: .utf8),
        !text.isEmpty
      else {
        throw KeeCoHostError(code: .vaultEnvelopeInvalid, detail: "plaintext not bounded UTF-8")
      }
      return text
    }
  }

  public func activeKeyId() throws -> String {
    try Self.locked {
      guard let key = try loadOrEnrollRing().keys.last else { throw KeeCoHostError(code: .vaultKeyringInvalid) }
      return key.id
    }
  }

  public func sealedByActiveKey(_ envelope: String, aad: String) throws -> Bool {
    _ = try openAad(envelope, aad: aad)
    return try Self.parseEnvelope(envelope).keyId == activeKeyId()
  }

  private static func assertBinding(_ binding: String?) throws {
    if let binding, binding.isEmpty || binding.utf8.count > 16384 { throw KeeCoHostError(code: .vaultEnvelopeInvalid) }
  }

  /**
   * EXPLICIT master-key rotation (trusted native only; not exposed to
   * UI/JSC, and no whole-product rotation policy is claimed). Rotation
   * requires an EXISTING persisted ring (`loadRequiredRing`) — a missing
   * keyring is the typed `vault_keyring_missing` refusal with NO writes,
   * because silently enrolling a fresh ring here would replace the lost
   * authority and orphan every existing envelope. Only `seal` may
   * first-enroll. Given a ring: secures a new 256-bit key, persists the new
   * ring BEFORE any use, and retains every older key for decryption — no
   * history rewrite, no deletion. Refused at ring capacity without damaging
   * the stored ring; a failed persistence leaves the old ring and old
   * decryptability fully intact.
   */
  public func rotateMasterKey() throws {
    try Self.locked {
      let ring = try loadRequiredRing()
      guard ring.keys.count < Self.maxRingKeys else {
        throw KeeCoHostError(code: .vaultRotationRefused, detail: "keyring at capacity")
      }
      var keys = ring.keys
      keys.append(try Self.generateEntry())
      // Persist BEFORE use: on failure nothing downstream runs.
      try persistRing(Ring(keys: keys))
    }
  }

  // MARK: - Ring authority

  private struct Entry {
    let id: String
    let key: SymmetricKey
  }

  private struct Ring {
    let keys: [Entry]
  }

  /** Loads the persisted ring; on ABSENCE performs the safe first
   *  enrollment (add-if-absent, then read the winner). Locked/unreadable
   *  and corrupt rings propagate as typed failures — never auto-replaced. */
  private func loadOrEnrollRing() throws -> Ring {
    if case .value(let text) = try store.get(Self.keyringKey) {
      return try Self.parseRing(text)
    }
    let entry = try Self.generateEntry()
    let encoded = try Self.encodeRing(Ring(keys: [entry]))
    // The add-if-absent contract converges first-key races on the winner's
    // persisted ring; a lost concurrent delete retries bounded times.
    for _ in 0..<3 {
      switch try store.addIfAbsent(encoded, for: Self.keyringKey) {
      case .value(let persisted):
        return try Self.parseRing(persisted)
      case .absent:
        continue
      }
    }
    throw KeeCoHostError(code: .keychainUnwritable, detail: "keyring enrollment did not settle")
  }

  /** Loads the persisted ring for OPEN: absence is a typed refusal, never
   *  an enrollment. */
  private func loadRequiredRing() throws -> Ring {
    switch try store.get(Self.keyringKey) {
    case .value(let text):
      return try Self.parseRing(text)
    case .absent:
      throw KeeCoHostError(
        code: .vaultKeyringMissing, detail: "keyring absent for an existing envelope")
    }
  }

  private func persistRing(_ ring: Ring) throws {
    try store.set(try Self.encodeRing(ring), for: Self.keyringKey)
  }

  private static func generateEntry() throws -> Entry {
    // SymmetricKey(size:) draws from the system CSPRNG.
    let key = SymmetricKey(size: .bits256)
    return Entry(id: keyIdentifier(for: key), key: key)
  }

  /** Key version identifier: cryptographic METADATA (not a business/entity
   *  id) — a deterministic digest prefix of the key material itself, so a
   *  parsed ring entry is self-checking. */
  private static func keyIdentifier(for key: SymmetricKey) -> String {
    let digest = SHA256.hash(data: key.withUnsafeBytes { Data($0) })
    return digest.prefix(16).map { String(format: "%02x", $0) }.joined()
  }

  /** Strict ring validation: exact shape, known version, capacity range,
   *  32-byte keys, and each identifier matching its own key material. Any
   *  violation is `vault_keyring_invalid` — the stored item is never
   *  repaired or replaced by this code path. */
  private static func parseRing(_ text: String) throws -> Ring {
    guard
      let data = text.data(using: .utf8),
      let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
      Set(object.keys) == ["v", "keys"],
      strictVersion(object["v"]) == version,
      let rawKeys = object["keys"] as? [[String: Any]],
      rawKeys.count >= 1, rawKeys.count <= maxRingKeys
    else {
      throw KeeCoHostError(code: .vaultKeyringInvalid)
    }
    var keys: [Entry] = []
    var seen = Set<String>()
    for raw in rawKeys {
      guard
        Set(raw.keys) == ["id", "k"],
        let id = raw["id"] as? String,
        isKeyIdentifier(id),
        let encoded = raw["k"] as? String,
        let keyData = Data(base64Encoded: encoded),
        // Canonical encoding only: a value that decodes but does not
        // re-encode to ITSELF (padding/whitespace variants) is refused,
        // never silently normalized.
        keyData.base64EncodedString() == encoded,
        keyData.count == 32
      else {
        throw KeeCoHostError(code: .vaultKeyringInvalid)
      }
      let key = SymmetricKey(data: keyData)
      guard keyIdentifier(for: key) == id, seen.insert(id).inserted else {
        throw KeeCoHostError(code: .vaultKeyringInvalid)
      }
      keys.append(Entry(id: id, key: key))
    }
    return Ring(keys: keys)
  }

  private static func encodeRing(_ ring: Ring) throws -> String {
    let object: [String: Any] = [
      "v": version,
      "keys": ring.keys.map { ["id": $0.id, "k": $0.key.withUnsafeBytes { Data($0) }
        .base64EncodedString()] }
    ]
    guard
      let data = try? JSONSerialization.data(withJSONObject: object, options: [.withoutEscapingSlashes]),
      let text = String(data: data, encoding: .utf8)
    else {
      throw KeeCoHostError(code: .vaultKeyringInvalid, detail: "keyring unserializable")
    }
    return text
  }

  // MARK: - Envelope codec

  private struct ParsedEnvelope {
    let version: Int
    let keyId: String
    let nonce: Data
    let ciphertext: Data
    let tag: Data
  }

  /** The authenticated metadata: envelope version plus key identifier. */
  private static func aad(for keyId: String, binding: String?) -> Data {
    guard let binding else { return Data("keeco.credential-envelope.v1|\(keyId)".utf8) }
    return Data("keeco.credential-envelope.v2|\(keyId)|\(binding.utf8.count)|\(binding)".utf8)
  }

  private static func encodeEnvelope(
    envelopeVersion: Int,
    keyId: String, nonce: Data, ciphertext: Data, tag: Data
  ) throws -> String {
    let object: [String: Any] = [
      "v": envelopeVersion,
      "k": keyId,
      "n": nonce.base64EncodedString(),
      "c": ciphertext.base64EncodedString(),
      "t": tag.base64EncodedString()
    ]
    guard
      let data = try? JSONSerialization.data(
        withJSONObject: object, options: [.withoutEscapingSlashes]),
      data.count <= maxEnvelopeBytes,
      let text = String(data: data, encoding: .utf8)
    else {
      throw KeeCoHostError(code: .vaultEnvelopeInvalid, detail: "envelope exceeds bound")
    }
    return text
  }

  /** Strict envelope validation: bounded size, exact fields, known version
   *  (an unknown integer version is its own typed refusal; a Boolean or
   *  non-integer number is NOT a version), identifier grammar, and CANONICAL
   *  base64 fields (each decodes AND re-encodes to itself) with exact
   *  lengths (nonce 12, tag 16, ciphertext within the plaintext bound). */
  private static func parseEnvelope(_ envelope: String) throws -> ParsedEnvelope {
    guard
      !envelope.isEmpty,
      envelope.utf8.count <= maxEnvelopeBytes,
      let data = envelope.data(using: .utf8),
      let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
      Set(object.keys) == ["v", "k", "n", "c", "t"]
    else {
      throw KeeCoHostError(code: .vaultEnvelopeInvalid)
    }
    guard let rawVersion = strictVersion(object["v"]) else {
      throw KeeCoHostError(code: .vaultEnvelopeInvalid, detail: "version not a strict integer")
    }
    guard rawVersion == 1 || rawVersion == 2 else {
      throw KeeCoHostError(code: .vaultEnvelopeUnsupported)
    }
    guard
      let keyId = object["k"] as? String,
      isKeyIdentifier(keyId),
      let nonce = decodedField(object["n"], bytes: 12),
      let tag = decodedField(object["t"], bytes: 16),
      let ciphertext = decodedField(object["c"], minBytes: 1, maxBytes: maxPlaintextBytes)
    else {
      throw KeeCoHostError(code: .vaultEnvelopeInvalid)
    }
    return ParsedEnvelope(version: rawVersion, keyId: keyId, nonce: nonce, ciphertext: ciphertext, tag: tag)
  }

  /**
   * The schema version as a STRICT integer: Foundation bridges JSON
   * Booleans into NSNumber, where `as? Int` succeeds (true → 1, false → 0)
   * — a Boolean version must be INVALID, never the integer 1 (it would
   * otherwise authenticate under the same AAD). Strings and non-integral
   * numbers are invalid too; only a different INTEGER version is the typed
   * `vault_envelope_unsupported` refusal.
   */
  private static func strictVersion(_ raw: Any?) -> Int? {
    guard let number = raw as? NSNumber else { return nil }
    guard CFGetTypeID(number) == CFBooleanGetTypeID() else {
      guard number.doubleValue == Double(number.intValue) else { return nil }
      return number.intValue
    }
    return nil
  }

  /** Canonical base64 or nothing: a field that decodes but does not
   *  re-encode to the EXACT same text (padding/whitespace variants,
   *  lenient decodings) is malformed — never silently normalized. */
  private static func decodedField(_ value: Any?, bytes: Int) -> Data? {
    guard let text = value as? String,
      let data = Data(base64Encoded: text),
      data.base64EncodedString() == text,
      data.count == bytes
    else { return nil }
    return data
  }

  private static func decodedField(_ value: Any?, minBytes: Int, maxBytes: Int) -> Data? {
    guard let text = value as? String,
      let data = Data(base64Encoded: text),
      data.base64EncodedString() == text,
      data.count >= minBytes, data.count <= maxBytes
    else { return nil }
    return data
  }

  private static func isKeyIdentifier(_ id: String) -> Bool {
    guard id.count == 32 else { return false }
    return id.allSatisfy { $0.isHexDigit && $0.isASCII }
  }

  private static func assertPlaintext(_ plaintext: String) throws {
    guard !plaintext.isEmpty, plaintext.utf8.count <= maxPlaintextBytes else {
      throw KeeCoHostError(code: .vaultPlaintextInvalid)
    }
  }

  private static func locked<T>(_ body: () throws -> T) throws -> T {
    processLock.lock()
    defer { processLock.unlock() }
    return try body()
  }
}
