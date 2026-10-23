import Foundation
import WebKit

/** A WKScriptMessageHandler that drops everything — the fail-closed
 *  upstream stand-in used when the bridge is unreachable. */
public final class KeeSilentMessageHandler: NSObject, WKScriptMessageHandler {
  public func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    // Deliberately nothing: no echo, no logging, no forwarding.
  }
}

/**
 * The sender-authenticated wrapper around Capacitor's `bridge` script
 * message handler (phase 3).
 *
 * Upstream's `WebViewDelegationHandler` registers itself for the message
 * name `bridge` (a private constant in the pinned 8.5.3 sources — verified
 * at `.local/ios-goal/upstream/WebViewDelegationHandler.swift:18`) on the
 * SAME `WKUserContentController` that carries Capacitor's injected scripts.
 * `KeeCoBridgeViewController.capacitorDidLoad()` removes that registration
 * and re-registers THIS guard under the same name, retaining the upstream
 * handler as its forward target — so the injected Capacitor runtime and its
 * carrier format keep working unchanged, but every message is now
 * authenticated, shape-checked and routed:
 *
 * - `message.webView` must be the exact web view instance the guard was
 *   installed on (identity, not URL comparison — a URL says where a page
 *   CLAIMS to be; the frame identity is the real sender);
 * - the message must come from the MAIN frame, whose
 *   `frameInfo.securityOrigin` AND `frameInfo.request.url` must be exactly
 *   the pinned app origin: scheme+host match, no port, no userinfo, no
 *   foreign frame. This is the real WebKit sender authentication that
 *   `bridge.webView.url` alone never was;
 * - the payload must be a dictionary with EXACTLY the keys Capacitor's
 *   carrier defines for its type (no extra/unknown fields), the routed
 *   fields bounded, the `callbackId` non-empty, `options` a dictionary,
 *   and the WHOLE envelope bounded in serialized bytes (phase 3B: bounding
 *   the three strings alone left the `options` payload unbounded);
 * - routing is restricted to the explicitly allowed plugin methods (below).
 *   Capacitor messages to unregistered/default plugins, Cordova messages
 *   (`type: "cordova"`), error-log carriers (`type: "js.error"`, which
 *   forward arbitrary page text to native logs) and every unknown type are
 *   dropped — dropped silently: no echo, no logging of page-supplied text.
 *
 * Host named operations stay authoritative in the shared module. Nothing
 * here interprets a private wire or domain schema; the only forwarded
 * operations are the KeeCo host plugin's status query and its ONE bridge
 * request route (phase 4C2), which forwards the shared-protocol envelope
 * as a JSON OBJECT under the single transport option `envelope` to the
 * shared dispatcher inside the trusted runtime (4C2R1: object transport —
 * no string double-encoding, so the route's wrapper bound below is
 * coherent: serialized envelope plus a fixed small overhead, no
 * per-character escape amplification). An empty `allowedRoutes` map makes
 * this guard deny everything (the fail-closed wiring path).
 */
public final class KeeBridgeMessageGuard: NSObject, WKScriptMessageHandler {
  /// pluginId → allowed method names. Everything else is refused.
  public let allowedRoutes: [String: Set<String>]

  private let upstream: WKScriptMessageHandler
  /**
   * The exact web view whose messages the guard accepts. Weak (the guard is
   * retained by that view's content controller — a strong reference would
   * be a cycle). Assigned by the installer AFTER the WKWebView exists: the
   * swap must happen in `webView(with:configuration:)` (before the view is
   * constructed), but no message can possibly arrive before the view does,
   * so the deferred assignment is race-free. While nil, identity never
   * matches and every message is dropped.
   */
  weak var expectedWebView: WKWebView?
  private let allowedOrigins: KeeCoAllowedOrigins

  private static let maxFieldBytes = 128
  /// Whole-envelope serialized bound for every route EXCEPT the native
  /// bridge request route below (the `options` payload included).
  private static let maxBodyBytes = 8 * 1024
  /// The `KeeCoHost.request` route carries ONE shared native-bridge
  /// envelope as a JSON OBJECT under `options.envelope` (phase 4C2; object
  /// transport since 4C2R1 — no double-encoded string). The shared
  /// contract bounds the envelope itself at 256 KiB; this route's
  /// whole-message bound adds only the fixed wrapper overhead (the
  /// `options` key, callback id, carrier fields) — 1 KiB. ONLY this route
  /// is widened; every other route keeps the small default, so nothing
  /// silently widens across the bridge.
  private static let maxBridgeEnvelopeBytes = 256 * 1024
  // Concrete class reference: a covariant `Self` reference is not allowed
  // in a stored property initializer.
  private static let maxBridgeRouteBodyBytes = KeeBridgeMessageGuard.maxBridgeEnvelopeBytes + 1024

  /// The exact carrier shape per message type; anything else is malformed.
  private static let messageKeys: Set<String> = [
    "type", "pluginId", "methodName", "callbackId", "options"
  ]

  public init(
    upstream: WKScriptMessageHandler,
    allowedOrigins: KeeCoAllowedOrigins,
    allowedRoutes: [String: Set<String>]
  ) {
    self.upstream = upstream
    self.allowedOrigins = allowedOrigins
    self.allowedRoutes = allowedRoutes
  }

  public func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    guard senderIsAdmitted(message) else { return }
    guard let payload = message.body as? [String: Any] else { return }
    guard let type = payload["type"] as? String else { return }
    switch type {
    case "message":
      // Exact shape: no extra fields, no missing fields, bounded and
      // non-empty identifiers, dictionary options, bounded total size.
      guard Set(payload.keys) == Self.messageKeys else { return }
      guard let pluginId = boundedString(payload["pluginId"], allowEmpty: false),
        let methodName = boundedString(payload["methodName"], allowEmpty: false),
        boundedString(payload["callbackId"], allowEmpty: false) != nil,
        payload["options"] is [String: Any],
        let allowedMethods = allowedRoutes[pluginId],
        allowedMethods.contains(methodName),
        Self.isWithinBodyBound(
          payload, maxBytes: Self.bodyBoundBytes(pluginId: pluginId, methodName: methodName))
      else { return }
      upstream.userContentController(
        userContentController, didReceive: message
      )
    case "cordova", "js.error":
      // Cordova is not wired into this host; js.error carriers forward
      // arbitrary page text into native logging. Both are dropped.
      return
    default:
      return
    }
  }

  // MARK: - Real sender authentication

  /**
   * Exact frame/origin checks against WebKit's own frame facts. Every
   * check must pass; failure drops the message without any response or
   * log — a foreign frame learns nothing except silence.
   */
  private func senderIsAdmitted(_ message: WKScriptMessage) -> Bool {
    // Identity: the very web view this guard was installed on.
    guard let expected = expectedWebView, message.webView === expected else {
      return false
    }
    // Main frame only — subframes never speak to the native bridge.
    let frame = message.frameInfo
    guard frame.isMainFrame else { return false }
    // The frame's real security origin: exact scheme+host, no port.
    let origin = frame.securityOrigin
    guard
      origin.protocol.caseInsensitiveCompare(
        allowedOrigins.pinnedScheme) == .orderedSame,
      origin.host.caseInsensitiveCompare(allowedOrigins.pinnedHost) == .orderedSame,
      origin.port == 0
    else { return false }
    // Belt and braces: the frame's request URL must also be the pinned
    // origin with no userinfo/port tricks.
    guard let requestURL = frame.request.url else { return false }
    guard
      requestURL.user == nil, requestURL.password == nil, requestURL.port == nil,
      allowedOrigins.allows(requestURL)
    else { return false }
    return true
  }

  private func boundedString(_ value: Any?, allowEmpty: Bool) -> String? {
    guard let string = value as? String else { return nil }
    if !allowEmpty && string.isEmpty { return nil }
    guard string.utf8.count <= Self.maxFieldBytes else { return nil }
    return string
  }

  /** Per-route whole-envelope bound: ONLY the native-bridge request route
   *  gets the envelope-sized bound; every other route keeps the small
   *  default. No silent widening across routes. */
  private static func bodyBoundBytes(pluginId: String, methodName: String) -> Int {
    pluginId == "KeeCoHost" && methodName == "request"
      ? maxBridgeRouteBodyBytes : maxBodyBytes
  }

  /** Total serialized envelope bound — the `options` payload included.
   *  Measured with the SAME serialization option the plugin re-serializes
   *  the envelope with (`.withoutEscapingSlashes`), so the wrapper and the
   *  envelope byte counts stay canonical and comparable. */
  private static func isWithinBodyBound(_ payload: [String: Any], maxBytes: Int) -> Bool {
    guard
      let data = try? JSONSerialization.data(
        withJSONObject: payload, options: [.withoutEscapingSlashes])
    else {
      return false // non-JSON-serializable shape: reject outright
    }
    return data.count <= maxBytes
  }
}
