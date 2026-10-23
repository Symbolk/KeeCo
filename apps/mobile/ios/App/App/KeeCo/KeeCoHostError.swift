import Foundation

/**
 * Typed, fail-closed error taxonomy for the KeeCo iOS host.
 *
 * Every failure crossing a trust boundary carries one of these stable tokens.
 * Details are static, bounded strings: they never embed SQL text, bound
 * parameter values, secrets, keychain contents or filesystem paths — platform
 * APIs that may quote any of those (for example sqlite3_errmsg on a syntax
 * error) are reduced to a numeric status plus a token before surfacing.
 *
 * Tokens that the shared TS core also defines keep the shared spelling
 * verbatim (`sqlite_integer_out_of_range` is the R22 token the portable
 * driver bridge re-types; see apps/mobile/host/sqlite-binding.ts).
 */
public enum KeeCoHostErrorCode: String {
  // Admission and lifecycle.
  case hostSuspended = "host_suspended"
  case hostShutdown = "host_shutdown"
  case hostNotStarted = "host_not_started"
  case hostOriginRefused = "host_origin_refused"
  case hostCallNotAvailable = "host_call_not_available"
  case hostPayloadTooLarge = "host_payload_too_large"

  // Trusted runtime (the shared portable core's bundle and engine).
  case runtimeUnavailable = "runtime_unavailable"
  case runtimeAbiMismatch = "runtime_abi_mismatch"
  case engineInvocationFailed = "engine_invocation_failed"
  case engineArgumentsInvalid = "engine_arguments_invalid"
  // iOS-proposed token (candidate ABI addition): the bundle returned a
  // thenable (Promise-like) result; no async ABI has been agreed yet.
  case engineAsyncUnsupported = "engine_async_unsupported"

  // Native SQLite edge (mirrors MobileSqliteBinding semantics).
  case sqliteOpenFailed = "sqlite_open_failed"
  case sqliteClosed = "sqlite_closed"
  case sqliteEmptyStatement = "sqlite_empty_statement"
  case sqliteMultipleStatements = "sqlite_multiple_statements"
  // iOS-proposed token: a second native owner tried to open a file this
  // process already holds open (single-owner enforcement).
  case sqliteAlreadyOpen = "sqlite_already_open"
  // iOS-proposed token: executeScript takes no parameters; a script that
  // contains placeholders is refused instead of silently binding NULL.
  case sqliteScriptParametersRefused = "sqlite_script_parameters_refused"
  case sqliteBindCountMismatch = "sqlite_bind_count_mismatch"
  case sqliteBindValueInvalid = "sqlite_bind_value_invalid"
  case sqliteIntegerOutOfRange = "sqlite_integer_out_of_range"
  case sqlitePrepareFailed = "sqlite_prepare_failed"
  case sqliteStepFailed = "sqlite_step_failed"
  case sqliteResultTooLarge = "sqlite_result_too_large"
  // iOS-proposed token (phase 4A): a release attempt failed; the handle is
  // retained and an explicit close retry is allowed — the trusted-ABI
  // binding's honest close contract (close_failed stays retryable).
  case sqliteCloseFailed = "sqlite_close_failed"

  // iOS-proposed token (phase 4A): an OS crypto facility call failed (CSPRNG
  // or digest plumbing). Fixed detail only; no value ever crosses.
  case cryptoUnavailable = "crypto_unavailable"

  // OS secure storage edge (mirrors SecureStorageBinding semantics).
  case keychainKeyInvalid = "keychain_key_invalid"
  case keychainValueInvalid = "keychain_value_invalid"
  case keychainLocked = "keychain_locked"
  case keychainUnreadable = "keychain_unreadable"
  case keychainUnwritable = "keychain_unwritable"
  case keychainUnremovable = "keychain_unremovable"
  case keychainFailed = "keychain_failed"

  // Native credential vault (phase 4C3A): typed, fail-closed refusals.
  // `open` never returns nil — these stay distinct from keychain statuses
  // (locked/unreadable/unwritable) which propagate unchanged.
  case vaultPlaintextInvalid = "vault_plaintext_invalid"
  case vaultEnvelopeInvalid = "vault_envelope_invalid"
  case vaultEnvelopeUnsupported = "vault_envelope_unsupported"
  case vaultKeyringInvalid = "vault_keyring_invalid"
  case vaultKeyringMissing = "vault_keyring_missing"
  case vaultKeyMissing = "vault_key_missing"
  case vaultAuthenticationFailed = "vault_authentication_failed"
  case vaultRotationRefused = "vault_rotation_refused"

  // Private files edge (mirrors PrivateFilesBinding semantics).
  case privateFileInvalidName = "private_file_invalid_name"
  case privateFileEscape = "private_file_escape"
  case privateFileSymlinkRefused = "private_file_symlink_refused"
  case privateFileTooLarge = "private_file_too_large"
  case privateFileUnreadable = "private_file_unreadable"
  case privateFileUnwritable = "private_file_unwritable"
  case privateFileUnavailable = "private_file_unavailable"
}

public struct KeeCoHostError: Error {
  public let code: KeeCoHostErrorCode
  /** Static, non-sensitive context (counts and codes are fine; values are not). */
  public let detail: String

  public init(code: KeeCoHostErrorCode, detail: String = "") {
    self.code = code
    self.detail = detail
  }
}

extension KeeCoHostError: CustomStringConvertible {
  public var description: String {
    "KeeCoHostError(\(code.rawValue)\(detail.isEmpty ? "" : ", \(detail)"))"
  }
}
