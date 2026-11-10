import Capacitor
import XCTest
import WebKit
@testable import App

/**
 * Phase-3 sender-authentication tests for the `bridge` message guard.
 *
 * These run against a REAL WKWebView served from a REAL confined scheme
 * handler (the same fixture shape as the asset tests): the main frame is a
 * genuine document at the pinned origin, and subframes are genuine frames
 * whose own documents post DIRECTLY from the child frame's context
 * (phase 3D: the old srcdoc fixture reached through
 * `parent.webkit.messageHandlers.bridge`, whose attribution may be the
 * parent window — that fixture proved nothing about the child-frame gate
 * and is gone). A recording handler stands in for Capacitor's upstream
 * message handler, so a message "passed" exactly when the guard forwarded
 * it — these tests exercise WebKit's actual frame facts (`isMainFrame`,
 * `securityOrigin`, `request.url`), not re-stated predicates. Observers
 * are registered BEFORE the load that posts (a page posts during load, so
 * a post-load observer would wait for a message that already arrived), and
 * every fixture web view uses a non-persistent website data store.
 *
 * Honest scope (phase 3D): the guard authenticates the POSTING FRAME and
 * the web-view identity — it does NOT, and cannot, defend against
 * arbitrary SAME-ORIGIN hostile scripts. Any script running in the
 * admitted main-frame document can call the bridge exactly as the trusted
 * bundle does (same-origin page code can also drive the parent); the
 * containment story for same-origin script is the routed surface itself
 * (a status-only plugin), not the frame gate. No test here claims
 * otherwise.
 */
final class KeeBridgeMessageGuardTests: XCTestCase {
  private static let origins = KeeCoAllowedOrigins.bundled(
    scheme: "capacitor", host: "localhost"
  )

  /** Stands in for Capacitor's WebViewDelegationHandler. */
  private final class RecordingUpstream: NSObject, WKScriptMessageHandler {
    let lock = NSLock()
    private var messages: [[String: Any]] = []
    private var observers: [(String) -> Void] = []

    func onNext(_ observer: @escaping (String) -> Void) {
      lock.lock()
      observers.append(observer)
      lock.unlock()
    }

    var count: Int {
      lock.lock()
      defer { lock.unlock() }
      return messages.count
    }

    var lastPluginId: String? {
      lock.lock()
      defer { lock.unlock() }
      return messages.last?["pluginId"] as? String
    }

    func userContentController(
      _ userContentController: WKUserContentController,
      didReceive message: WKScriptMessage
    ) {
      let body = message.body
      lock.lock()
      if let payload = body as? [String: Any] {
        messages.append(payload)
      }
      let next = observers.isEmpty ? nil : observers.removeFirst()
      lock.unlock()
      next?(String(describing: body))
    }
  }

  private var root: URL!
  private var upstream: RecordingUpstream!
  private var guarder: KeeBridgeMessageGuard!
  private var webView: WKWebView!
  private var otherWebView: WKWebView!

  override func setUpWithError() throws {
    root = try keeTestDirectory("bridge-guard")
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    upstream = RecordingUpstream()
  }

  override func tearDown() {
    webView?.configuration.userContentController.removeAllScriptMessageHandlers()
    otherWebView?.configuration.userContentController.removeAllScriptMessageHandlers()
    webView = nil
    otherWebView = nil
    guarder = nil
    upstream = nil
    try? FileManager.default.removeItem(at: root)
    super.tearDown()
  }

  /** The harness page: a genuine document at the pinned origin whose
   *  main-frame script posts directly, plus a REAL same-origin child
   *  document subframe that posts from ITS OWN context (see `childPage`). */
  private static let page = """
    <!doctype html>
    <html><body>guard-test
    <script>
    window.postMessageToBridge = function (payload) {
      try {
        webkit.messageHandlers.bridge.postMessage(payload);
        return "sent";
      } catch (e) {
        return "threw";
      }
    };
    // Immediately attempt an allowed main-frame call.
    postMessageToBridge({
      type: "message", pluginId: "KeeCoHost", methodName: "getHostStatus",
      callbackId: "cb-main-1", options: {}
    });
    </script>
    <iframe id="frame" src="child.html"></iframe>
    </body></html>
    """

  /** A REAL child-frame document at the pinned origin. Its script posts
   *  DIRECTLY from the child frame's own context (`webkit` here is the
   *  child's own bridge access, never a reach through `parent`), so the
   *  guard's drop decision rests on the frame's actual WKFrameInfo facts
   *  (isMainFrame == false), not on ambiguous parent-window attribution. */
  private static let childPage = """
    <!doctype html>
    <html><body>guard-child
    <script>
    webkit.messageHandlers.bridge.postMessage({
      type: "message", pluginId: "KeeCoHost", methodName: "getHostStatus",
      callbackId: "cb-child-direct", options: {}
    });
    </script>
    </body></html>
    """

  /// Creates a web view whose content controller carries the guard under
  /// the "bridge" name, with the controller installed BEFORE the view is
  /// constructed (configuration mutations after init have no effect). The
  /// guard's identity target is assigned right after, exactly like the
  /// production installer does.
  private func makeGuardedWebView() -> WKWebView {
    let configuration = WKWebViewConfiguration()
    // Non-persistent per-fixture store: no test state outlives the run.
    configuration.websiteDataStore = WKWebsiteDataStore.nonPersistent()
    configuration.setURLSchemeHandler(
      KeePublicAssetSchemeHandler(publicRoot: root, allowedOrigins: Self.origins),
      forURLScheme: "capacitor"
    )
    guarder = KeeBridgeMessageGuard(
      upstream: upstream,
      allowedOrigins: Self.origins,
      allowedRoutes: ["KeeCoHost": ["getHostStatus"]]
    )
    let controller = WKUserContentController()
    controller.add(guarder, name: "bridge")
    configuration.userContentController = controller
    let view = WKWebView(
      frame: CGRect(x: 0, y: 0, width: 320, height: 480), configuration: configuration
    )
    guarder.expectedWebView = view
    return view
  }

  /** Loads `path` and waits for the load. When `forwarding` carries the
   *  pre-registered POSITIVE load-time expectation (registered before this
   *  call, fulfilled when the guard forwards the page's load-time message),
   *  it is awaited TOGETHER with the load — a fulfilled-but-unwaited
   *  expectation is itself an XCTest failure, so the positive proof must be
   *  part of a `wait`, not just observed via the recorder's count. */
  private func loadAndWait(
    _ view: WKWebView, path: String, forwarding positive: XCTestExpectation? = nil
  ) {
    try? Self.page.write(
      to: root.appendingPathComponent(path), atomically: true, encoding: .utf8
    )
    // The harness page embeds the real child-frame document; write it for
    // every load so the child frame genuinely loads and posts from its own
    // context.
    try? Self.childPage.write(
      to: root.appendingPathComponent("child.html"), atomically: true, encoding: .utf8
    )
    let loaded = expectation(description: "load \(path)")
    let delegate = LoadObserver(onFinish: { loaded.fulfill() })
    view.navigationDelegate = delegate
    retainedDelegates.append(delegate)
    view.load(URLRequest(url: URL(string: "capacitor://localhost/\(path)")!))
    if let positive {
      wait(for: [loaded, positive], timeout: 15)
    } else {
      wait(for: [loaded], timeout: 15)
    }
  }

  private var retainedDelegates: [LoadObserver] = []

  private final class LoadObserver: NSObject, WKNavigationDelegate {
    private let onFinish: () -> Void
    init(onFinish: @escaping () -> Void) { self.onFinish = onFinish }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      onFinish()
    }
    func webView(
      _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error
    ) {
      onFinish()
    }
  }

  // MARK: - Plugin exports must match the routing

  func testPluginExportsMatchTheGuardRoutes() {
    // Upstream registerPluginInstance refuses a plugin without
    // CAPBridgedPlugin conformance (verified upstream lines 368-376), and
    // the message guard routes on jsName + method names — pin that the
    // exported surface and the routing are the same names.
    let plugin = KeeCoHostPlugin()
    let bridged = plugin as? CAPBridgedPlugin
    XCTAssertTrue(bridged != nil, "the plugin must conform to CAPBridgedPlugin")
    XCTAssertEqual(plugin.jsName, "KeeCoHost", "jsName must match the guarded route")
    XCTAssertEqual(
      Set(plugin.pluginMethods.map(\.name)), ["getHostStatus", "request", "scanCode", "cancelCodeScan"],
      "the exported methods must match the guarded route"
    )
    let routes = KeeCoBridgeViewController().allowedMessageRoutes
    XCTAssertEqual(
      routes[plugin.jsName],
      Set(plugin.pluginMethods.map(\.name)),
      "the view controller's guard routes must equal the plugin exports"
    )
  }

  // MARK: - Tests

  func testMainFrameForwardedDirectChildFrameDropped() throws {
    webView = makeGuardedWebView()
    // The observer is registered BEFORE the load: the page posts its
    // main-frame message during load, and a post-load observer would miss
    // it (the child frame's direct copy is the drop-under-test).
    let forwarded = expectation(description: "one forwarded message")
    upstream.onNext { _ in forwarded.fulfill() }
    loadAndWait(webView, path: "guard.html", forwarding: forwarded)

    XCTAssertEqual(upstream.count, 1, "the main-frame message is forwarded")
    XCTAssertEqual(upstream.lastPluginId, "KeeCoHost")

    // The DIRECT post from the real child document (its own context at the
    // pinned origin — dropped on the frame facts, not on URL string
    // checks) must never arrive: a grace window for the inverted claim.
    let quiet = expectation(description: "no child-frame forwarding")
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { quiet.fulfill() }
    wait(for: [quiet], timeout: 5)
    XCTAssertEqual(
      upstream.count, 1,
      "a direct post from a real child frame must not reach the bridge"
    )
  }

  func testSameOriginChildActingThroughTheParentIsForwarded() throws {
    // Phase 3D honesty pin, the OTHER half of the frame story: same-origin
    // child code CAN act through the parent's JS — a post issued via
    // `parent.postMessageToBridge(...)` EXECUTES in the admitted main frame
    // and is forwarded. The guard authenticates the POSTING FRAME and the
    // web-view identity, not script provenance, so protection against
    // hostile SAME-ORIGIN script is explicitly NOT a claim of this design;
    // the containment for same-origin script is the routed, status-only
    // plugin surface itself.
    webView = makeGuardedWebView()
    let mediatedPage = """
    <!doctype html>
    <html><body>guard-mediated
    <script>
    window.postMessageToBridge = function (payload) {
      webkit.messageHandlers.bridge.postMessage(payload);
    };
    postMessageToBridge({
      type: "message", pluginId: "KeeCoHost", methodName: "getHostStatus",
      callbackId: "cb-main-1", options: {}
    });
    </script>
    <iframe id="frame" src="child-mediated.html"></iframe>
    </body></html>
    """
    let mediatedChild = """
    <!doctype html>
    <html><body>guard-child-mediated
    <script>
    // Acts THROUGH the parent: the post runs in the parent's (main frame's)
    // context. This is the documented, forwarded behavior — see the test
    // comment above for why that is honest rather than a hole to hide.
    parent.postMessageToBridge({
      type: "message", pluginId: "KeeCoHost", methodName: "getHostStatus",
      callbackId: "cb-via-parent", options: {}
    });
    </script>
    </body></html>
    """
    try? mediatedPage.write(
      to: root.appendingPathComponent("mediated.html"), atomically: true, encoding: .utf8
    )
    try? mediatedChild.write(
      to: root.appendingPathComponent("child-mediated.html"), atomically: true, encoding: .utf8
    )
    let loaded = expectation(description: "load mediated.html")
    let delegate = LoadObserver(onFinish: { loaded.fulfill() })
    webView.navigationDelegate = delegate
    retainedDelegates.append(delegate)
    webView.load(URLRequest(url: URL(string: "capacitor://localhost/mediated.html")!))
    wait(for: [loaded], timeout: 15)
    // Grace window for the child frame's parent-mediated post (it may land
    // after the main document's didFinish — no ordering claim here).
    let settled = expectation(description: "mediated grace window")
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { settled.fulfill() }
    wait(for: [settled], timeout: 5)
    XCTAssertEqual(
      upstream.count, 2,
      "a parent-mediated post runs in the main frame and is forwarded — no hostile-script claim"
    )
  }

  func testUnlistedPluginsCordovaAndUnknownTypesAreDropped() throws {
    webView = makeGuardedWebView()
    let allowed = expectation(description: "allowed load-time message")
    upstream.onNext { _ in allowed.fulfill() }
    loadAndWait(webView, path: "guard-dropped.html", forwarding: allowed)
    let baseline = upstream.count

    let evaluated = expectation(description: "dropped-message evaluation")
    webView.evaluateJavaScript(
      """
      JSON.stringify([
        postMessageToBridge({type: "message", pluginId: "Console",
                             methodName: "log", callbackId: "cb-1", options: {msg: "x"}}),
        postMessageToBridge({type: "message", pluginId: "CapacitorCookies",
                             methodName: "getCookies", callbackId: "cb-2", options: {}}),
        postMessageToBridge({type: "message", pluginId: "KeeCoHost",
                             methodName: "invokeSql", callbackId: "cb-3", options: {}}),
        postMessageToBridge({type: "cordova", pluginId: "cdv", methodName: "m",
                             callbackId: "cb-4", options: {}}),
        postMessageToBridge({type: "js.error", message: "leak attempt"}),
        postMessageToBridge({type: "surprise", anything: 1})
      ])
      """
    ) { _, error in
      XCTAssertNil(error, "all posts must be deliverable (dropping is silent)")
      evaluated.fulfill()
    }
    wait(for: [evaluated], timeout: 10)

    let quiet = expectation(description: "no dropped message forwarded")
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { quiet.fulfill() }
    wait(for: [quiet], timeout: 5)
    XCTAssertEqual(
      upstream.count, baseline,
      "unlisted plugins/methods, cordova, js.error and unknown types must all be dropped"
    )
  }

  func testMalformedAndOversizeEnvelopesAreDropped() throws {
    webView = makeGuardedWebView()
    let allowed = expectation(description: "allowed load-time message")
    upstream.onNext { _ in allowed.fulfill() }
    loadAndWait(webView, path: "guard-shape.html", forwarding: allowed)
    let baseline = upstream.count

    // Phase 3B: the guard bounds the WHOLE envelope (exact key set,
    // non-empty callbackId, dictionary options, serialized size), not just
    // the three routed strings.
    let evaluated = expectation(description: "shape-violation evaluation")
    webView.evaluateJavaScript(
      """
      JSON.stringify([
        // Extra unknown field.
        postMessageToBridge({type: "message", pluginId: "KeeCoHost",
                             methodName: "getHostStatus", callbackId: "cb-x",
                             options: {}, extra: "field"}),
        // Missing options entirely.
        postMessageToBridge({type: "message", pluginId: "KeeCoHost",
                             methodName: "getHostStatus", callbackId: "cb-x"}),
        // Options not a dictionary.
        postMessageToBridge({type: "message", pluginId: "KeeCoHost",
                             methodName: "getHostStatus", callbackId: "cb-x",
                             options: "not-a-dictionary"}),
        // Empty callback id.
        postMessageToBridge({type: "message", pluginId: "KeeCoHost",
                             methodName: "getHostStatus", callbackId: "",
                             options: {}}),
        // Oversize options payload (beyond the whole-envelope bound).
        postMessageToBridge({type: "message", pluginId: "KeeCoHost",
                             methodName: "getHostStatus", callbackId: "cb-x",
                             options: {blob: "b".repeat(16384)}})
      ])
      """
    ) { _, error in
      XCTAssertNil(error, "all posts must be deliverable (dropping is silent)")
      evaluated.fulfill()
    }
    wait(for: [evaluated], timeout: 10)

    let quiet = expectation(description: "no malformed message forwarded")
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { quiet.fulfill() }
    wait(for: [quiet], timeout: 5)
    XCTAssertEqual(
      upstream.count, baseline,
      "malformed or oversize envelopes must all be dropped"
    )
  }

  func testForeignWebViewIdentityIsDropped() throws {
    // One guard, one shared content controller, TWO web views at the same
    // pinned origin. The guard's identity target is view A only: view B's
    // byte-identical, origin-identical message must be dropped — proving
    // the identity check is what separates them, not the URL facts.
    let controller = WKUserContentController()
    guarder = KeeBridgeMessageGuard(
      upstream: upstream,
      allowedOrigins: Self.origins,
      allowedRoutes: ["KeeCoHost": ["getHostStatus"]]
    )
    controller.add(guarder, name: "bridge")

    let configurationA = WKWebViewConfiguration()
    configurationA.websiteDataStore = WKWebsiteDataStore.nonPersistent()
    configurationA.setURLSchemeHandler(
      KeePublicAssetSchemeHandler(publicRoot: root, allowedOrigins: Self.origins),
      forURLScheme: "capacitor"
    )
    configurationA.userContentController = controller
    webView = WKWebView(
      frame: CGRect(x: 0, y: 0, width: 320, height: 480), configuration: configurationA
    )
    guarder.expectedWebView = webView

    let configurationB = WKWebViewConfiguration()
    configurationB.websiteDataStore = WKWebsiteDataStore.nonPersistent()
    configurationB.setURLSchemeHandler(
      KeePublicAssetSchemeHandler(publicRoot: root, allowedOrigins: Self.origins),
      forURLScheme: "capacitor"
    )
    configurationB.userContentController = controller
    otherWebView = WKWebView(
      frame: CGRect(x: 0, y: 0, width: 320, height: 480), configuration: configurationB
    )

    // A's page posts an allowed main-frame message on load; the observer
    // is registered BEFORE the load.
    let allowed = expectation(description: "webview A allowed message")
    upstream.onNext { _ in allowed.fulfill() }
    loadAndWait(webView, path: "guard.html", forwarding: allowed)
    XCTAssertEqual(upstream.count, 1)

    // B posts a byte-identical, origin-identical message on its own load.
    let pageB = """
    <!doctype html><html><body>b<script>
    webkit.messageHandlers.bridge.postMessage({
      type: "message", pluginId: "KeeCoHost", methodName: "getHostStatus",
      callbackId: "cb-b", options: {}
    });
    </script></body></html>
    """
    try? pageB.write(
      to: root.appendingPathComponent("b.html"), atomically: true, encoding: .utf8
    )
    let loadedB = expectation(description: "load b.html")
    let delegateB = LoadObserver(onFinish: { loadedB.fulfill() })
    otherWebView.navigationDelegate = delegateB
    retainedDelegates.append(delegateB)
    otherWebView.load(URLRequest(url: URL(string: "capacitor://localhost/b.html")!))
    wait(for: [loadedB], timeout: 15)

    let quiet = expectation(description: "foreign webview message dropped")
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { quiet.fulfill() }
    wait(for: [quiet], timeout: 5)
    XCTAssertEqual(upstream.count, 1, "a different web view must never reach the bridge")
  }

  func testDenyAllWiringDropsEverything() throws {
    // The fail-closed wiring path: a guard with NO routes forwards
    // nothing, even for the one otherwise-allowed plugin method.
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = WKWebsiteDataStore.nonPersistent()
    configuration.setURLSchemeHandler(
      KeePublicAssetSchemeHandler(publicRoot: root, allowedOrigins: Self.origins),
      forURLScheme: "capacitor"
    )
    guarder = KeeBridgeMessageGuard(
      upstream: upstream,
      allowedOrigins: Self.origins,
      allowedRoutes: [:]
    )
    let controller = WKUserContentController()
    controller.add(guarder, name: "bridge")
    configuration.userContentController = controller
    webView = WKWebView(
      frame: CGRect(x: 0, y: 0, width: 320, height: 480), configuration: configuration
    )
    guarder.expectedWebView = webView
    loadAndWait(webView, path: "guard.html")

    let quiet = expectation(description: "deny-all grace window")
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { quiet.fulfill() }
    wait(for: [quiet], timeout: 5)
    XCTAssertEqual(upstream.count, 0, "the deny-all wiring must forward nothing")
  }

  // MARK: - The native-bridge request route (phase 4C2)

  /// The bridge-route harness page: the MAIN frame posts one request-route
  /// message during load; the real child document posts one directly from
  /// its own context. Same genuine-frame shape as the fixtures above.
  private static let requestPage = """
    <!doctype html>
    <html><body>guard-request
    <script>
    window.postMessageToBridge = function (payload) {
      try {
        webkit.messageHandlers.bridge.postMessage(payload);
        return "sent";
      } catch (e) {
        return "threw";
      }
    };
    postMessageToBridge({
      type: "message", pluginId: "KeeCoHost", methodName: "request",
      callbackId: "cb-bridge-main", options: {envelope: {}}
    });
    </script>
    <iframe id="frame" src="child-request.html"></iframe>
    </body></html>
    """

  private static let requestChildPage = """
    <!doctype html>
    <html><body>guard-request-child
    <script>
    webkit.messageHandlers.bridge.postMessage({
      type: "message", pluginId: "KeeCoHost", methodName: "request",
      callbackId: "cb-bridge-child", options: {envelope: {}}
    });
    </script>
    </body></html>
    """

  func testRequestRouteForwardedFromMainFrameDirectChildFrameDropped() throws {
    // The same routes the production controller installs now.
    guarder = KeeBridgeMessageGuard(
      upstream: upstream,
      allowedOrigins: Self.origins,
      allowedRoutes: KeeCoBridgeViewController().allowedMessageRoutes
    )
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = WKWebsiteDataStore.nonPersistent()
    configuration.setURLSchemeHandler(
      KeePublicAssetSchemeHandler(publicRoot: root, allowedOrigins: Self.origins),
      forURLScheme: "capacitor"
    )
    let controller = WKUserContentController()
    controller.add(guarder, name: "bridge")
    configuration.userContentController = controller
    let view = WKWebView(
      frame: CGRect(x: 0, y: 0, width: 320, height: 480), configuration: configuration
    )
    guarder.expectedWebView = view
    webView = view

    // Observer registered BEFORE the load: the page posts during load.
    let forwarded = expectation(description: "main-frame request forwarded")
    upstream.onNext { _ in forwarded.fulfill() }
    try? Self.requestPage.write(
      to: root.appendingPathComponent("request.html"), atomically: true, encoding: .utf8)
    try? Self.requestChildPage.write(
      to: root.appendingPathComponent("child-request.html"), atomically: true, encoding: .utf8)
    let loaded = expectation(description: "load request.html")
    let delegate = LoadObserver(onFinish: { loaded.fulfill() })
    view.navigationDelegate = delegate
    retainedDelegates.append(delegate)
    view.load(URLRequest(url: URL(string: "capacitor://localhost/request.html")!))
    wait(for: [loaded, forwarded], timeout: 15)
    XCTAssertEqual(upstream.count, 1, "the main-frame request-route message is forwarded")

    // The child frame's DIRECT request-route post must never arrive.
    let quiet = expectation(description: "no child-frame request forwarding")
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { quiet.fulfill() }
    wait(for: [quiet], timeout: 5)
    XCTAssertEqual(
      upstream.count, 1,
      "a direct request-route post from a real child frame must not reach the bridge"
    )
  }

  func testRequestRouteBodyBoundIsCoherentAndByteCounted() throws {
    // The request route alone carries an envelope up to the shared 256 KiB
    // contract bound plus the fixed wrapper overhead; every OTHER route
    // keeps the 8 KiB whole-envelope bound, and the bounds count UTF-8
    // BYTES (multibyte content cannot slip under a code-unit bound).
    guarder = KeeBridgeMessageGuard(
      upstream: upstream,
      allowedOrigins: Self.origins,
      allowedRoutes: KeeCoBridgeViewController().allowedMessageRoutes
    )
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = WKWebsiteDataStore.nonPersistent()
    configuration.setURLSchemeHandler(
      KeePublicAssetSchemeHandler(publicRoot: root, allowedOrigins: Self.origins),
      forURLScheme: "capacitor"
    )
    let controller = WKUserContentController()
    controller.add(guarder, name: "bridge")
    configuration.userContentController = controller
    let view = WKWebView(
      frame: CGRect(x: 0, y: 0, width: 320, height: 480), configuration: configuration
    )
    guarder.expectedWebView = view
    webView = view
    let loaded = expectation(description: "load guard.html")
    let delegate = LoadObserver(onFinish: { loaded.fulfill() })
    view.navigationDelegate = delegate
    retainedDelegates.append(delegate)
    try? Self.page.write(
      to: root.appendingPathComponent("guard.html"), atomically: true, encoding: .utf8)
    try? Self.childPage.write(
      to: root.appendingPathComponent("child.html"), atomically: true, encoding: .utf8)
    view.load(URLRequest(url: URL(string: "capacitor://localhost/guard.html")!))
    wait(for: [loaded], timeout: 15)
    let baseline = upstream.count

    func post(_ javaScript: String) {
      let evaluated = expectation(description: "post evaluation")
      view.evaluateJavaScript(javaScript) { _, error in
        XCTAssertNil(error, "the post must be deliverable (dropping is silent)")
        evaluated.fulfill()
      }
      wait(for: [evaluated], timeout: 10)
    }

    // 1) An at-contract envelope (~200 KiB ASCII) is forwarded on the
    //    request route — OBJECT transport (4C2R1): the envelope crosses as
    //    the JSON object itself under the single `envelope` option.
    let bigForwarded = expectation(description: "200KiB request forwarded")
    upstream.onNext { _ in bigForwarded.fulfill() }
    post(
      "postMessageToBridge({type: 'message', pluginId: 'KeeCoHost',"
        + " methodName: 'request', callbackId: 'cb-big',"
        + " options: {envelope: {junk: 'a'.repeat(200 * 1024)}}})")
    wait(for: [bigForwarded], timeout: 5)
    XCTAssertEqual(upstream.count, baseline + 1, "an at-contract envelope must be forwarded")

    // 2) Over the wrapper bound (~258 KiB) the whole message is dropped.
    post(
      "postMessageToBridge({type: 'message', pluginId: 'KeeCoHost',"
        + " methodName: 'request', callbackId: 'cb-huge',"
        + " options: {envelope: {junk: 'a'.repeat(258 * 1024)}}})")

    // 3) Multibyte content is measured in BYTES: 90 000 'あ' are 90 000
    //    UTF-16 code units (well under any code-unit bound) but 270 000
    //    UTF-8 bytes — over the wrapper bound, dropped.
    post(
      "postMessageToBridge({type: 'message', pluginId: 'KeeCoHost',"
        + " methodName: 'request', callbackId: 'cb-multi',"
        + " options: {envelope: {junk: '\\u3042'.repeat(90000)}}})")

    // 4) The bound is NOT widened for other routes: a 9 KiB options blob
    //    on getHostStatus is still dropped (8 KiB whole-envelope bound).
    post(
      "postMessageToBridge({type: 'message', pluginId: 'KeeCoHost',"
        + " methodName: 'getHostStatus', callbackId: 'cb-status',"
        + " options: {blob: 'b'.repeat(9 * 1024)}})")

    let quiet = expectation(description: "no over-bound message forwarded")
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { quiet.fulfill() }
    wait(for: [quiet], timeout: 5)
    XCTAssertEqual(
      upstream.count, baseline + 1,
      "over-bound, multibyte-over-bound and non-request-route oversize messages must be dropped"
    )
  }
}
