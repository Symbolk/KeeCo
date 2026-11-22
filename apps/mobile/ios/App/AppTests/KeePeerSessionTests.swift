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
  private func makeOwner() async throws -> KeeTrustedAbiEngine {
    let directory = try keeTestDirectory("peer-session")
    let namespace = "test.keeco.peer.session.\(ProcessInfo.processInfo.globallyUniqueString)"
    let database = try KeeSqliteDatabase(path: directory.appendingPathComponent("identity.sqlite").path)
    let vault = KeeCredentialVault(keychainStore: KeeKeychainStore(service: namespace))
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
    if case .failure(let failure) = initialized {
      XCTFail("Trusted engine initialize failed: \(failure.code): \(failure.detail)")
      throw failure
    }
    return engine
  }

  func testFreshOwnersPairUsingTheDisplayedQRCodeAndAutomaticWiFiSelection() async throws {
    let first = try await makeOwner()
    let second = try await makeOwner()
    _ = try await invoke(first, "owner.bootstrap", ["userAgent": "isolated-first-ios-peer"])
    _ = try await invoke(second, "owner.bootstrap", ["userAgent": "isolated-second-ios-peer"])
    let network = try await command(first, "prepare", ["label": "iPhone A"])
    XCTAssertEqual(network["listener"] as? String, "listening", String(describing: network["code"]))
    let invitation = try await command(first, "invite")
    let qr = try XCTUnwrap(invitation["qrCode"] as? String)
    let preview = try await command(second, "preview", ["code": qr])
    XCTAssertEqual(preview["label"] as? String, "iPhone A", String(describing: preview["code"]))
    let prepared = try await command(second, "prepare", ["code": qr])
    XCTAssertEqual(prepared["listener"] as? String, "listening")
    let joined = try await command(second, "join", ["code": qr])
    let id = try XCTUnwrap(joined["pairingId"] as? String, String(describing: joined["code"]))
    _ = try await command(first, "decide", ["pairingId": id, "approve": true])
    _ = try await command(second, "sync", ["pairingId": id])
    for engine in [first, second] {
      let status = try await command(engine, "status")
      let pairs = try XCTUnwrap(status["pairs"] as? [[String: Any]])
      let pair = try XCTUnwrap(pairs.first { $0["id"] as? String == id })
      XCTAssertEqual(pair["state"] as? String, "paired")
      XCTAssertEqual(pair["acknowledged"] as? Bool, true)
      XCTAssertEqual((pair["grants"] as? [[String: Any]])?.count, 0)
    }
  }

  /// The other two owners issue fresh invitations and confirm this phone
  /// independently. The operator passes test-owned codes over the USB test plan.
  func testPairsWithTwoIndependentLANDevices() async throws {
    guard let wire = ProcessInfo.processInfo.environment["KEECO_LOCAL_QR_FIXTURES"] else {
      throw XCTSkip("Requires independent desktop and phone test owners")
    }
    let codes = try JSONDecoder().decode([String].self, from: Data(wire.utf8))
    XCTAssertEqual(codes.count, 2)
    let engine = try await makeOwner()
    _ = try await invoke(engine, "owner.bootstrap", ["userAgent": "isolated-ios-multiple-peers"])
    var ids = Set<String>()
    for code in codes {
      let preview = try await command(engine, "preview", ["code": code])
      _ = try XCTUnwrap(preview["deviceId"] as? String, String(describing: preview["code"]))
      _ = try await command(engine, "prepare", ["code": code, "label": "KeeCo 三端联测"])
      let joined = try await command(engine, "join", ["code": code])
      let id = try XCTUnwrap(joined["pairingId"] as? String, String(describing: joined["code"]))
      ids.insert(id)
      var confirmed = false
      for _ in 0..<24 {
        _ = try await command(engine, "sync", ["pairingId": id])
        let status = try await command(engine, "status")
        let row = (status["pairs"] as? [[String: Any]])?.first { $0["id"] as? String == id }
        if row?["state"] as? String == "paired" && row?["acknowledged"] as? Bool == true {
          confirmed = true
          break
        }
        try await Task.sleep(nanoseconds: 500_000_000)
      }
      XCTAssertTrue(confirmed, "Peer confirmation did not complete")
    }
    XCTAssertEqual(ids.count, 2)
    let status = try await command(engine, "status")
    XCTAssertEqual((status["pairs"] as? [[String: Any]])?.filter {
      ids.contains($0["id"] as? String ?? "") && $0["state"] as? String == "paired"
    }.count, 2)
  }

  func testContinuesOriginalDesktopSession() async throws {
    let environment = ProcessInfo.processInfo.environment
    guard let origin = environment["KEECO_PEER_FIXTURE_ORIGIN"],
      let controlToken = environment["KEECO_PEER_CONTROL_TOKEN"], controlToken.count >= 32,
      let controlURL = URL(string: origin), controlURL.scheme == "http",
      let controlHost = controlURL.host,
      controlHost == "127.0.0.1" || controlHost.hasPrefix("192.168.") || controlHost.hasPrefix("10.")
    else { throw XCTSkip("isolated real-model desktop host and control token required") }
    let engine = try await makeOwner()
    let account = try await invoke(engine, "owner.bootstrap", ["userAgent": "isolated-ios-peer"])
    func fixture(_ path: String) async throws -> [String: Any] {
      let configuration = URLSessionConfiguration.ephemeral
      configuration.waitsForConnectivity = true
      configuration.timeoutIntervalForResource = 90
      let session = URLSession(configuration: configuration)
      defer { session.invalidateAndCancel() }
      var request = URLRequest(url: URL(string: origin + path)!)
      request.setValue("Bearer " + controlToken, forHTTPHeaderField: "Authorization")
      let (data, response) = try await session.data(for: request)
      guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw KeePeerTls.Refusal(code: "test_fixture_failed") }
      return try JSONSerialization.jsonObject(with: data) as! [String: Any]
    }
    let fixtureNetwork = try await fixture("/network")
    let networks = try await command(engine, "interfaces")["addresses"] as? [[String: Any]] ?? []
    let network = try XCTUnwrap(networks.first {
      guard $0["family"] as? String == "IPv4", $0["internal"] as? Bool == false else { return false }
      #if targetEnvironment(simulator)
      return $0["address"] as? String == fixtureNetwork["address"] as? String
      #else
      return $0["interfaceName"] as? String == "en0"
      #endif
    }, "No usable Wi-Fi interface; connect the phone and Mac to the same network")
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
    func request(_ path: String, method: String = "GET", body: [String: Any]? = nil, query: [String: String] = [:]) async throws -> [String: Any] {
      var input: [String: Any] = ["version": 1, "pairingId": pairingId, "grantId": grantId, "targetDeviceId": target,
        "sessionId": sessionId, "path": path, "method": method, "query": query]
      if let body { input["body"] = body }
      return try await command(engine, "sessions-request", input)
    }
    let initialEvents = try await request("/api/v1/sessions/\(sessionId)/events", query: ["from": "head", "previewSeq": "0"])
    XCTAssertEqual(initialEvents["status"] as? Int, 200)
    let initialCursor = try XCTUnwrap((initialEvents["body"] as? [String: Any])?["cursor"] as? String)
    let draft = try await request("/api/v1/session-drafts", method: "POST", body: [:])
    let token = try XCTUnwrap((draft["body"] as? [String: Any])?["submissionToken"] as? String)
    let sent = try await request("/api/v1/session-inputs", method: "POST", body: ["submissionToken": token, "sessionId": sessionId, "kind": "advance", "text": "用中文写约四百字介绍海洋潮汐，最后一行写出 17 + 28 的结果。不要调用工具。", "attachmentVersionIds": []])
    XCTAssertEqual(sent["status"] as? Int, 202)
    var answered = false
    var previewSeq = 0
    var eventCursor = initialCursor
    var textPreviewCount = 0
    var previewBeforeFinal = false
    for _ in 0..<480 {
      let streaming = try await request("/api/v1/sessions/\(sessionId)/events", query: ["cursor": eventCursor, "previewSeq": String(previewSeq)])
      XCTAssertEqual(streaming["status"] as? Int, 200)
      let streamBody = try XCTUnwrap(streaming["body"] as? [String: Any])
      eventCursor = streamBody["cursor"] as? String ?? eventCursor
      previewSeq = streamBody["nextPreviewSeq"] as? Int ?? previewSeq
      for preview in streamBody["previews"] as? [[String: Any]] ?? [] {
        let frame = try XCTUnwrap(preview["frame"] as? [String: Any])
        XCTAssertEqual(frame["sessionId"] as? String, sessionId)
        if (frame["contentKind"] as? String ?? "text") == "text", let delta = frame["delta"] as? String, !delta.isEmpty { textPreviewCount += 1 }
      }
      let response = try await request("/api/v1/sessions/\(sessionId)/items")
      let body = response["body"] as? [String: Any]
      let items = body?["items"] as? [[String: Any]] ?? []
      if items.contains(where: { item in
        guard item["kind"] as? String == "agent_message",
          let payload = item["payload"] as? [String: Any] else { return false }
        return String(describing: payload).contains("45")
      }) { answered = true; break }
      if textPreviewCount > 0 { previewBeforeFinal = true }
      try await Task.sleep(nanoseconds: 750_000_000)
    }
    XCTAssertTrue(answered, "No actual model answer received on the phone")
    XCTAssertGreaterThan(textPreviewCount, 0, "The phone must receive actual text while the model is generating")
    XCTAssertTrue(previewBeforeFinal, "Receiving buffered previews together with the completed answer is not live streaming")
    print("PHYSICAL_PEER_TEXT_PREVIEWS=\(textPreviewCount)")
    let eventResponse = try await request("/api/v1/sessions/\(sessionId)/events", query: ["cursor": initialCursor])
    XCTAssertEqual(eventResponse["status"] as? Int, 200)
    let eventBody = try XCTUnwrap(eventResponse["body"] as? [String: Any])
    let events = try XCTUnwrap(eventBody["events"] as? [[String: Any]])
    XCTAssertFalse(events.isEmpty, "The phone must receive actual desktop session events")
    XCTAssertTrue(events.allSatisfy { $0["sessionId"] as? String == sessionId })
    XCTAssertNotEqual(eventBody["cursor"] as? String, initialCursor)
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
