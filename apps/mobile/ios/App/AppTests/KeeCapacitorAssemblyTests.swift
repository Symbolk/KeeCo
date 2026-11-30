import Capacitor
import WebKit
import XCTest
@testable import App

/**
 * Phase-4B1 assembly tests: the REAL shared web UI, the REAL shared
 * Capacitor config and the REAL hardened `KeeCoBridgeViewController`
 * (upstream `CAPBridgeViewController` subclass — never a fake or a
 * reimplementation) packaged and assembled exactly as the app ships them.
 *
 * Resource tests prove the prepare step's packaging invariants on the
 * ACTUAL test-host bundle: `public/` present with the real entry document
 * and hierarchy preserved (folder reference, never flattened), the shared
 * `capacitor.config.json` at the bundle ROOT (where the pinned Capacitor
 * sources read it), and the PRIVATE trusted carrier at the bundle root but
 * NEVER inside the web-served public tree.
 *
 * The controller test drives the REAL UIKit loading sequence (accessing
 * `view`, never a manual `loadView()` call) with a pass-through recorder
 * on the actual upstream hooks, proving the pinned confinement — app
 * location/origin, our scheme handler as the local scheme's FIRST
 * registration, navigation/UI delegate proxies, the sender-authenticated
 * message guard — completes inside `loadView` (capacitorDidLoad) strictly
 * BEFORE the first navigation is requested inside `viewDidLoad`.
 *
 * A missing prepare output FAILS these tests (never a skip), mirroring the
 * ABI conformance discipline. No fixture DB, Keychain or files are needed;
 * no production host bootstrap runs here (the plugin reports honestly
 * without it, and `KeeCoAppHost.shared` stays nil in the NativeTests host).
 *
 * Phase 4B3 adds the startup prompt-channel tests: the bundled
 * native-bridge.js's synchronous `prompt()` capability probes and cookie
 * backchannel are driven through a REAL WKWebView's own JavaScript, with
 * `KeeUIDelegateProxy` installed exactly as the controller installs it.
 */
final class KeeCapacitorAssemblyTests: XCTestCase {

  private enum PreparationError: Error {
    case packagingIncomplete
  }

  /** Missing prepare output FAILS (never a skip). */
  private func requirePackaged(
    _ condition: Bool, _ message: String,
    file: StaticString = #filePath, line: UInt = #line
  ) throws {
    if !condition {
      XCTFail(
        "\(message) — the prepare step was not run: "
          + "node apps/mobile/ios/App/prepare.mjs",
        file: file, line: line)
      throw PreparationError.packagingIncomplete
    }
  }

  // MARK: - Packaged resources (the real shipping shape)

  func testBundledPublicUiCarriesRealEntryDocumentAndHierarchy() throws {
    // The folder reference preserves the directory: the entry document
    // lives UNDER public/, and the built asset tree is not flattened.
    let index = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "public")
    try requirePackaged(index != nil, "bundled public/index.html is absent")
    let assets = Bundle.main.url(forResource: "assets", withExtension: nil, subdirectory: "public")
    try requirePackaged(assets != nil, "bundled public/assets/ hierarchy is absent")
    // The entry document is the real built UI, not a placeholder: it is a
    // non-empty HTML document.
    let text = try String(contentsOf: try XCTUnwrap(index), encoding: .utf8)
    XCTAssertTrue(
      text.contains("<html"), "the bundled entry document must be real HTML")
    XCTAssertFalse(
      text.contains("keeco-placeholder"), "no placeholder UI may ship as the entry document")
  }

  func testCarrierAndConfigStayOutsideTheWebServedPublicTree() throws {
    // The private trusted-ABI carrier is a bundle-ROOT resource the native
    // engine reads — the web-served public tree must NOT contain it (the
    // scheme handler confines the web origin to public/; anything in there
    // is fetchable by the bundled UI).
    let carrierAtRoot = Bundle.main.url(
      forResource: "keeco-trusted-carrier", withExtension: "js")
    try requirePackaged(carrierAtRoot != nil, "the trusted carrier is absent from the bundle root")
    XCTAssertNil(
      Bundle.main.url(forResource: "keeco-trusted-carrier", withExtension: "js", subdirectory: "public"),
      "the trusted carrier must never be served inside public/")
    // The Capacitor config is likewise a root resource, not web content.
    let configAtRoot = Bundle.main.url(forResource: "capacitor.config", withExtension: "json")
    try requirePackaged(configAtRoot != nil, "capacitor.config.json is absent from the bundle root")
    XCTAssertNil(
      Bundle.main.url(forResource: "capacitor.config", withExtension: "json", subdirectory: "public"),
      "capacitor.config.json must not be served inside public/")
  }

  func testBundledCapacitorConfigMatchesSharedAuthority() throws {
    // The pinned Capacitor sources read capacitor.config.json from the
    // bundle root (upstream CapacitorBridge + InstanceDescriptor). The
    // bundled artifact is GENERATED (phase 4B3), not a byte copy: it must
    // carry the shared owner's validated field VALUES, must not carry a
    // server.url/iosScheme/hostname the native layer would have to
    // contradict, and must carry the EXPLICIT empty `packageClassList` —
    // the bridge's RegistrationList requires the key, and an empty list
    // auto-registers no ADDITIONAL native plugin (upstream's builtins
    // always register in CapacitorBridge.registerPlugins()); the only
    // web-admitted route is KeeCoHost, registered manually by the
    // controller and gated by the message guard.
    let url = try XCTUnwrap(
      Bundle.main.url(forResource: "capacitor.config", withExtension: "json"),
      "capacitor.config.json absent from the bundle root")
    let data = try Data(contentsOf: url)
    let object = try XCTUnwrap(
      (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
      "bundled capacitor.config.json is not a JSON object")
    XCTAssertEqual(object["appId"] as? String, "ac.cn.tlaic.keeco")
    XCTAssertEqual(object["appName"] as? String, "KeeCo")
    XCTAssertEqual(object["webDir"] as? String, "dist-ui")
    let server = object["server"] as? [String: Any]
    for key in ["url", "iosScheme", "hostname"] {
      XCTAssertNil(server?[key], "bundled config must not set server.\(key)")
    }
    XCTAssertEqual(
      (object["packageClassList"] as? [Any])?.count, 0,
      "the generated config must carry an intentionally empty packageClassList "
        + "(no additional auto-registered native plugins; unknown ones are "
        + "rejected, never auto-enabled)")
  }

  // MARK: - The REAL controller assembly

  /**
   * A pass-through recorder over the REAL upstream hooks — each override
   * only marks and forwards to the production implementation, so the test
   * observes the actual UIKit/Capacitor sequence instead of assuming
   * synthetic timing. `capacitorDidLoad` is marked AFTER `super` returns
   * (guard installation COMPLETE); `viewDidLoad` is marked BEFORE `super`
   * — inside upstream's `viewDidLoad`, after `super.viewDidLoad()` and
   * before `loadWebView()`, the FIRST navigation request is issued, so it
   * falls between the `viewDidLoad` and `loadRequested` marks.
   */
  private final class HookRecordingController: KeeCoBridgeViewController {
    var marks: [String] = []

    override func instanceDescriptor() -> InstanceDescriptor {
      let descriptor = super.instanceDescriptor()
      marks.append("descriptor")
      return descriptor
    }

    override func webViewConfiguration(
      for instanceConfiguration: InstanceConfiguration
    ) -> WKWebViewConfiguration {
      let configuration = super.webViewConfiguration(for: instanceConfiguration)
      marks.append("configuration")
      return configuration
    }

    override func webView(
      with frame: CGRect,
      configuration: WKWebViewConfiguration
    ) -> WKWebView {
      let view = super.webView(with: frame, configuration: configuration)
      marks.append("webview")
      return view
    }

    override func capacitorDidLoad() {
      super.capacitorDidLoad()
      marks.append("capacitorDidLoad")
    }

    override func viewDidLoad() {
      marks.append("viewDidLoad")
      super.viewDidLoad() // upstream: super.viewDidLoad() → loadWebView()
      marks.append("loadRequested")
    }
  }

  func testRealControllerPinsOriginAndInstallsGuardsBeforeFirstNavigation() throws {
    let controller = HookRecordingController()
    // The pinned descriptor, re-derived independently of view loading: the
    // immutable bundled public root, the local scheme/hostname, and NO
    // server URL (no live-update restore, no remote server, no config
    // override survives).
    let descriptor = controller.instanceDescriptor()
    XCTAssertEqual(
      descriptor.appLocation.absoluteURL,
      Bundle.main.bundleURL.appendingPathComponent("public", isDirectory: true).absoluteURL,
      "the app location must be pinned to the bundled public/ folder")
    XCTAssertNil(descriptor.serverURL, "no remote/dev-server URL may be set")
    XCTAssertEqual(descriptor.urlScheme, InstanceDescriptorDefaults.scheme)
    XCTAssertEqual(descriptor.urlHostname, InstanceDescriptorDefaults.hostname)
    // 4C2R1: the descriptor DEFAULT is `.debug`, which maps to
    // loggingEnabled = isDebug — and the pinned CapacitorBridge.toJs would
    // then print every bridge RESULT payload prefix into native logs. The
    // pin must be the explicit `.none` (mapping to loggingEnabled false).
    XCTAssertEqual(
      descriptor.loggingBehavior, InstanceLoggingBehavior.none,
      "payload logging must be pinned off at the descriptor level")

    // The REAL UIKit loading path — NOT a manual loadView() call (calling
    // loadView() directly bypasses UIKit's view-loading state machine and
    // may leave viewDidLoad never run). Accessing `view` drives UIKit's
    // actual synchronous sequence: loadView() — every hardened hook inside
    // — then viewDidLoad(), whose upstream body requests the first
    // navigation.
    let view = controller.view

    // Ordering proof through the ACTUAL hooks (the recorder observes; it
    // never drives): descriptor → configuration → webview →
    // capacitorDidLoad (guards fully installed, still inside loadView) —
    // all strictly BEFORE viewDidLoad, inside which the first navigation
    // is requested.
    //
    // The controller runs WINDOWLESS here (isolated NativeTests host, no
    // production bootstrap and no test window): that is safe only since
    // the phase-4B3 panel repair — the startup probes are answered
    // headlessly and any ordinary panel completes immediately instead of
    // stalling — which is exactly what the load-finish/DOM-ready proof
    // below exercises.
    let order = controller.marks
    func firstIndex(of mark: String) -> Int {
      guard let index = order.firstIndex(of: mark) else {
        XCTFail("expected hook mark \"\(mark)\", actual order: \(order)")
        return Int.max
      }
      return index
    }
    XCTAssertLessThan(firstIndex(of: "descriptor"), firstIndex(of: "configuration"))
    XCTAssertLessThan(firstIndex(of: "configuration"), firstIndex(of: "webview"))
    XCTAssertLessThan(firstIndex(of: "webview"), firstIndex(of: "capacitorDidLoad"))
    XCTAssertLessThan(
      firstIndex(of: "capacitorDidLoad"), firstIndex(of: "viewDidLoad"),
      "the guards must be fully installed before the first navigation can be requested")
    XCTAssertLessThan(firstIndex(of: "viewDidLoad"), firstIndex(of: "loadRequested"))

    // The REAL upstream assembly happened (not a fake controller): the
    // view IS the WKWebView created through our hook, and the real
    // Capacitor bridge exists.
    let web = try XCTUnwrap(view as? WKWebView, "loadView must install the web view")
    XCTAssertTrue(controller.bridge is CapacitorBridge, "the real Capacitor bridge must exist")
    // 4C2R1: the ACTUAL assembled configuration must carry loggingEnabled
    // false (the `.none` descriptor behavior above): with real session and
    // model replies flowing over the bridge, any other value would let the
    // pinned CapacitorBridge.toJs print result payload prefixes.
    XCTAssertEqual(
      (controller.bridge as? CapacitorBridge)?.config.loggingEnabled, false,
      "the assembled instance configuration must have payload logging disabled")

    // Our confinement owns the local scheme on the view's ACTUAL
    // configuration (WebKit's own introspection — the handler WebKit will
    // really call; upstream's asset handler never reached this object).
    let handler = web.configuration.urlSchemeHandler(forURLScheme: InstanceDescriptorDefaults.scheme)
    XCTAssertTrue(
      handler is KeePublicAssetSchemeHandler,
      "the public asset scheme handler must own the local scheme")

    // WebKit-level policies installed: navigation and UI delegate proxies.
    XCTAssertTrue(
      web.navigationDelegate is KeeNavigationDelegateProxy,
      "the navigation policy proxy must be installed")
    XCTAssertTrue(web.uiDelegate is KeeUIDelegateProxy, "the UI delegate proxy must be installed")

    // The sender-authenticated message guard owns the bridge channel
    // (read-only assembly fact; WebKit exposes no handler enumeration).
    XCTAssertNotNil(controller.messageGuard, "the message guard must be installed")

    // The first navigation — requested only after every guard was in
    // place — must actually COMMIT and the document become ready, not
    // merely have a request observed (phase 4B3). Typed run-loop wait for
    // the load to finish (no KVC predicate strings: the 4B2 predicate
    // waiter timed out while `web.url` was in fact valid), then REAL
    // JavaScript evaluated in the loaded document proves DOM readiness.
    // This also proves the startup prompt probes completed: the bundled
    // native-bridge.js runs while the document loads, and a stalled
    // prompt() would keep the load from ever finishing.
    let loadFinished = spinMainLoop(
      until: { web.url != nil && !web.isLoading }, timeout: 15)
    if !loadFinished {
      XCTFail(
        "the first navigation did not finish loading within 15s — "
          + "url: \(web.url.map { "\($0.scheme ?? "nil")://\($0.host ?? "nil")" } ?? "nil"), "
          + "isLoading: \(web.isLoading), "
          + "estimatedProgress: \(web.estimatedProgress)")
    }
    XCTAssertEqual(
      web.url?.scheme, InstanceDescriptorDefaults.scheme,
      "the first navigation must target the pinned local scheme")
    XCTAssertEqual(
      web.url?.host, InstanceDescriptorDefaults.hostname,
      "the first navigation must target the pinned local host")
    var readyState: String?
    var readyError: Error?
    var evaluatingReadyState = false
    let domReady = spinMainLoop(until: {
      if readyState == "complete" || readyError != nil { return true }
      if !evaluatingReadyState {
        evaluatingReadyState = true
        web.evaluateJavaScript("document.readyState") { result, error in
          readyState = result as? String
          readyError = error
          evaluatingReadyState = false
        }
      }
      return false
    }, timeout: 10)
    XCTAssertTrue(
      domReady,
      "DOM readiness was never observable — the entry document did not finish loading")
    XCTAssertNil(readyError, "evaluating readyState in the entry document failed")
    XCTAssertEqual(
      readyState, "complete",
      "the entry document must actually load (DOM ready), not just be requested")

    // Release: stop the in-flight load; the controller and its web view
    // leave scope with the test.
    web.stopLoading()
  }

  // MARK: - Startup prompt channel (the real prompt() backchannel)

  /** Typed, run-loop-driven bounded wait — no KVC predicate strings. */
  private func spinMainLoop(
    until condition: () -> Bool, timeout: TimeInterval
  ) -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
      if condition() { return true }
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }
    return condition()
  }

  /**
   * A real, isolated WKWebView (non-persistent data store, deliberately
   * NOT in any window) with `KeeUIDelegateProxy` installed exactly as the
   * controller installs it, loaded with a blank document so its own
   * JavaScript can call prompt()/confirm()/alert() — the REAL delegate
   * path, not a direct method call.
   */
  private func makeProxiedPromptWebView(file: StaticString = #filePath, line: UInt = #line) throws -> (WKWebView, KeeUIDelegateProxy) {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 320, height: 480), configuration: configuration)
    let proxy = try XCTUnwrap(
      KeeUIDelegateProxy.install(on: web),
      "the UI delegate proxy must install", file: file, line: line)
    web.loadHTMLString("<!DOCTYPE html><html><body></body></html>", baseURL: nil)
    XCTAssertTrue(
      spinMainLoop(until: { web.url != nil && !web.isLoading }, timeout: 10),
      "the blank prompt fixture document did not load", file: file, line: line)
    return (web, proxy)
  }

  /**
   * Evaluates `javaScript` and waits (bounded) for its completion. A panel
   * whose completion is abandoned (the pre-4B3 stall) surfaces here as a
   * timeout failure with the script named — never an unbounded hang.
   */
  private func awaitJavaScript(
    _ web: WKWebView, _ javaScript: String, timeout: TimeInterval = 10
  ) -> (value: Any?, error: Error?) {
    var value: Any?
    var evaluationError: Error?
    let done = expectation(description: "javascript finished")
    web.evaluateJavaScript(javaScript) { result, error in
      value = result
      evaluationError = error
      done.fulfill()
    }
    let outcome = XCTWaiter.wait(for: [done], timeout: timeout)
    if outcome != .completed {
      XCTFail(
        "javascript did not finish within \(timeout)s — a panel completion "
          + "was abandoned and the script stalled: \(javaScript)")
    }
    return (value, evaluationError)
  }

  func testStartupCapabilityProbesAnswerExactFalseImmediately() throws {
    let (web, proxy) = try makeProxiedPromptWebView()
    // WKWebView holds its UI delegate WEAKLY: the proxy must be retained
    // for the WHOLE evaluation (the 4B3 fixture dropped the only strong
    // reference in the destructuring, WebKit lost the delegate, and every
    // prompt returned null). Identity precondition + explicit lifetime.
    XCTAssertTrue(
      web.uiDelegate === proxy, "the retained proxy must BE the web view's UI delegate")
    defer { withExtendedLifetime(proxy) {} }
    // No presenter exists: a probe that (wrongly) tried to show a dialog
    // would still complete here, but only after the fixed native answers
    // are proven below — the probes must be answered by the host, not by
    // any UI.
    XCTAssertNil(web.window, "the prompt fixture web view must be windowless")
    // The EXACT built-in payloads (native-bridge.js iOS branches): only a
    // return of exactly 'true' enables the cookie/fetch patches, so the
    // fixed 'false' keeps both disabled — immediately, so the document
    // load proceeds (a dialog would have blocked the startup script).
    let cookiesProbe = awaitJavaScript(
      web, "prompt(JSON.stringify({type:'CapacitorCookies.isEnabled'}))")
    XCTAssertNil(cookiesProbe.error)
    XCTAssertEqual(
      cookiesProbe.value as? String, "false",
      "the CapacitorCookies.isEnabled startup probe must be answered 'false'")
    let httpProbe = awaitJavaScript(
      web, "prompt(JSON.stringify({type:'CapacitorHttp'}))")
    XCTAssertNil(httpProbe.error)
    XCTAssertEqual(
      httpProbe.value as? String, "false",
      "the CapacitorHttp startup probe must be answered 'false'")
    // Exact recognized type values only, never prefix granting: a near-miss
    // type is an ordinary prompt and never receives the fixed answer.
    let nearMiss = awaitJavaScript(
      web, "prompt(JSON.stringify({type:'CapacitorCookies.isEnabledX'}))")
    XCTAssertNotEqual(
      nearMiss.value as? String, "false",
      "a prefix-alike type must not be granted the fixed probe answer")
    web.stopLoading()
  }

  func testCookieBackchannelPromptsAreRefusedWithoutExposureOrMutation() throws {
    let (web, proxy) = try makeProxiedPromptWebView()
    // See testStartupCapabilityProbesAnswerExactFalseImmediately: the UI
    // delegate is held weakly by WKWebView — retain the proxy explicitly
    // through the whole evaluation.
    XCTAssertTrue(
      web.uiDelegate === proxy, "the retained proxy must BE the web view's UI delegate")
    defer { withExtendedLifetime(proxy) {} }
    // A clearly TEST-OWNED cookie that exists in the view's own (isolated,
    // non-persistent) store: a compliant get-channel answer would surface
    // it; the refusal must NOT.
    let planted = HTTPCookie(
      properties: [
        .domain: "keeco.test", .path: "/",
        .name: "keeco-prompt-fixture", .value: "prompt-fixture-value",
        .secure: "TRUE",
      ])!
    let plantedDone = expectation(description: "fixture cookie planted")
    web.configuration.websiteDataStore.httpCookieStore.setCookie(planted) {
      plantedDone.fulfill()
    }
    XCTAssertEqual(XCTWaiter.wait(for: [plantedDone], timeout: 10), .completed)
    func currentCookieFacts() -> [String] {
      var facts: [String] = []
      let listed = expectation(description: "cookies listed")
      web.configuration.websiteDataStore.httpCookieStore.getAllCookies { cookies in
        facts = cookies.map { "\($0.name)=\($0.value)" }.sorted()
        listed.fulfill()
      }
      XCTAssertEqual(XCTWaiter.wait(for: [listed], timeout: 10), .completed)
      return facts
    }
    XCTAssertTrue(
      currentCookieFacts().contains("keeco-prompt-fixture=prompt-fixture-value"),
      "the fixture cookie must exist in the isolated store (precondition)")
    let get = awaitJavaScript(
      web, "prompt(JSON.stringify({type:'CapacitorCookies.get'}))")
    XCTAssertNil(get.error)
    XCTAssertEqual(
      get.value as? String, "",
      "the cookie-get backchannel must be refused with an empty answer — no cookie contents may cross it")
    // The set channel must be refused WITHOUT mutating the store.
    let before = currentCookieFacts()
    let set = awaitJavaScript(
      web,
      "prompt(JSON.stringify({type:'CapacitorCookies.set',"
        + "action:'leak=prompt-fixture-value; Domain=keeco.test',domain:'keeco.test'}))")
    XCTAssertNil(set.error)
    XCTAssertEqual(
      set.value as? String, "",
      "the cookie-set backchannel must be refused with an empty answer")
    XCTAssertEqual(
      currentCookieFacts(), before,
      "a refused cookie-set prompt must leave the cookie store untouched")
    web.stopLoading()
  }

  func testPlainPanelsCompleteImmediatelyWithNoPresenter() throws {
    let (web, proxy) = try makeProxiedPromptWebView()
    // See testStartupCapabilityProbesAnswerExactFalseImmediately: retain
    // the weakly-held UI delegate through the whole evaluation.
    XCTAssertTrue(
      web.uiDelegate === proxy, "the retained proxy must BE the web view's UI delegate")
    defer { withExtendedLifetime(proxy) {} }
    XCTAssertNil(web.window, "the prompt fixture web view must be windowless")
    // Ordinary (non-backchannel) panels have no presenter to appear on —
    // they must complete IMMEDIATELY with the cancellation/default result
    // (exactly once), never abandon the callback and stall JavaScript.
    // A cancelled prompt() is JS null, which evaluateJavaScript delivers
    // as NSNull — accept exactly that cancellation value, nothing else.
    let prompt = awaitJavaScript(web, "prompt('ordinary question', 'default')")
    XCTAssertNil(prompt.error)
    XCTAssertTrue(
      prompt.value == nil || prompt.value is NSNull,
      "an unpresentable text panel must cancel with JS null (NSNull), "
        + "not return \(String(describing: prompt.value))")
    let confirm = awaitJavaScript(web, "confirm('ordinary question')")
    XCTAssertNil(confirm.error)
    XCTAssertEqual(
      confirm.value as? Bool, false,
      "an unpresentable confirm panel must answer false, not stall")
    let alert = awaitJavaScript(web, "alert('ordinary message')")
    XCTAssertNil(alert.error, "an unpresentable alert panel must complete, not stall")
    web.stopLoading()
  }
}
