import Foundation
import Security

/**
 * OS secure-storage edge of the KeeCo mobile host: the iOS implementation of
 * the platform side of `apps/mobile/src/secure-storage.ts`
 * (`SecureStorageBinding`: synchronous get/set/delete).
 *
 * Fail-closed properties, mirroring the shared seam:
 *
 * - Protection at rest comes from the OS, not from this file: entries are
 *   Generic Password items in the data-protection Keychain, device-only
 *   (never synced to iCloud, never restored onto another device) and only
 *   readable after first unlock of the device.
 * - A miss is a value (`absent`), not an error; a locked/unavailable
 *   Keychain is its own error (`keychain_locked`); everything else is a
 *   classified refusal per operation (read/write/delete). They are never
 *   conflated, and `errSecSuccess` is handled explicitly — a successful
 *   read returns its value instead of falling through to the classifier.
 * - Failures never echo the stored value, the account key or platform
 *   strings that might quote them.
 * - There is no deterministic fallback, no master secret and no in-memory
 *   substitute: if the platform store refuses, callers get the typed error.
 *
 * `KeeKeychainBackend` exists so unit tests and the macOS host-verification
 * runner can exercise the classification table without a host's
 * entitlements; production always uses `KeeSecItemKeychainBackend`.
 */
public protocol KeeKeychainBackend {
  /** Copies the item's data. Returns (status, data) — data only on success. */
  func itemCopy(_ query: [String: Any]) -> (status: OSStatus, data: Data?)
  func itemAdd(_ attributes: [String: Any]) -> OSStatus
  func itemUpdate(_ query: [String: Any], attributes: [String: Any]) -> OSStatus
  func itemDelete(_ query: [String: Any]) -> OSStatus
}

public struct KeeSecItemKeychainBackend: KeeKeychainBackend {
  public init() {}

  public func itemCopy(_ query: [String: Any]) -> (status: OSStatus, data: Data?) {
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess else { return (status, nil) }
    return (status, item as? Data)
  }

  public func itemAdd(_ attributes: [String: Any]) -> OSStatus {
    SecItemAdd(attributes as CFDictionary, nil)
  }

  public func itemUpdate(_ query: [String: Any], attributes: [String: Any]) -> OSStatus {
    SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
  }

  public func itemDelete(_ query: [String: Any]) -> OSStatus {
    SecItemDelete(query as CFDictionary)
  }
}

/** `get` outcome: a value, or the plain fact that no entry exists. */
public enum KeeKeychainRead {
  case value(String)
  case absent
}

public final class KeeKeychainStore {
  /** Keys are chosen by the host seam, never by callers or the network. */
  private static let keyPattern = try! NSRegularExpression(pattern: "^[a-z0-9][a-z0-9._-]{0,127}$")

  private static let maxKeyBytes = 128
  private static let maxValueBytes = 8 * 1024

  public let service: String
  private let backend: KeeKeychainBackend

  public init(
    backend: KeeKeychainBackend = KeeSecItemKeychainBackend(),
    service: String = "co.keeco.mobile.device"
  ) {
    self.backend = backend
    self.service = service
  }

  /**
   * The stored string, `.absent` when no entry exists (a miss, not a
   * failure). Throws `keychain_locked` while the data-protection Keychain
   * is unavailable (before first unlock since boot / during protected-data
   * unavailability), `keychain_unreadable` for anything else — including a
   * stored value that is no longer valid UTF-8 or exceeds the value bound.
   */
  public func get(_ key: String) throws -> KeeKeychainRead {
    try assertKey(key)
    let (status, data) = backend.itemCopy(baseQuery(for: key, returnData: true))
    switch status {
    case errSecSuccess:
      guard let data else {
        throw KeeCoHostError(code: .keychainUnreadable, detail: "copy returned no data")
      }
      // Bound on read as well as on write: an item that grew past the host
      // bound is treated as unreadable, not truncated or trusted.
      guard data.count <= Self.maxValueBytes else {
        throw KeeCoHostError(code: .keychainUnreadable, detail: "stored value exceeds the host bound")
      }
      guard let text = String(data: data, encoding: .utf8), !text.isEmpty else {
        throw KeeCoHostError(code: .keychainUnreadable, detail: "stored value is not valid UTF-8")
      }
      return .value(text)
    case errSecItemNotFound:
      return .absent
    default:
      try throwForStatus(status, operation: .read)
    }
  }

  /** Writes or replaces one entry; never partially writes. */
  public func set(_ value: String, for key: String) throws {
    try assertKey(key)
    try assertValue(value)
    let data = Data(value.utf8)
    var add = baseQuery(for: key, returnData: false)
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let addStatus = backend.itemAdd(add)
    if addStatus == errSecSuccess { return }
    guard addStatus == errSecDuplicateItem else {
      try throwForStatus(addStatus, operation: .write)
    }
    // The update QUERY matches the item; the ATTRIBUTES carry only the
    // actually mutable properties (value + accessibility). Query-only keys
    // (class, service, account, protection flags) stay in the query.
    let updateAttributes: [String: Any] = [
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    ]
    let updateStatus = backend.itemUpdate(
      baseQuery(for: key, returnData: false),
      attributes: updateAttributes
    )
    if updateStatus == errSecSuccess { return }
    // A concurrent delete between add-duplicate and update: one bounded
    // retry, whose own status — not the stale one — is reported on failure.
    if updateStatus == errSecItemNotFound {
      let retryStatus = backend.itemAdd(add)
      if retryStatus == errSecSuccess { return }
      try throwForStatus(retryStatus, operation: .write)
    }
    try throwForStatus(updateStatus, operation: .write)
  }

  /** Add-IF-ABSENT (phase 4C3A): writes only when NO entry exists — an
   *  existing entry is returned UNCHANGED, never overwritten. This is the
   *  safe first-enrollment primitive (a duplicate add means a concurrent
   *  writer won, so the winner's persisted value is read back); `.absent`
   *  then means a concurrent delete removed the entry between the duplicate
   *  add and the read, which the caller may retry bounded times. */
  public func addIfAbsent(_ value: String, for key: String) throws -> KeeKeychainRead {
    try assertKey(key)
    try assertValue(value)
    var add = baseQuery(for: key, returnData: false)
    add[kSecValueData as String] = Data(value.utf8)
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let status = backend.itemAdd(add)
    if status == errSecSuccess { return .value(value) }
    if status == errSecDuplicateItem { return try get(key) }
    try throwForStatus(status, operation: .write)
  }

  /** Removes one entry; removing an absent entry is not an error. */
  public func delete(_ key: String) throws {
    try assertKey(key)
    let status = backend.itemDelete(baseQuery(for: key, returnData: false))
    if status == errSecSuccess || status == errSecItemNotFound { return }
    try throwForStatus(status, operation: .delete)
  }

  // MARK: - Internals

  private func baseQuery(for key: String, returnData: Bool) -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: key,
      kSecUseDataProtectionKeychain as String: true
    ]
    if returnData {
      query[kSecReturnData as String] = true
      query[kSecMatchLimit as String] = kSecMatchLimitOne
    }
    return query
  }

  private func assertKey(_ key: String) throws {
    guard !key.isEmpty, key.utf8.count <= Self.maxKeyBytes else {
      throw KeeCoHostError(code: .keychainKeyInvalid)
    }
    // FULL-range match: `$` alone would accept a trailing newline.
    guard Self.matchesFully(Self.keyPattern, key) else {
      throw KeeCoHostError(code: .keychainKeyInvalid)
    }
  }

  private func assertValue(_ value: String) throws {
    guard !value.isEmpty else {
      throw KeeCoHostError(code: .keychainValueInvalid, detail: "value must not be empty")
    }
    guard value.utf8.count <= Self.maxValueBytes else {
      throw KeeCoHostError(code: .keychainValueInvalid, detail: "value exceeds \(Self.maxValueBytes) bytes")
    }
  }

  private static func matchesFully(_ pattern: NSRegularExpression, _ text: String) -> Bool {
    let ns = text as NSString
    guard let match = pattern.firstMatch(
      in: text, options: [], range: NSRange(location: 0, length: ns.length)
    ) else { return false }
    return match.range.location == 0 && match.range.length == ns.length
  }

  private enum Operation {
    case read
    case write
    case delete
  }

  /**
   * Status classification, explicit per operation. Locked/unavailable is
   * distinct from both absence and generic failure: callers must not treat
   * a locked Keychain as a missing credential (that would erase trust) nor
   * as fatal for the whole host. Never called with a success status.
   */
  private func throwForStatus(_ status: OSStatus, operation: Operation) throws -> Never {
    // errSecNotAvailable is the actual SDK symbol (Security framework,
    // SecBase.h — no invented magic constant).
    if status == errSecInteractionNotAllowed || status == errSecNotAvailable {
      throw KeeCoHostError(code: .keychainLocked, detail: "status \(status)")
    }
    if status == errSecMissingEntitlement {
      throw KeeCoHostError(code: .keychainFailed, detail: "keychain access is not entitled")
    }
    if status < 0 {
      switch operation {
      case .read:
        throw KeeCoHostError(code: .keychainUnreadable, detail: "status \(status)")
      case .write:
        throw KeeCoHostError(code: .keychainUnwritable, detail: "status \(status)")
      case .delete:
        throw KeeCoHostError(code: .keychainUnremovable, detail: "status \(status)")
      }
    }
    throw KeeCoHostError(code: .keychainFailed, detail: "status \(status)")
  }
}
