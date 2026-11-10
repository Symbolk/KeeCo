import Foundation
import UIKit
import WebKit

/**
 * Navigation admission for the app's WKWebView.
 *
 * The app loads exactly one thing: the bundled web UI served by the KeeCo
 * public asset scheme handler on the app origin (`capacitor://localhost`,
 * pinned in `KeeCoBridgeViewController`). Every other navigation —
 * top-level OR subframe — is cancelled: a remote website must never render
 * inside the app shell (not even in an iframe), and local file:/data:
 * URLs never qualify.
 *
 * `decide` returns `.allow` only for the app origin and WebKit's internal
 * `about:blank`; the delegate proxy still forwards allowed decisions to
 * Capacitor's own delegate so its logic keeps running.
 */
public struct KeeCoAllowedOrigins {
  /// Lowercased `scheme://host[:port]` strings.
  public let origins: Set<String>

  public init(origins: Set<String>) {
    self.origins = Set(origins.map { $0.lowercased() })
  }

  /** The bundled Capacitor local-server origin. */
  public static func bundled(scheme: String = "capacitor", host: String = "localhost") -> KeeCoAllowedOrigins {
    KeeCoAllowedOrigins(origins: ["\(scheme)://\(host)"])
  }

  /** The single pinned scheme of this allowlist (from its first origin).
   *  (Phase 3E: `split(separator: String)` resolves to the iOS 16-only
   *  overload; `range(of:)` slicing keeps the identical result on the
   *  iOS 15 floor without raising it.) */
  public var pinnedScheme: String {
    let first = origins.first ?? "capacitor://localhost"
    guard let marker = first.range(of: "://") else { return first }
    return String(first[..<marker.lowerBound])
  }

  /** The single pinned host of this allowlist (from its first origin);
   *  an explicit `:port` in the origin string is stripped HERE ONLY (the
   *  portless spelling of the host) — membership matching itself always
   *  keeps explicit ports (see `origin(of:)`). Same iOS 15-safe parsing. */
  public var pinnedHost: String {
    let first = origins.first ?? "capacitor://localhost"
    guard let marker = first.range(of: "://") else { return "localhost" }
    var host = String(first[marker.upperBound...])
    if let port = host.firstIndex(of: ":") {
      host = String(host[..<port])
    }
    return host.isEmpty ? "localhost" : host
  }

  /**
   * The origin string of `url`, or nil when it has none. An EXPLICIT port
   * is always kept — including 80/443 (phase 3B: stripping those would let
   * `capacitor://localhost:80` masquerade as the pinned portless origin;
   * the pinned custom-scheme origin has NO port, so any explicit port must
   * fail the membership check below, for any scheme).
   */
  public static func origin(of url: URL) -> String? {
    guard let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased() else { return nil }
    if let port = url.port {
      return "\(scheme)://\(host):\(port)"
    }
    return "\(scheme)://\(host)"
  }

  /**
   * Fail-closed membership: userinfo is rejected centrally (no
   * `scheme://user@host` origin can ever match), and any explicit port
   * fails unless that exact ported origin is in the allowlist — which the
   * pinned portless app origin never is.
   */
  public func allows(_ url: URL) -> Bool {
    guard url.user == nil, url.password == nil else { return false }
    guard let origin = Self.origin(of: url) else { return false }
    return origins.contains(origin)
  }
}

public struct KeeNavigationPolicy {
  public let allowedOrigins: KeeCoAllowedOrigins

  public init(allowedOrigins: KeeCoAllowedOrigins = .bundled()) {
    self.allowedOrigins = allowedOrigins
  }

  public enum Decision: Equatable {
    case allow
    case refuse(String)
  }

  /** URL-level decision; the primitive `decide(for:)` delegates to. */
  public func decide(for url: URL?) -> Decision {
    guard let url, let scheme = url.scheme?.lowercased() else {
      return .refuse("no_url")
    }
    if scheme == "about", url.absoluteString == "about:blank" {
      return .allow
    }
    guard allowedOrigins.allows(url) else {
      return .refuse("origin_not_admitted")
    }
    return .allow
  }

  public func decide(for action: WKNavigationAction) -> Decision {
    decide(for: action.request.url)
  }
}

/**
 * Composes KeeCo's navigation policy in front of Capacitor's own
 * WKNavigationDelegate (which we do not own and cannot subclass across
 * versions). Refused navigations are cancelled outright — this covers BOTH
 * top-level and subframe navigation, because WebKit asks the same delegate
 * for every frame's navigation action; a foreign iframe never starts
 * loading. Allowed ones are forwarded to the original delegate so
 * Capacitor's behavior is unchanged. Everything else the original delegate
 * implements is forwarded untouched via ObjC message forwarding.
 *
 * New-webview creation is refused by the UI delegate proxy below (it is a
 * WKUIDelegate method, which is where WebKit actually asks). This
 * composition is verified against the pinned Capacitor version in the
 * unified verification phase — see the review doc.
 */
public final class KeeNavigationDelegateProxy: NSObject, WKNavigationDelegate {
  public private(set) weak var originalDelegate: (NSObject & WKNavigationDelegate)?
  private let policy: KeeNavigationPolicy
  var documentInvalidated: (() -> Void)?

  private init(
    originalDelegate: (NSObject & WKNavigationDelegate)?,
    policy: KeeNavigationPolicy
  ) {
    self.originalDelegate = originalDelegate
    self.policy = policy
    super.init()
  }

  /**
   * Installs the proxy as the web view's navigation delegate. Idempotent.
   * The caller must retain the returned proxy (WKWebView holds it weakly).
   */
  @discardableResult
  public static func install(
    on webView: WKWebView,
    policy: KeeNavigationPolicy = KeeNavigationPolicy()
  ) -> KeeNavigationDelegateProxy? {
    if let existing = webView.navigationDelegate as? KeeNavigationDelegateProxy {
      return existing
    }
    let proxy = KeeNavigationDelegateProxy(
      originalDelegate: webView.navigationDelegate as? (NSObject & WKNavigationDelegate),
      policy: policy
    )
    webView.navigationDelegate = proxy
    return proxy
  }

  // MARK: - Intercepted decisions

  public func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    switch policy.decide(for: navigationAction) {
    case .refuse:
      decisionHandler(.cancel)
    case .allow:
      // Phase 3E: the selector is referenced through THIS class's method
      // (same ObjC selector `webView:decidePolicyForNavigationAction:
      // decisionHandler:`) — `WKNavigationDelegate`'s same-named
      // navigationAction/navigationResponse requirements make a direct
      // protocol reference ambiguous.
      if let original = originalDelegate,
        original.responds(
          to: #selector(
            KeeNavigationDelegateProxy.webView(_:decidePolicyFor:decisionHandler:)))
      {
        original.webView?(webView, decidePolicyFor: navigationAction, decisionHandler: decisionHandler)
      } else {
        decisionHandler(.allow)
      }
    }
  }

  public func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    preferences: WKWebpagePreferences,
    decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void
  ) {
    switch policy.decide(for: navigationAction) {
    case .refuse:
      decisionHandler(.cancel, preferences)
    case .allow:
      if let original = originalDelegate,
        original.responds(
          to: #selector(
            KeeNavigationDelegateProxy.webView(
              _:decidePolicyFor:preferences:decisionHandler:))
        )
      {
        original.webView?(
          webView, decidePolicyFor: navigationAction, preferences: preferences,
          decisionHandler: decisionHandler
        )
      } else {
        decisionHandler(.allow, preferences)
      }
    }
  }

  public func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    documentInvalidated?()
    originalDelegate?.webView?(webView, didStartProvisionalNavigation: navigation)
  }

  public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    documentInvalidated?()
    originalDelegate?.webViewWebContentProcessDidTerminate?(webView)
  }

  // MARK: - Forwarding for everything the original delegate implements

  override public func responds(to aSelector: Selector!) -> Bool {
    if super.responds(to: aSelector) { return true }
    return originalDelegate?.responds(to: aSelector) ?? false
  }

  override public func forwardingTarget(for aSelector: Selector!) -> Any? {
    if let original = originalDelegate, original.responds(to: aSelector) {
      return original
    }
    return super.forwardingTarget(for: aSelector)
  }
}

/**
 * Composes KeeCo's UI-delegate decisions in front of Capacitor's
 * `WebViewDelegationHandler` (which is also the WKUIDelegate). The
 * upstream defaults GRANT media capture and device motion/motion
 * permissions unconditionally and open new browsing contexts — none of
 * that is acceptable for this shell, so those methods are intercepted and
 * DENIED here, and JS panels are plain UIKit alerts that are NOT forwarded
 * upstream (upstream's `runJavaScriptTextInputPanel` doubles as a hidden
 * synchronous backchannel for CapacitorCookies/CapacitorHttp — the bundled
 * native-bridge.js probes it with `{"type":"CapacitorCookies.isEnabled"}`
 * and `{"type":"CapacitorHttp"}` at startup and would then push cookies
 * through `CapacitorCookies.get`/`.set`; this host answers the probes with
 * a fixed 'false' and REFUSES the cookie prompts immediately, with no
 * dialog, no native data access and no upstream call — phase 4B3). All
 * remaining UI-delegate behavior is forwarded untouched
 * via ObjC message forwarding, preserving Capacitor lifecycle handling.
 */
public final class KeeUIDelegateProxy: NSObject, WKUIDelegate {
  public private(set) var originalDelegate: (NSObject & WKUIDelegate)?

  private init(originalDelegate: (NSObject & WKUIDelegate)?) {
    self.originalDelegate = originalDelegate
    super.init()
  }

  /**
   * Installs the proxy as the web view's UI delegate. Idempotent. The
   * caller must retain the returned proxy (WKWebView holds it weakly).
   */
  @discardableResult
  public static func install(on webView: WKWebView) -> KeeUIDelegateProxy? {
    if let existing = webView.uiDelegate as? KeeUIDelegateProxy {
      return existing
    }
    let proxy = KeeUIDelegateProxy(
      originalDelegate: webView.uiDelegate as? (NSObject & WKUIDelegate)
    )
    webView.uiDelegate = proxy
    return proxy
  }

  // MARK: - Intercepted: denied outright

  /** No nested browsing surfaces, ever (`target="_blank"`, window.open). */
  public func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    nil
  }

  /** Unsolicited media capture is never granted. */
  public func webView(
    _ webView: WKWebView,
    requestMediaCapturePermissionFor origin: WKSecurityOrigin,
    initiatedByFrame frame: WKFrameInfo,
    type: WKMediaCaptureType,
    decisionHandler: @escaping (WKPermissionDecision) -> Void
  ) {
    let owned = origin.protocol == "capacitor" && origin.host == "localhost" && origin.port == 0
    let current = webView.url.flatMap(KeeCoAllowedOrigins.origin(of:)) == "capacitor://localhost"
    decisionHandler(owned && current && frame.isMainFrame && type == .microphone ? .prompt : .deny)
  }

  /** Unsolicited motion/orientation access is never granted. */
  public func webView(
    _ webView: WKWebView,
    requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
    initiatedByFrame frame: WKFrameInfo,
    decisionHandler: @escaping (WKPermissionDecision) -> Void
  ) {
    decisionHandler(.deny)
  }

  // MARK: - Intercepted: Capacitor's synchronous prompt() backchannel

  /**
   * The fixed native answer for one of Capacitor's synchronous
   * backchannel prompts, or nil when the prompt is not one (phase 4B3).
   * The bundled `native-bridge.js` probes the host SYNCHRONOUSLY through
   * `prompt()` on iOS (pinned framework source, iOS branches): startup
   * capability probes `{"type":"CapacitorCookies.isEnabled"}` and
   * `{"type":"CapacitorHttp"}` — where only an exact 'true' return ever
   * enables the cookie/fetch patches — and, if those ever answered true,
   * `CapacitorCookies.get`/`.set` as a hidden document.cookie channel
   * (upstream `WebViewDelegationHandler.swift:271-307`). This host runs
   * none of it: the probes get a fixed 'false' and the cookie prompts are
   * REFUSED with an empty answer — immediately, with no dialog, no native
   * cookie/network access and no upstream call. Parsing is bounded with
   * EXACT-TYPE matching (not exact-keys): a small JSON object whose
   * `type` value must equal a recognized string exactly — never prefix
   * matching on the raw prompt. Keys beyond `type` are not required (the
   * startup probes carry none; the cookie prompts carry action/domain)
   * and the fixed answers never depend on them.
   */
  private static func capacitorSyncAnswer(for prompt: String) -> String? {
    guard prompt.utf8.count <= 4096,
      let data = prompt.data(using: .utf8, allowLossyConversion: false),
      let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let type = payload["type"] as? String
    else { return nil }
    switch type {
    case "CapacitorCookies.isEnabled", "CapacitorHttp":
      // The built-in capability probes: patches stay disabled.
      return "false"
    case "CapacitorCookies.get", "CapacitorCookies.set":
      // Refused regardless of shape: no cookie contents cross this
      // channel, no mutation reaches native storage, no dialog appears.
      return ""
    default:
      return nil // not a recognized backchannel shape → ordinary panel
    }
  }

  // MARK: - Intercepted: plain panels, never upstream's

  /**
   * Plain text panels only — EXCEPT Capacitor's backchannel prompts, which
   * are answered natively (above). Ordinary dialogs keep plain-alert
   * behavior, and when no presenter/window exists the completion fires
   * IMMEDIATELY with the cancellation result instead of being silently
   * abandoned (an abandoned panel stalls the pending JavaScript forever).
   */
  public func webView(
    _ webView: WKWebView,
    runJavaScriptTextInputPanelWithPrompt prompt: String,
    defaultText: String?,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (String?) -> Void
  ) {
    if let answer = Self.capacitorSyncAnswer(for: prompt) {
      completionHandler(answer)
      return
    }
    let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
    alert.addTextField { field in
      field.text = defaultText
    }
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
      completionHandler(alert.textFields?.first?.text)
    })
    alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
      completionHandler(nil)
    })
    present(alert, from: webView) {
      completionHandler(nil)
    }
  }

  public func webView(
    _ webView: WKWebView,
    runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping () -> Void
  ) {
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
      completionHandler()
    })
    present(alert, from: webView) {
      completionHandler()
    }
  }

  public func webView(
    _ webView: WKWebView,
    runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (Bool) -> Void
  ) {
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
      completionHandler(true)
    })
    alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
      completionHandler(false)
    })
    present(alert, from: webView) {
      completionHandler(false)
    }
  }

  /**
   * Presents the panel on the nearest presenter, or — when the web view
   * has no window/presenter (headless or off-screen) — runs
   * `onAbsentPresenter` IMMEDIATELY so the panel's completion handler
   * fires exactly once either way. Presenting nothing and dropping the
   * callback would stall the pending JavaScript forever (the phase 4B2
   * launch hung exactly this way).
   */
  private func present(
    _ alert: UIAlertController,
    from webView: WKWebView,
    onAbsentPresenter: () -> Void
  ) {
    // The shell is view-controller based; resolve the nearest presenter.
    var presenter: UIViewController? = webView.window?.rootViewController
    while let top = presenter?.presentedViewController {
      presenter = top
    }
    guard let presenter else {
      onAbsentPresenter()
      return
    }
    presenter.present(alert, animated: true)
  }

  // MARK: - Forwarding for everything the original delegate implements

  override public func responds(to aSelector: Selector!) -> Bool {
    if super.responds(to: aSelector) { return true }
    return originalDelegate?.responds(to: aSelector) ?? false
  }

  override public func forwardingTarget(for aSelector: Selector!) -> Any? {
    if let original = originalDelegate, original.responds(to: aSelector) {
      return original
    }
    return super.forwardingTarget(for: aSelector)
  }
}
