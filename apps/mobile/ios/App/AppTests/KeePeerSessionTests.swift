import Foundation
import Security
import XCTest
@testable import App

/// Real shared trusted bundle → native mutual TLS → independent desktop Session owner.
final class KeePeerSessionTests: XCTestCase {
  private func invoke(_ engine: KeeTrustedAbiEngine, _ entry: String, _ input: [String: Any]? = nil) async throws -> [String: Any] {
    let json = try input.map { String(data: try JSONSerialization.data(withJSONObject: $0), encoding: .utf8)! }
    let result: KeeTrustedAbiEngine.Settlement = await withCheckedContinuation { continuation in
      engine.invoke(entry, payloadJSON: json, deadlineMs: 45000) { continuation.resume(returning: $0) }
    }
    guard result.failureCode == nil, let body = result.resultJSON,
      let value = try JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any]
    else { throw KeePeerTls.Refusal(code: result.failureCode ?? "test_response_invalid") }
    return value
  }
  private func command(_ engine: KeeTrustedAbiEngine, _ action: String, _ input: [String: Any] = [:]) async throws -> [String: Any] {
    try await invoke(engine, "peer.command", ["action": action, "input": input])
  }
  func testContinuesOriginalDesktopSession() async throws {
    guard let origin = ProcessInfo.processInfo.environment["KEECO_PEER_FIXTURE_ORIGIN"],
      origin.range(of: "^http://127\\.0\\.0\\.1:[0-9]+$", options: .regularExpression) != nil
    else { throw XCTSkip("isolated desktop fixture required") }
    let directory = try keeTestDirectory("peer-session")
    let namespace = "test.keeco.peer.session.\(ProcessInfo.processInfo.globallyUniqueString)"
    let database = try KeeSqliteDatabase(path: directory.appendingPathComponent("identity.sqlite").path)
    let vault = KeeCredentialVault(keychainStore: KeeKeychainStore(backend: FakeKeychainBackend(), service: namespace))
    let engine = KeeTrustedAbiEngine(carrierSource: try XCTUnwrap(KeeTrustedAbiEngine.carrierSource(bundle: .main)),
      sqlite: KeeSqliteDatabaseEdge(database: database), nativeVault: vault, peerNamespace: namespace,
      clock: { Date().timeIntervalSince1970 * 1000 })
    addTeardownBlock {
      await withCheckedContinuation { done in engine.close { _ in done.resume() } }
      await withCheckedContinuation { done in engine.teardown { done.resume() } }
      XCTAssertTrue(database.isClosed)
      if database.isClosed { try FileManager.default.removeItem(at: directory) }
      SecItemDelete([kSecClass: kSecClassKey, kSecAttrLabel: namespace] as CFDictionary)
      SecItemDelete([kSecClass: kSecClassGenericPassword, kSecAttrService: namespace] as CFDictionary)

    }
    let initialized: Result<Void, KeeTrustedAbiEngine.LifecycleFailure> = await withCheckedContinuation { done in
      engine.initialize(sessionTtlMs: 43_200_000, rememberMeTtlMs: 2_592_000_000) { done.resume(returning: $0) }
    }
    try initialized.get()
    let account = try await invoke(engine, "account.bootstrap", ["userAgent": "isolated-ios-peer"])
    func fixture(_ path: String) async throws -> [String: Any] {
      let session = URLSession(configuration: .ephemeral)
      defer { session.invalidateAndCancel() }
      let (data, response) = try await session.data(from: URL(string: origin + path)!)
      guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw KeePeerTls.Refusal(code: "test_fixture_failed") }
      return try JSONSerialization.jsonObject(with: data) as! [String: Any]
    }
    let fixtureNetwork = try await fixture("/network")
    let networks = try await command(engine, "interfaces")["addresses"] as? [[String: Any]] ?? []
    let network = try XCTUnwrap(networks.first { $0["family"] as? String == "IPv4" && $0["internal"] as? Bool == false && $0["address"] as? String == fixtureNetwork["address"] as? String })
    let configured = try await command(engine, "configure", ["label": "Native iPhone", "interfaceName": network["interfaceName"]!, "address": network["address"]!, "port": 0, "enabled": true])
    let deviceId = (configured["device"] as? [String: Any])?["deviceId"] as? String
    XCTAssertNotNil(deviceId, "native listener did not configure: \(configured["code"] ?? "unknown")")
    let invitation = try await fixture("/invitation")
    XCTAssertNotEqual(account["accountId"] as? String, invitation["accountId"] as? String)
    let pair = try await command(engine, "join", ["code": invitation["code"]!])
    let pairingId = try XCTUnwrap(pair["pairingId"] as? String, "join refused: \(pair["code"] ?? "unknown")")
    let granted = try await fixture("/grant?pairingId=\(pairingId)")
    _ = try await command(engine, "sync", ["pairingId": pairingId])
    let sessionId = try XCTUnwrap(granted["sessionId"] as? String)
    let grantId = try XCTUnwrap(granted["grantId"] as? String)
    let target = try XCTUnwrap(granted["deviceId"] as? String)
    let groups = try await command(engine, "sessions-list")
    XCTAssertTrue(String(describing: groups).contains(sessionId))
    func request(_ path: String, method: String = "GET", body: [String: Any]? = nil) async throws -> [String: Any] {
      var input: [String: Any] = ["version": 1, "pairingId": pairingId, "grantId": grantId, "targetDeviceId": target,
        "sessionId": sessionId, "path": path, "method": method, "query": [:]]
      if let body { input["body"] = body }
      return try await command(engine, "sessions-request", input)
    }
    let draft = try await request("/api/v1/session-drafts", method: "POST", body: [:])
    let token = try XCTUnwrap((draft["body"] as? [String: Any])?["submissionToken"] as? String)
    let sent = try await request("/api/v1/session-inputs", method: "POST", body: ["submissionToken": token, "sessionId": sessionId, "kind": "advance", "text": "Native iPhone continues the original session", "attachmentVersionIds": []])
    XCTAssertEqual(sent["status"] as? Int, 202)
    var answered = false
    for _ in 0..<30 {
      if String(describing: try await request("/api/v1/sessions/\(sessionId)/items")).contains("Native remote answer") { answered = true; break }
      try await Task.sleep(nanoseconds: 1_000_000_000)
    }
    XCTAssertTrue(answered)
    let local = try await invoke(engine, "session.list")
    XCTAssertEqual((local["sessions"] as? [Any])?.count, 0)
    let suspended: Result<Void, KeeTrustedAbiEngine.LifecycleFailure> = await withCheckedContinuation { done in engine.suspend { done.resume(returning: $0) } }
    try suspended.get()
    let resumed: Result<Void, KeeTrustedAbiEngine.LifecycleFailure> = await withCheckedContinuation { done in engine.resume { done.resume(returning: $0) } }
    try resumed.get()
    let status = try await command(engine, "status")
    XCTAssertEqual((status["device"] as? [String: Any])?["deviceId"] as? String, deviceId)
    let detail = try await request("/api/v1/sessions/\(sessionId)")
    XCTAssertEqual(detail["status"] as? Int, 200)
    _ = try await fixture("/revoke?pairingId=\(pairingId)&grantId=\(grantId)")
    let denied = try await request("/api/v1/sessions/\(sessionId)")
    XCTAssertEqual(denied["ok"] as? Bool, false)
    XCTAssertEqual(denied["status"] as? Int, 403)
  }
}
