import XCTest
@testable import App

final class KeeNavigationPolicyTests: XCTestCase {
  private let policy = KeeNavigationPolicy()

  func testBundledAppOriginIsAdmitted() {
    XCTAssertEqual(policy.decide(for: URL(string: "capacitor://localhost/index.html")), .allow)
    XCTAssertEqual(policy.decide(for: URL(string: "capacitor://localhost/assets/app.js")), .allow)
  }

  func testRemoteWebsitesAreRefused() {
    XCTAssertEqual(
      policy.decide(for: URL(string: "https://example.com/")), .refuse("origin_not_admitted")
    )
    XCTAssertEqual(
      policy.decide(for: URL(string: "https://localhost:8100/")), .refuse("origin_not_admitted")
    )
  }

  func testOtherSchemesAndHostsAreRefused() {
    XCTAssertEqual(policy.decide(for: URL(string: "file:///etc/passwd")), .refuse("origin_not_admitted"))
    XCTAssertEqual(
      policy.decide(for: URL(string: "data:text/html,hello")), .refuse("origin_not_admitted")
    )
    XCTAssertEqual(
      policy.decide(for: URL(string: "capacitor://evil.example/")), .refuse("origin_not_admitted")
    )
    XCTAssertEqual(policy.decide(for: URL(string: "keeco://open/session")), .refuse("origin_not_admitted"))
  }

  func testAboutBlankIsAdmittedForWebKitInternals() {
    XCTAssertEqual(policy.decide(for: URL(string: "about:blank")), .allow)
    XCTAssertEqual(policy.decide(for: URL(string: "about:srcdoc")), .refuse("origin_not_admitted"))
  }

  func testNilAndMalformedURLsFailClosed() {
    XCTAssertEqual(policy.decide(for: nil), .refuse("no_url"))
    XCTAssertEqual(policy.decide(for: URL(string: "not a url")), .refuse("no_url"))
  }

  func testCustomOriginSetsAdmitThatOriginOnly() {
    let https = KeeNavigationPolicy(allowedOrigins: KeeCoAllowedOrigins(origins: ["https://localhost"]))
    XCTAssertEqual(https.decide(for: URL(string: "https://localhost/app")), .allow)
    XCTAssertEqual(
      https.decide(for: URL(string: "capacitor://localhost/app")), .refuse("origin_not_admitted")
    )
  }

  func testOriginParsingIsCaseInsensitiveAndPortAware() {
    XCTAssertEqual(
      KeeCoAllowedOrigins.origin(of: URL(string: "CAPACITOR://LOCALHOST/path")!),
      "capacitor://localhost"
    )
    XCTAssertEqual(
      KeeCoAllowedOrigins.origin(of: URL(string: "capacitor://localhost:443/path")!),
      "capacitor://localhost:443"
    )
    XCTAssertNil(KeeCoAllowedOrigins.origin(of: URL(string: "capacitor:")!))
  }

  func testAllowlistMatchingIsCaseInsensitive() {
    let allowed = KeeCoAllowedOrigins(origins: ["CAPACITOR://LocalHost"])
    XCTAssertTrue(allowed.allows(URL(string: "capacitor://localhost/x")!))
    XCTAssertFalse(allowed.allows(URL(string: "capacitor://otherhost/x")!))
  }
}
