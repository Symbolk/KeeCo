import Foundation
import JavaScriptCore

/**
 * The trusted execution context of the KeeCo iOS host: a JavaScriptCore
 * engine that will run the shared portable TypeScript core once that bundle
 * exists, plus the synchronous native bindings it calls.
 *
 * Trust boundary, stated rather than implied:
 *
 * - This engine is the ONLY context the native SQLite/Keychain/private-file
 *   edges are bound into. The WKWebView never receives them; its plugin
 *   (`KeeCoHostPlugin`) exposes status facts only. UI code cannot reach SQL,
 *   secrets, arbitrary paths or evaluation — structurally, not by policy.
 * - The engine evaluates exactly two fixed sources, both trusted: the
 *   bundle shipped inside the app's code-signed bundle, and one constant
 *   own-property helper string in this file. No UI-supplied or
 *   network-supplied string is ever evaluated (`invoke` calls a
 *   bundle-defined function object; JSON crosses via JSON.parse, not eval).
 * - Until the shared bundle ships, the engine is honestly `unavailable`:
 *   `invoke` refuses with `runtime_unavailable` and the plugin reports it.
 *   No success is faked and no replacement business logic lives here. The
 *   native bindings are adapters for the shared core, NOT a domain
 *   implementation, and `ready` means only "a conforming bundle is loaded"
 *   — never "the domain is initialized".
 *
 * Candidate bundle ABI (version 1 — an iOS-side PROPOSAL recorded in the
 * review doc; the shared owner has not confirmed it):
 *
 * - the bundle is a single classic script evaluated once at startup;
 * - it MUST set `globalThis.__KEECO_TRUSTED_ABI__` to EXACTLY the integer 1
 *   before using native bindings (a fractional value is a mismatch, not a
 *   rounding of 1); a mismatch refuses all bindings and every invocation;
 * - it MUST export its business entry points as OWN properties of
 *   `keeco.entries` (inherited/prototype entries are refused), each a
 *   callable function invoked with one parsed-JSON argument and returning a
 *   JSON-serializable SYNCHRONOUS value; a thenable (Promise-like) result
 *   is refused with `engine_async_unsupported` — no async ABI is agreed;
 * - after the version matches, native bindings appear on `keecoNative`:
 *   `keecoNative.sqlite.execute(sql, params)` →
 *     `{ok:true, read, rows, changes}` (rows are objects; BLOBs are
 *     Uint8Array; integers outside ±(2^53 − 1) are refused, never rounded),
 *   `keecoNative.sqlite.executeScript(sql)` → `{ok:true}` (no parameters),
 *   `keecoNative.sqlite.close()` → `{ok:true}` (idempotent),
 *   `keecoNative.secure.get/set/delete(key, value?)` →
 *     `{ok:true, value|null}` / `{ok:true}` (absence is null, never an
 *     error),
 *   `keecoNative.files.read/write/remove/list(name, contents?)` →
 *     `{ok:true, contents|null|names}`;
 *   every failure is `{ok:false, code, detail}` — codes are the shared
 *   taxonomy tokens; details never contain SQL, values or secrets.
 *
 * The shapes mirror `apps/mobile/host/sqlite-binding.ts`,
 * `apps/mobile/src/secure-storage.ts` and `apps/mobile/src/private-files.ts`
 * one-to-one, so the shared core's adapter is a thin mapping, not a fork.
 */
public final class KeeTrustedEngine {
  public static let abiVersion = 1

  public enum Status: String {
    case ready = "ready"
    case unavailableNoBundle = "unavailable_no_bundle"
    case unavailableAbiMismatch = "unavailable_abi_mismatch"
    case unavailableEngineFailure = "unavailable_engine_failure"
    case closed = "closed"
  }

  /** Reason token used in host facts; distinct from the raw status. */
  public var unavailableReason: String? {
    switch status {
    case .ready: return nil
    case .unavailableNoBundle: return "shared_bundle_absent"
    case .unavailableAbiMismatch: return "abi_mismatch"
    case .unavailableEngineFailure: return "engine_failure"
    case .closed: return "engine_closed"
    }
  }

  public private(set) var status: Status
  public private(set) var bundleAbiVersion: Int?

  /**
   * Count of JS exceptions observed (bounded, numeric). The raw exception
   * text is deliberately NOT retained: it can quote bundle-internal
   * strings, and this object's facts cross toward the UI.
   */
  public private(set) var exceptionCount: Int

  private let queue: DispatchQueue
  private var context: JSContext?
  private let sqlite: KeeSqliteDatabase
  private let secure: KeeKeychainStore
  private let files: KeePrivateFileStore
  private var initializing = true
  private var ownPropertyCheck: JSValue?

  private static let entryPattern = try! NSRegularExpression(pattern: "^[a-z][a-z0-9._-]{0,63}$")
  private static let maxArgumentsBytes = 1_048_576
  private static let maxReturnBytes = 4 * 1_048_576
  private static let maxBoundValueBytes = 8 * 1_048_576

  init(
    queue: DispatchQueue,
    bundleSource: String?,
    sqlite: KeeSqliteDatabase,
    secure: KeeKeychainStore,
    files: KeePrivateFileStore
  ) {
    self.queue = queue
    self.sqlite = sqlite
    self.secure = secure
    self.files = files
    status = .unavailableNoBundle
    exceptionCount = 0

    guard let source = bundleSource?.trimmingCharacters(in: .whitespacesAndNewlines), !source.isEmpty else {
      initializing = false
      return
    }
    guard let context = JSContext() else {
      status = .unavailableEngineFailure
      initializing = false
      return
    }
    self.context = context
    // The DEFAULT handler assigns context.exception; the SDK documents
    // that a replacement must preserve that itself or later
    // context.exception checks prove nothing. We replicate the default
    // assignment and additionally count failures (the raw exception text
    // is never retained — it can quote bundle-internal strings).
    context.exceptionHandler = { [weak self] jsContext, exception in
      jsContext?.exception = exception
      self?.recordFailure()
    }

    _ = context.evaluateScript(source)
    // Any exception during evaluation — even with a non-nil completion
    // value — means the bundle failed to initialize. Never `ready`.
    if context.exception != nil {
      context.exception = nil
      status = .unavailableEngineFailure
      initializing = false
      return
    }

    guard let declared = context.globalObject.forProperty("__KEECO_TRUSTED_ABI__"),
      declared.isNumber
    else {
      bundleAbiVersion = nil
      status = .unavailableEngineFailure
      initializing = false
      return
    }
    // EXACT integer comparison: toInt32() would coerce 1.5 (and huge
    // modulo-2^32 values) to 1 and admit a non-conforming bundle; and
    // Int(hugeFiniteDouble) would TRAP — only the checked exact conversion
    // below is safe. A value beyond Int's range is simply a mismatch.
    let number = declared.toDouble()
    guard number.isFinite, number == number.rounded(), number == Double(Self.abiVersion) else {
      if number.isFinite, number == number.rounded() {
        bundleAbiVersion = Int(exactly: number)
      }
      // Drop the context: a bundle from another ABI gets no bindings at all.
      self.context = nil
      status = .unavailableAbiMismatch
      initializing = false
      return
    }
    bundleAbiVersion = Self.abiVersion

    // The trusted own-property helper: a fixed string in this file, the
    // only other thing the engine ever evaluates.
    ownPropertyCheck = context.evaluateScript(
      "(function (object, name) { return Object.prototype.hasOwnProperty.call(object, name); })"
    )
    guard let ownPropertyCheck, ownPropertyCheck.isObject else {
      self.context = nil
      status = .unavailableEngineFailure
      initializing = false
      return
    }

    // `ready` requires a conforming bundle AND its entries table; ABI alone
    // does not make the engine usable.
    guard let entries = context.globalObject.forProperty("keeco")?
      .forProperty("entries"), entries.isObject
    else {
      self.context = nil
      status = .unavailableEngineFailure
      initializing = false
      return
    }

    registerNativeBindings(in: context)
    context.globalObject.setValue(true, forProperty: "__KEECO_NATIVE_READY__")
    // An exception observed during registration/evaluation must NEVER be
    // overwritten with `ready`.
    if status == .unavailableEngineFailure {
      self.context = nil
      initializing = false
      return
    }
    status = .ready
    initializing = false
  }

  /**
   * Calls one own, callable `keeco.entries[name]` entry of the trusted
   * bundle with one parsed-JSON argument and returns its JSON-serialized
   * result (nil for an undefined return). Async results are refused until
   * an async ABI is agreed. Refuses — never fakes — while unavailable.
   * Must be called from the owning serial queue.
   */
  public func invoke(_ entry: String, argumentsJSON: String) throws -> String? {
    dispatchPrecondition(condition: .onQueue(queue))
    guard status == .ready, let context else {
      throw KeeCoHostError(
        code: .runtimeUnavailable,
        detail: unavailableReason ?? "engine_not_ready"
      )
    }
    // FULL-range match: `$` alone would accept a trailing newline.
    let entryNS = entry as NSString
    guard let entryMatch = Self.entryPattern.firstMatch(
      in: entry, options: [], range: NSRange(location: 0, length: entryNS.length)
    ), entryMatch.range.location == 0, entryMatch.range.length == entryNS.length else {
      throw KeeCoHostError(code: .engineArgumentsInvalid, detail: "entry name refused")
    }
    guard argumentsJSON.utf8.count <= Self.maxArgumentsBytes else {
      throw KeeCoHostError(code: .hostPayloadTooLarge, detail: "arguments exceed \(Self.maxArgumentsBytes) bytes")
    }

    guard let json = context.globalObject.forProperty("JSON") else {
      throw KeeCoHostError(code: .engineInvocationFailed, detail: "JSON is unavailable")
    }
    guard let entries = context.globalObject.forProperty("keeco")?
      .forProperty("entries"), entries.isObject
    else {
      throw KeeCoHostError(
        code: .engineInvocationFailed,
        detail: "the trusted bundle does not export keeco.entries"
      )
    }
    // A getter that THREW while resolving the entries table is a failure,
    // not "not found".
    if context.exception != nil {
      context.exception = nil
      throw KeeCoHostError(code: .engineInvocationFailed, detail: "reading keeco.entries threw")
    }
    // The entry must be an OWN property (never inherited from a prototype)
    // AND callable; anything else is a refusal, not a best-effort call.
    guard let hasOwn = ownPropertyCheck?.call(withArguments: [entries, entry]),
      hasOwn.isBoolean, hasOwn.toBool()
    else {
      throw KeeCoHostError(
        code: .engineInvocationFailed,
        detail: "the trusted bundle does not export entries.\(entry)"
      )
    }
    let target = entries.forProperty(entry)
    // A getter that THREW while resolving the entry is a failure, not
    // "not callable".
    if context.exception != nil {
      context.exception = nil
      throw KeeCoHostError(code: .engineInvocationFailed, detail: "reading entries.\(entry) threw")
    }
    // A PRIMITIVE entry (number, string, undefined…) has no JSObjectRef: its
    // raw JSValueRef must never reach the object-typed C API —
    // JSObjectIsFunction on a primitive is undefined behavior (the phase-2d
    // segfault). jsObjectRef converts properly and returns nil for
    // non-objects; either way the classification stays "not a function".
    guard let target,
      let targetObject = try jsObjectRef(of: target),
      JSObjectIsFunction(context.jsGlobalContextRef, targetObject)
    else {
      throw KeeCoHostError(
        code: .engineInvocationFailed,
        detail: "entries.\(entry) is not a function"
      )
    }

    var arguments: [JSValue] = []
    if !argumentsJSON.isEmpty {
      guard let parse = json.forProperty("parse") else {
        throw KeeCoHostError(code: .engineInvocationFailed, detail: "JSON.parse is unavailable")
      }
      guard let parsed = parse.call(withArguments: [argumentsJSON]), context.exception == nil else {
        context.exception = nil
        throw KeeCoHostError(code: .engineArgumentsInvalid, detail: "arguments are not valid JSON")
      }
      if !parsed.isUndefined { arguments = [parsed] }
    }

    guard let result = target.call(withArguments: arguments), context.exception == nil else {
      context.exception = nil
      throw KeeCoHostError(code: .engineInvocationFailed, detail: "the entry threw")
    }
    // No async ABI is agreed: a thenable result (Promise-like) would be
    // stringified as "{}" and read as false success — refuse it instead.
    // A "then" GETTER that throws must also be detected, not swallowed.
    // A PRIMITIVE then (number, string, undefined…) is NOT a thenable: the
    // result stays an ordinary serializable object, and its raw JSValueRef
    // must never reach the object-typed C API (same primitive hazard as the
    // entry lookup above).
    if result.isObject {
      let then = result.forProperty("then")
      if context.exception != nil {
        context.exception = nil
        throw KeeCoHostError(code: .engineInvocationFailed, detail: "reading the result's then property threw")
      }
      if let then,
        let thenObject = try jsObjectRef(of: then),
        JSObjectIsFunction(context.jsGlobalContextRef, thenObject)
      {
        throw KeeCoHostError(
          code: .engineAsyncUnsupported,
          detail: "the entry returned a thenable; no async ABI is agreed"
        )
      }
    }
    if result.isUndefined { return nil }
    guard let stringify = json.forProperty("stringify") else {
      throw KeeCoHostError(code: .engineInvocationFailed, detail: "JSON.stringify is unavailable")
    }
    guard let serialized = stringify.call(withArguments: [result]),
      serialized.isString, context.exception == nil
    else {
      context.exception = nil
      throw KeeCoHostError(code: .engineInvocationFailed, detail: "the entry returned a non-serializable value")
    }
    let text = serialized.toString() ?? "null"
    guard text.utf8.count <= Self.maxReturnBytes else {
      throw KeeCoHostError(code: .hostPayloadTooLarge, detail: "result exceeds \(Self.maxReturnBytes) bytes")
    }
    return text
  }

  /**
   * Explicit teardown. The global `keecoNative` object is removed first,
   * then the context reference is dropped. Since the phase-3 repair the
   * native block closures no longer capture the context strongly, so even a
   * closure the bundle stashed away cannot keep the context (or its native
   * edges) alive — it only outlives as a stub that refuses with
   * `runtime_unavailable` / `engine_closed`. Idempotent; must be called from
   * the owning serial queue. All further invocations refuse likewise.
   */
  public func close() {
    dispatchPrecondition(condition: .onQueue(queue))
    guard status != .closed else { return }
    if let context {
      context.globalObject.setValue(JSValue(undefinedIn: context), forProperty: "keecoNative")
      context.globalObject.setValue(JSValue(undefinedIn: context), forProperty: "__KEECO_NATIVE_READY__")
    }
    context = nil
    ownPropertyCheck = nil
    status = .closed
  }

  // MARK: - Native bindings

  /**
   * Context resolution for a native binding block, phase-3 retain-cycle
   * repair. The blocks below previously captured the JSContext STRONGLY, so
   * any closure the shared bundle stashed away (e.g.
   * `var f = keecoNative.sqlite.execute`) kept the whole context — and with
   * it every native edge — alive after `close()` removed the `keecoNative`
   * global. Blocks now capture only a weak engine reference and re-derive
   * the context at call time; a JS-retained closure invoked after close()
   * receives a typed refusal (`runtime_unavailable`), never a live edge.
   *
   * The last-resort `JSContext()` exists only for the no-argument blocks
   * below: a JSValue cannot be fabricated without a context, and this path
   * is reachable only when no context is live anywhere on the thread — which
   * also means the returned value is unreachable. Never trap.
   */
  private func liveBindingContext(_ fallback: JSValue?) -> JSContext {
    if let context { return context }
    return fallback?.context ?? JSContext.current() ?? JSContext()
  }

  private func closedBindingRefusal(in context: JSContext) -> JSValue {
    failure(KeeCoHostErrorCode.runtimeUnavailable.rawValue, "engine_closed", in: context)
  }

  private func registerNativeBindings(in context: JSContext) {
    let native = JSValue(newObjectIn: context)

    let sqliteObject = JSValue(newObjectIn: context)
    let execute: @convention(block) (JSValue, JSValue) -> JSValue = { [weak self] sql, params in
      guard let self else { return JSValue(undefinedIn: sql.context) }
      guard self.context != nil else { return self.closedBindingRefusal(in: sql.context) }
      return self.sqliteExecute(sql, params, in: self.liveBindingContext(sql))
    }
    let executeScript: @convention(block) (JSValue) -> JSValue = { [weak self] sql in
      guard let self else { return JSValue(undefinedIn: sql.context) }
      guard self.context != nil else { return self.closedBindingRefusal(in: sql.context) }
      return self.sqliteRunScript(sql, in: self.liveBindingContext(sql))
    }
    let close: @convention(block) () -> JSValue = { [weak self] in
      guard let self else { return JSValue(undefinedIn: JSContext()) }
      let context = self.liveBindingContext(nil)
      guard self.context != nil else { return self.closedBindingRefusal(in: context) }
      return self.sqliteClose(in: context)
    }
    sqliteObject?.setObject(execute, forKeyedSubscript: "execute" as NSString)
    sqliteObject?.setObject(executeScript, forKeyedSubscript: "executeScript" as NSString)
    sqliteObject?.setObject(close, forKeyedSubscript: "close" as NSString)
    native?.setObject(sqliteObject, forKeyedSubscript: "sqlite" as NSString)

    let secureObject = JSValue(newObjectIn: context)
    let get: @convention(block) (JSValue) -> JSValue = { [weak self] key in
      guard let self else { return JSValue(undefinedIn: key.context) }
      guard self.context != nil else { return self.closedBindingRefusal(in: key.context) }
      return self.secureGet(key, in: self.liveBindingContext(key))
    }
    let set: @convention(block) (JSValue, JSValue) -> JSValue = { [weak self] key, value in
      guard let self else { return JSValue(undefinedIn: key.context) }
      guard self.context != nil else { return self.closedBindingRefusal(in: key.context) }
      return self.secureSet(key, value, in: self.liveBindingContext(key))
    }
    let remove: @convention(block) (JSValue) -> JSValue = { [weak self] key in
      guard let self else { return JSValue(undefinedIn: key.context) }
      guard self.context != nil else { return self.closedBindingRefusal(in: key.context) }
      return self.secureDelete(key, in: self.liveBindingContext(key))
    }
    secureObject?.setObject(get, forKeyedSubscript: "get" as NSString)
    secureObject?.setObject(set, forKeyedSubscript: "set" as NSString)
    secureObject?.setObject(remove, forKeyedSubscript: "delete" as NSString)
    native?.setObject(secureObject, forKeyedSubscript: "secure" as NSString)

    let filesObject = JSValue(newObjectIn: context)
    let read: @convention(block) (JSValue) -> JSValue = { [weak self] name in
      guard let self else { return JSValue(undefinedIn: name.context) }
      guard self.context != nil else { return self.closedBindingRefusal(in: name.context) }
      return self.filesRead(name, in: self.liveBindingContext(name))
    }
    let write: @convention(block) (JSValue, JSValue) -> JSValue = { [weak self] name, contents in
      guard let self else { return JSValue(undefinedIn: name.context) }
      guard self.context != nil else { return self.closedBindingRefusal(in: name.context) }
      return self.filesWrite(name, contents, in: self.liveBindingContext(name))
    }
    let deleteFile: @convention(block) (JSValue) -> JSValue = { [weak self] name in
      guard let self else { return JSValue(undefinedIn: name.context) }
      guard self.context != nil else { return self.closedBindingRefusal(in: name.context) }
      return self.filesRemove(name, in: self.liveBindingContext(name))
    }
    let list: @convention(block) () -> JSValue = { [weak self] in
      guard let self else { return JSValue(undefinedIn: JSContext()) }
      let context = self.liveBindingContext(nil)
      guard self.context != nil else { return self.closedBindingRefusal(in: context) }
      return self.filesList(in: context)
    }
    filesObject?.setObject(read, forKeyedSubscript: "read" as NSString)
    filesObject?.setObject(write, forKeyedSubscript: "write" as NSString)
    filesObject?.setObject(deleteFile, forKeyedSubscript: "remove" as NSString)
    filesObject?.setObject(list, forKeyedSubscript: "list" as NSString)
    native?.setObject(filesObject, forKeyedSubscript: "files" as NSString)

    context.globalObject.setValue(native, forProperty: "keecoNative")
  }

  private func sqliteExecute(_ sql: JSValue, _ params: JSValue, in context: JSContext) -> JSValue {
    dispatchPrecondition(condition: .onQueue(queue))
    do {
      guard let sqlText = nonEmptyString(sql) else {
        return failure("sqlite_empty_statement", nil, in: context)
      }
      let values = try convertParameters(params)
      let outcome = try sqlite.execute(sqlText, params: values)
      let rowsArray = JSValue(newArrayIn: context)
      var bytes = 0
      for (rowIndex, row) in outcome.rows.enumerated() {
        let rowObject = JSValue(newObjectIn: context)
        for (column, value) in row {
          rowObject?.setValue(try jsValue(from: value, in: context), forProperty: column)
          bytes += Self.encodedByteLength(of: value)
        }
        rowsArray?.setValue(rowObject ?? JSValue(nullIn: context), at: rowIndex)
        guard bytes <= Self.maxReturnBytes else {
          return failure("host_payload_too_large", nil, in: context)
        }
      }
      return success(in: context) { envelope in
        envelope?.setValue(Bool(outcome.read), forProperty: "read")
        envelope?.setValue(rowsArray ?? JSValue(newArrayIn: context), forProperty: "rows")
        envelope?.setValue(outcome.changes, forProperty: "changes")
      }
    } catch let error as KeeCoHostError {
      return failure(error.code.rawValue, error.detail, in: context)
    } catch {
      return failure("sqlite_step_failed", nil, in: context)
    }
  }

  private func sqliteRunScript(_ sql: JSValue, in context: JSContext) -> JSValue {
    dispatchPrecondition(condition: .onQueue(queue))
    do {
      guard let sqlText = nonEmptyString(sql) else {
        return failure("sqlite_empty_statement", nil, in: context)
      }
      try sqlite.executeScript(sqlText)
      return success(in: context)
    } catch let error as KeeCoHostError {
      return failure(error.code.rawValue, error.detail, in: context)
    } catch {
      return failure("sqlite_step_failed", nil, in: context)
    }
  }

  private func sqliteClose(in context: JSContext) -> JSValue {
    dispatchPrecondition(condition: .onQueue(queue))
    sqlite.close()
    return success(in: context)
  }

  private func secureGet(_ key: JSValue, in context: JSContext) -> JSValue {
    dispatchPrecondition(condition: .onQueue(queue))
    guard let name = nonEmptyString(key) else {
      return failure("keychain_key_invalid", nil, in: context)
    }
    do {
      switch try secure.get(name) {
      case .value(let value):
        return success(in: context) { envelope in
          envelope?.setValue(value, forProperty: "value")
        }
      case .absent:
        return success(in: context) { envelope in
          envelope?.setValue(JSValue(nullIn: context), forProperty: "value")
        }
      }
    } catch let error as KeeCoHostError {
      return failure(error.code.rawValue, error.detail, in: context)
    } catch {
      return failure("keychain_failed", nil, in: context)
    }
  }

  private func secureSet(_ key: JSValue, _ value: JSValue, in context: JSContext) -> JSValue {
    dispatchPrecondition(condition: .onQueue(queue))
    guard let name = nonEmptyString(key), let text = nonEmptyString(value) else {
      return failure("keychain_value_invalid", nil, in: context)
    }
    do {
      try secure.set(text, for: name)
      return success(in: context)
    } catch let error as KeeCoHostError {
      return failure(error.code.rawValue, error.detail, in: context)
    } catch {
      return failure("keychain_unwritable", nil, in: context)
    }
  }

  private func secureDelete(_ key: JSValue, in context: JSContext) -> JSValue {
    dispatchPrecondition(condition: .onQueue(queue))
    guard let name = nonEmptyString(key) else {
      return failure("keychain_key_invalid", nil, in: context)
    }
    do {
      try secure.delete(name)
      return success(in: context)
    } catch let error as KeeCoHostError {
      return failure(error.code.rawValue, error.detail, in: context)
    } catch {
      return failure("keychain_unremovable", nil, in: context)
    }
  }

  private func filesRead(_ name: JSValue, in context: JSContext) -> JSValue {
    dispatchPrecondition(condition: .onQueue(queue))
    guard let file = nonEmptyString(name) else {
      return failure("private_file_invalid_name", nil, in: context)
    }
    do {
      let contents = try files.readFile(file)
      return success(in: context) { envelope in
        envelope?.setValue(
          contents.map { JSValue(object: $0, in: context) } ?? JSValue(nullIn: context),
          forProperty: "contents"
        )
      }
    } catch let error as KeeCoHostError {
      return failure(error.code.rawValue, error.detail, in: context)
    } catch {
      return failure("private_file_unreadable", nil, in: context)
    }
  }

  private func filesWrite(_ name: JSValue, _ contents: JSValue, in context: JSContext) -> JSValue {
    dispatchPrecondition(condition: .onQueue(queue))
    guard let file = nonEmptyString(name), contents.isString else {
      return failure("private_file_invalid_name", nil, in: context)
    }
    do {
      // Empty file contents are legal (unlike keychain values).
      try files.writeFile(file, contents: contents.toString() ?? "")
      return success(in: context)
    } catch let error as KeeCoHostError {
      return failure(error.code.rawValue, error.detail, in: context)
    } catch {
      return failure("private_file_unwritable", nil, in: context)
    }
  }

  private func filesRemove(_ name: JSValue, in context: JSContext) -> JSValue {
    dispatchPrecondition(condition: .onQueue(queue))
    guard let file = nonEmptyString(name) else {
      return failure("private_file_invalid_name", nil, in: context)
    }
    do {
      try files.removeFile(file)
      return success(in: context)
    } catch let error as KeeCoHostError {
      return failure(error.code.rawValue, error.detail, in: context)
    } catch {
      return failure("private_file_unavailable", nil, in: context)
    }
  }

  private func filesList(in context: JSContext) -> JSValue {
    dispatchPrecondition(condition: .onQueue(queue))
    do {
      let names = try files.listNames()
      return success(in: context) { envelope in
        envelope?.setValue(names, forProperty: "names")
      }
    } catch let error as KeeCoHostError {
      return failure(error.code.rawValue, error.detail, in: context)
    } catch {
      return failure("private_file_unavailable", nil, in: context)
    }
  }

  // MARK: - JS conversion

  private func recordFailure() {
    if initializing {
      status = .unavailableEngineFailure
    }
    exceptionCount += 1
  }

  /**
   * Converts a JSValue to a JSObjectRef for the object-typed C APIs, with
   * the exception out-parameter checked. PRIMITIVES (number, string,
   * boolean, undefined, null) have no JSObjectRef — handing their raw
   * JSValueRef to e.g. JSObjectIsFunction is undefined behavior and
   * segfaults (the phase-2d crash). Returns nil for a non-object value;
   * throws only when the conversion itself throws.
   */
  private func jsObjectRef(of value: JSValue) throws -> JSObjectRef? {
    guard let context, value.isObject, let valueRef = value.jsValueRef else {
      return nil
    }
    var exception: JSValueRef? = nil
    guard let object = JSValueToObject(context.jsGlobalContextRef, valueRef, &exception) else {
      context.exception = nil
      throw KeeCoHostError(code: .engineInvocationFailed, detail: "object conversion is unavailable")
    }
    if exception != nil {
      context.exception = nil
      throw KeeCoHostError(code: .engineInvocationFailed, detail: "object conversion threw")
    }
    return object
  }

  private func nonEmptyString(_ value: JSValue) -> String? {
    guard value.isString, let text = value.toString(), !text.isEmpty else { return nil }
    return text
  }

  /**
   * `params` must be an array (or undefined, meaning no parameters). A
   * non-array value is a contract violation — an error, never silently an
   * empty parameter list.
   */
  private func convertParameters(_ params: JSValue) throws -> [KeeSqliteDatabase.Value] {
    if params.isUndefined { return [] }
    guard params.isArray else {
      throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "params is not an array")
    }
    // Length as a plain double, checked — never an NSNumber comparison or a
    // trapping Int conversion.
    guard let lengthNumber = params.forProperty("length")?.toDouble() else {
      throw KeeCoHostError(code: .sqliteBindValueInvalid)
    }
    guard lengthNumber.isFinite, lengthNumber >= 0, lengthNumber == lengthNumber.rounded() else {
      throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "params length is not a count")
    }
    guard let count = Int(exactly: lengthNumber), count <= 999 else {
      throw KeeCoHostError(code: .sqliteBindCountMismatch, detail: "parameter count exceeds the host bound")
    }
    var values: [KeeSqliteDatabase.Value] = []
    values.reserveCapacity(count)
    for index in 0..<count {
      // Indexed access is objectAtIndexedSubscript — the JSValue API.
      guard let element = params.objectAtIndexedSubscript(index) else {
        throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "an element is unavailable")
      }
      values.append(try sqliteValue(from: element))
    }
    return values
  }

  private func sqliteValue(from value: JSValue) throws -> KeeSqliteDatabase.Value {
    if value.isNull || value.isUndefined { return .null }
    if value.isString { return .text(value.toString() ?? "") }
    if value.isNumber {
      let number = value.toDouble()
      guard number.isFinite else {
        throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "parameter is not a finite number")
      }
      if number == number.rounded() {
        // Integral: exact within ±(2^53 − 1), refused beyond — never
        // silently downgraded to a REAL round-trip of a lossy value.
        guard number.magnitude <= 9_007_199_254_740_991 else {
          throw KeeCoHostError(code: .sqliteIntegerOutOfRange)
        }
        return .integer(Int64(number))
      }
      return .real(number)
    }
    if value.isBoolean {
      throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "booleans are not binding values")
    }
    // Uint8Array via the REAL typed-array C API: JSValueGetTypedArrayType
    // (on the value), then JSValueToObject for the object-typed getters,
    // every call with its JSValueRef* exception out-parameter checked.
    // Objects that merely have length/BYTES_PER_ELEMENT properties fail
    // this detection.
    //
    // PER THE SDK (JSTypedArray.h): JSObjectGetTypedArrayBytesPtr points at
    // the START of the backing store — NOT at the view's own bytes. (The
    // earlier claim that it honored the view's byteOffset is disproven by
    // the phase-2e behavior run: a subarray bound its backing store's first
    // bytes instead.) So the view's byteOffset and byteLength are gathered
    // FIRST, bounds-checked against the backing buffer's byte length (no
    // overflow: offset is checked before the subtraction), and only then is
    // the TEMPORARY bytes pointer fetched and the view's own bytes copied —
    // with no other JSC call in between.
    if let context, let valueRef = value.jsValueRef {
      let jsContext = context.jsGlobalContextRef
      var exception: JSValueRef? = nil
      let arrayType = JSValueGetTypedArrayType(jsContext, valueRef, &exception)
      if exception != nil {
        context.exception = nil
        throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "typed array inspection threw")
      }
      if arrayType == kJSTypedArrayTypeUint8Array {
        guard let object = JSValueToObject(jsContext, valueRef, &exception) else {
          context.exception = nil
          throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "typed array object is unavailable")
        }
        if exception != nil {
          context.exception = nil
          throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "typed array conversion threw")
        }
        // All metadata BEFORE the temporary bytes pointer.
        let byteOffset = JSObjectGetTypedArrayByteOffset(jsContext, object, &exception)
        if exception != nil {
          context.exception = nil
          throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "typed array offset threw")
        }
        let byteLength = JSObjectGetTypedArrayByteLength(jsContext, object, &exception)
        if exception != nil {
          context.exception = nil
          throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "typed array byte length threw")
        }
        guard let buffer = JSObjectGetTypedArrayBuffer(jsContext, object, &exception) else {
          context.exception = nil
          throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "typed array backing buffer is unavailable")
        }
        if exception != nil {
          context.exception = nil
          throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "typed array backing buffer threw")
        }
        let bufferBytes = JSObjectGetArrayBufferByteLength(jsContext, buffer, &exception)
        if exception != nil {
          context.exception = nil
          throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "typed array backing buffer length threw")
        }
        // The view must lie entirely inside its own backing buffer.
        guard byteOffset <= bufferBytes, byteLength <= bufferBytes - byteOffset else {
          context.exception = nil
          throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "typed array view is out of bounds")
        }
        guard byteLength <= Self.maxBoundValueBytes else {
          throw KeeCoHostError(code: .hostPayloadTooLarge, detail: "blob parameter exceeds \(Self.maxBoundValueBytes) bytes")
        }
        guard byteLength > 0 else { return .blob(Data()) }
        guard let backing = JSObjectGetTypedArrayBytesPtr(jsContext, object, &exception) else {
          context.exception = nil
          throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "typed array bytes are unavailable")
        }
        if exception != nil {
          context.exception = nil
          throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "typed array bytes threw")
        }
        // The single native copy: the view's own bytes, no JSC call until
        // it completes (the pointer is temporary per the SDK header).
        return .blob(Data(bytes: UnsafeRawPointer(backing + byteOffset), count: byteLength))
      }
    }
    throw KeeCoHostError(code: .sqliteBindValueInvalid, detail: "unsupported parameter type")
  }

  private func jsValue(from value: KeeSqliteDatabase.Value, in context: JSContext) throws -> JSValue {
    switch value {
    case .null:
      return JSValue(nullIn: context)
    case .integer(let integer):
      if let small = Int32(exactly: integer) {
        return JSValue(int32: small, in: context)
      }
      return JSValue(double: Double(integer), in: context) // exact within ±(2^53 − 1)
    case .real(let real):
      return JSValue(double: real, in: context)
    case .text(let text):
      return JSValue(object: text, in: context) ?? JSValue(nullIn: context)
    case .blob(let data):
      return try Self.uint8Array(from: data, in: context)
    }
  }

  /**
   * Builds a Uint8Array carrying `data`'s bytes — including the EMPTY case,
   * which must be a real zero-length Uint8Array, never null. Construction
   * uses JSObjectMakeTypedArray (it supports length 0 and zero-initializes
   * the view's OWN backing store); the nonempty case then populates that
   * store through its temporary bytes pointer — one plain memcpy, no JSC
   * call in between, and no aliasing of any native buffer SQLite may reuse.
   * A native construction failure PROPAGATES as a typed error; it is never
   * silently turned into a null value.
   */
  private static func uint8Array(from data: Data, in context: JSContext) throws -> JSValue {
    let jsContext = context.jsGlobalContextRef
    var exception: JSValueRef? = nil
    guard let array = JSObjectMakeTypedArray(
      jsContext,
      kJSTypedArrayTypeUint8Array,
      data.count,
      &exception
    ) else {
      context.exception = nil
      throw KeeCoHostError(code: .engineInvocationFailed, detail: "uint8 array construction is unavailable")
    }
    if exception != nil {
      context.exception = nil
      throw KeeCoHostError(code: .engineInvocationFailed, detail: "uint8 array construction threw")
    }
    if !data.isEmpty {
      guard let target = JSObjectGetTypedArrayBytesPtr(jsContext, array, &exception) else {
        context.exception = nil
        throw KeeCoHostError(code: .engineInvocationFailed, detail: "uint8 array bytes are unavailable")
      }
      if exception != nil {
        context.exception = nil
        throw KeeCoHostError(code: .engineInvocationFailed, detail: "uint8 array bytes threw")
      }
      // The single native copy; no JSC call until it completes.
      data.withUnsafeBytes { raw in
        target.copyMemory(from: raw.baseAddress!, byteCount: data.count)
      }
    }
    guard let value = JSValue(jsValueRef: array, in: context) else {
      throw KeeCoHostError(code: .engineInvocationFailed, detail: "uint8 array wrapping is unavailable")
    }
    return value
  }

  private func success(in context: JSContext, populate: ((JSValue?) -> Void)? = nil) -> JSValue {
    let envelope = JSValue(newObjectIn: context)
    envelope?.setValue(true, forProperty: "ok")
    populate?(envelope)
    return envelope ?? JSValue(nullIn: context)
  }

  private func failure(_ code: String, _ detail: String?, in context: JSContext) -> JSValue {
    let envelope = JSValue(newObjectIn: context)
    envelope?.setValue(false, forProperty: "ok")
    envelope?.setValue(code, forProperty: "code")
    envelope?.setValue(detail ?? "", forProperty: "detail")
    return envelope ?? JSValue(nullIn: context)
  }

  private static func encodedByteLength(of value: KeeSqliteDatabase.Value) -> Int {
    switch value {
    case .text(let text): return text.utf8.count
    case .blob(let data): return data.count
    case .integer, .real: return 8
    case .null: return 0
    }
  }
}
